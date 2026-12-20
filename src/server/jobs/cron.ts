// What each /api/cron/* endpoint runs. The route handlers are thin: authenticate (CRON_SECRET), call runCron(), return JSON.
// pg_cron (0011_cron.sql, UTC) -> pg_net -> POST /api/cron/<job> with `Authorization: Bearer $CRON_SECRET`.
//
//   campaigns  every minute   release due scheduled messages, campaign scheduler (one-time / periodic / A-B winner / completion)
//   journeys   every minute   enqueue due enrollments (journey_step queue), one-time/periodic journeys, cart abandonment scanners
//   cod        every minute   COD timers: 4h reminder + SMS fallback link, 24h Unconfirmed
//   outbox     every 5 min    safety net: re-enqueue lost send / OMS / outgoing-webhook queue entries
//   monitor    every 15 min   provider health, delivery-rate / journey / OMS alerts, segment refresh
//   warmup     every 15 min   email reputation (slowdown / pause), warm-up stage advance, throttle table cleanup
//   hourly     hourly         browse abandonment, GTECH sync, Shopify history import, template approvals
//   daily      02:00 PKT      (?group=sql|sync|scoring) RFM/lifecycle, recommendation scoring, GTECH + catalogue sync, segments, birthdays
//   weekly     Mon 09:00 PKT  manager summary email
import type { Db } from '../db/rest'
import type { Env } from '../types'
import { withJobLock } from '../queue/locks'
import { sql } from '../queue/rpc'
import { releaseScheduledMessages, sweepOrphans } from '../core/send'
import { runCodTimers, registerCodHooks } from '../core/cod-runner'
import { runCampaignScheduler } from './campaigns'
import { enqueueDueEnrollments, runScheduledJourneys } from './journeys'
import { runCartScanners, scanBrowseAbandonment } from './scanners'
import { runMonitor } from './monitor'
import { runSegmentRefresh } from './segments'
import { runWarmupRamp } from './warmup'
import { DAILY_GROUPS, runDaily, runDailyGroup, runHourly, sendWeeklySummary, type DailyGroup } from './daily'
import { runSteps, type StepResult } from './guard'

export const CRON_JOBS = ['campaigns', 'journeys', 'cod', 'outbox', 'monitor', 'warmup', 'hourly', 'daily', 'weekly'] as const
export type CronJob = (typeof CRON_JOBS)[number]
export const isCronJob = (s: string): s is CronJob => (CRON_JOBS as readonly string[]).includes(s)
export const isDailyGroup = (s: string | null | undefined): s is DailyGroup => !!s && s in DAILY_GROUPS

export interface CronResult { job: string; locked: boolean; steps: StepResult[] }

/**
 * Seconds a job's lock is held at most = the route's maxDuration + a small margin: a run killed by the platform at maxDuration never
 * reaches the `finally` that releases the lock, so the lock must lapse right after, not long after (see src/app/api/cron/<job>/route.ts).
 */
const LOCK_TTL: Record<CronJob, number> = { campaigns: 70, journeys: 70, cod: 70, outbox: 70, monitor: 130, warmup: 130, hourly: 310, daily: 310, weekly: 130 }

export async function runCron(job: CronJob, env: Env, db: Db, opts: { group?: string | null } = {}): Promise<CronResult> {
  registerCodHooks()
  const lockName = job === 'daily' && opts.group ? `cron:daily:${opts.group}` : `cron:${job}`
  const steps = await withJobLock(db, lockName, LOCK_TTL[job], () => runJob(job, env, db, opts))
  return steps === 'locked' ? { job, locked: true, steps: [] } : { job, locked: false, steps }
}

function runJob(job: CronJob, env: Env, db: Db, opts: { group?: string | null }): Promise<StepResult[]> {
  switch (job) {
    case 'campaigns':
      return runSteps([
        ['release-scheduled', () => releaseScheduledMessages(env, db)],
        ['campaigns', () => runCampaignScheduler(env, db)],
      ])
    case 'journeys':
      return runSteps([
        ['enqueue-enrollments', () => enqueueDueEnrollments(db)],
        ['journeys-scheduled', () => runScheduledJourneys(env, db)],
        ['carts', () => runCartScanners(env, db)],
      ])
    case 'cod':
      return runSteps([['cod-timers', () => runCodTimers(env, db)]])
    case 'outbox':
      return runSteps([
        ['sweep-orphans', () => sweepOrphans(env, db)],
        ['sweep-webhook-retries', () => sql.sweepWebhookRetries(db)],
      ])
    case 'monitor':
      return runSteps([
        ['monitor', () => runMonitor(env, db)],
        ['segments', () => runSegmentRefresh(env, db, { staleMinutes: 60, limit: 2 })],
      ])
    case 'warmup':
      return runSteps([['warmup-ramp', () => runWarmupRamp(env, db)]])
    case 'hourly':
      return hourly(env, db)
    case 'daily':
      return isDailyGroup(opts.group) ? runDailyGroup(env, db, opts.group) : runDaily(env, db)
    case 'weekly':
      return runSteps([['weekly-summary', () => sendWeeklySummary(env, db)]])
  }
}

async function hourly(env: Env, db: Db): Promise<StepResult[]> {
  return [...(await runSteps([['browse-abandonment', () => scanBrowseAbandonment(env, db)]])), ...(await runHourly(env, db))]
}
