// IP warm-up ramp job (cron): email reputation check (bounce / complaint slowdown or pause), persisted warm-up stage
// advance when total_sent crosses a threshold, and housekeeping of the per-minute throttle table.
import type { Env } from '../types'
import type { Db } from '../db/rest'
import { getSetting } from '../lib/settings'
import { notify } from '../core/notify'
import { sql } from '../queue/rpc'
import { DEFAULT_STAGES, assessReputation, stageFor, type WarmupStage } from '../core/warmup'

/** Bounce / complaint rates over the last 24h -> slowdown factor or pause on ip_warmup_state (moved here from the send module). */
export async function updateEmailReputation(env: Env, db: Db): Promise<void> {
  const since = new Date(Date.now() - 24 * 3_600_000).toISOString()
  const msgs = await db.select<{ status: string }>('messages', { where: { channel: 'email', sent_at: { gte: since }, is_test: false }, columns: 'status', limit: 50000 })
  const events = await db.select<{ type: string }>('message_events', { where: { type: { in: ['bounced', 'complained'] }, at: { gte: since } }, columns: 'type', limit: 50000 })
  const sent = msgs.length
  if (sent < 200) {
    // too little data to judge. A pause/slowdown must not stick forever: while paused nothing is sent, so the 24h volume decays
    // below 200 and the state would never be re-assessed. Fresh data is needed to pause again -> auto-resume here.
    const [state] = await db.select<{ paused: boolean; slowdown_factor: number }>('ip_warmup_state', { where: { id: 1 } })
    if (state && (state.paused || Number(state.slowdown_factor) !== 1)) {
      await db.update('ip_warmup_state', { id: 1 }, { slowdown_factor: 1, paused: false, slowdown_reason: null })
    }
    return
  }
  const bounce = (events.filter((e) => e.type === 'bounced').length / sent) * 100
  const complaint = (events.filter((e) => e.type === 'complained').length / sent) * 100
  const settings = await getSetting(db, 'email', { bounce_slowdown_pct: 2, bounce_pause_pct: 5, complaint_slowdown_pct: 0.1, complaint_pause_pct: 0.3 })
  const v = assessReputation(bounce, complaint, settings)
  await db.update('ip_warmup_state', { id: 1 }, { slowdown_factor: v.slowdownFactor || 1, paused: v.paused, slowdown_reason: v.reason })
  if (v.alert) await notify(env, db, { type: bounce >= complaint ? 'email_bounce_high' : 'email_spam_high', title: 'Email reputation alert: sending slowed down', body: `${v.reason}. bounce ${bounce.toFixed(2)}%, complaints ${complaint.toFixed(2)}% over 24h.`, severity: v.paused ? 'critical' : 'warning' })
}

/** Persists the stage the IP reached (SQL advance_warmup_stage) and notifies the team when it moves up. Returns the new stage when it advanced. */
export async function advanceWarmupStage(env: Env, db: Db): Promise<number | null> {
  const r = await sql.advanceWarmupStage(db)
  if (!r?.changed) return null
  if (r.currentStage > r.previousStage) {
    const stages = await db.select<WarmupStage>('ip_warmup_stages', { order: ['idx', 'asc'] })
    const stage = stageFor(r.totalSent, stages.length ? stages : DEFAULT_STAGES)
    await notify(env, db, { type: 'email_warmup_advanced', title: `Email warm-up moved up: ${stage.per_minute} emails a minute`, body: `${stage.label}. ${r.totalSent.toLocaleString('en-US')} emails sent so far.`, severity: 'info' })
  }
  return r.currentStage
}

export async function runWarmupRamp(env: Env, db: Db): Promise<{ stageAdvancedTo: number | null }> {
  await updateEmailReputation(env, db)
  const stageAdvancedTo = await advanceWarmupStage(env, db)
  await db.delete('email_throttle_minute', { minute: { lt: new Date(Date.now() - 2 * 86_400_000).toISOString() } }).catch(() => undefined)
  return { stageAdvancedTo }
}
