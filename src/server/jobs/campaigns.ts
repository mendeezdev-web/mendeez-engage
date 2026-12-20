// Campaign lifecycle: publish (+approval), scheduler (one-time / periodic), audience expansion with throttling,
// A/B test -> winner, event-triggered sends, pause / cancel, completion.
import type { Channel, CustomerRow, Env } from '../types'
import { one, selectAll, type Db } from '../db/rest'
import { getSendingRules } from '../lib/settings'
import { addHours, addDays, parseHHMM, pktMinuteOfDay, addMinutes } from '../lib/time'
import { buildContent, type ContentSpec } from '../core/content'
import { enqueueMessage } from '../core/send'
import { pickWinner, splitForTest, type AbMetric, type VariantResult } from '../core/abtest'
import { notify } from '../core/notify'
import { refreshSegment, segmentContains } from './segments'
import type { TriggerEvent } from '../core/triggers'

export interface CampaignRow {
  id: string; name: string; channel: Channel; type: 'one_time' | 'event' | 'periodic'; status: string; segment_id: string | null; smart_send: boolean
  goals: unknown[]; fallback_sms: boolean; send_at: string | null; next_run_at: string | null; audience_size: number
  schedule: { throttle_per_hour?: number; frequency_cap?: boolean; dnd?: boolean; timezone?: string; periodic?: PeriodicSchedule }
  trigger_event: { event?: string; where?: Record<string, unknown> } | null
  ab_test: { enabled?: boolean; metric?: AbMetric; test_percent?: number; wait_hours?: number; status?: 'testing' | 'winner_sent'; test_ends_at?: string; winner_version_id?: string } | null
  approval: { required?: boolean; approved_by?: string; approved_at?: string }
}
export interface PeriodicSchedule { frequency: 'daily' | 'weekly' | 'custom'; time: string; days?: number[]; every_hours?: number; start?: string; end?: string }
interface VersionRow { id: string; label: string; template_id: string | null; content: Record<string, unknown>; weight: number; is_winner: boolean }

/** Next run of a periodic campaign strictly after `from` (Pakistan wall-clock time). */
export function nextPeriodicRun(s: PeriodicSchedule, from: Date): Date | null {
  let t: Date
  if (s.frequency === 'custom' && s.every_hours) t = addHours(from, s.every_hours)
  else {
    const target = parseHHMM(s.time || '09:00')
    const delta = target - pktMinuteOfDay(from)
    t = addMinutes(from, delta)
    if (t.getTime() <= from.getTime()) t = addDays(t, 1)
    if (s.frequency === 'weekly' && s.days?.length) {
      for (let i = 0; i < 8; i++) {
        const dow = new Date(t.getTime() + 5 * 3_600_000).getUTCDay()
        if (s.days.includes(dow)) break
        t = addDays(t, 1)
      }
    }
  }
  if (s.start && t < new Date(s.start)) t = new Date(s.start)
  if (s.end && t > new Date(s.end)) return null
  return t
}

// ---------------------------------------------------------------- publish / approve / pause / cancel
export async function publishCampaign(env: Env, db: Db, id: string, userId: string | null): Promise<{ status: string; problems?: string[] }> {
  const c = await one<CampaignRow>(db, 'campaigns', { id })
  if (!c) throw new Error('campaign not found')
  const steps = await db.select<{ step: string; saved_at: string | null }>('campaign_steps', { where: { campaign_id: id } })
  const problems: string[] = []
  for (const step of ['segment', 'goals', 'content', 'schedule']) if (!steps.find((s) => s.step === step && s.saved_at)) problems.push(`Step "${step}" is not saved`)
  const versions = await db.select<VersionRow>('campaign_versions', { where: { campaign_id: id } })
  if (!versions.length) problems.push('No content chosen')
  if (!c.segment_id) problems.push('No segment chosen')
  if (c.type === 'one_time' && !c.send_at) problems.push('Send date and time missing')
  if (problems.length) return { status: c.status, problems }

  const rules = await getSendingRules(db)
  let audience = c.audience_size
  if (c.segment_id) {
    const seg = await one<{ size: number; reach: Record<string, number> }>(db, 'segments', { id: c.segment_id })
    audience = c.channel === 'popup' ? seg?.size ?? 0 : seg?.reach?.[c.channel === 'push' ? 'push' : c.channel] ?? seg?.size ?? 0
  }
  const needsApproval = audience > rules.approval_audience_threshold && !c.approval?.approved_at
  const status = needsApproval ? 'pending_approval' : c.type === 'event' ? 'active' : 'scheduled'
  const patch: Record<string, unknown> = { status, audience_size: audience, published_at: new Date().toISOString(), approval: { ...c.approval, required: needsApproval } }
  if (c.type === 'periodic' && c.schedule.periodic) patch.next_run_at = nextPeriodicRun(c.schedule.periodic, new Date())?.toISOString() ?? null
  await db.update('campaigns', { id }, patch)
  await db.insert('activity_log', { user_id: userId, action: 'publish', entity_type: 'campaign', entity_id: id, detail: { status, audience } })
  if (needsApproval) await notify(env, db, { type: 'approval_needed', title: `Campaign "${c.name}" is waiting for approval`, body: `Audience ${audience.toLocaleString('en-US')} exceeds the approval limit of ${rules.approval_audience_threshold.toLocaleString('en-US')}.`, severity: 'warning', link: `/campaigns/${id}` })
  return { status }
}

export async function approveCampaign(_env: Env, db: Db, id: string, managerId: string): Promise<void> {
  const c = await one<CampaignRow>(db, 'campaigns', { id })
  if (!c || c.status !== 'pending_approval') throw new Error('campaign is not waiting for approval')
  await db.update('campaigns', { id }, { status: c.type === 'event' ? 'active' : 'scheduled', approval: { ...c.approval, approved_by: managerId, approved_at: new Date().toISOString() } })
  await db.insert('activity_log', { user_id: managerId, action: 'approve', entity_type: 'campaign', entity_id: id })
}

export const pauseCampaign = (db: Db, id: string) => db.update('campaigns', { id, status: { in: ['sending', 'active', 'scheduled'] } }, { status: 'paused', paused_at: new Date().toISOString() })
export const resumeCampaign = (db: Db, id: string) => db.update('campaigns', { id, status: 'paused' }, { status: 'sending', paused_at: null })

/** Cancel while sending: everything not yet sent is cancelled (consumers also check the status). */
export async function cancelCampaign(db: Db, id: string): Promise<void> {
  await db.update('campaigns', { id }, { status: 'cancelled' })
  await db.update('messages', { campaign_id: id, status: { in: ['scheduled', 'queued'] } }, { status: 'cancelled', status_reason: 'campaign_cancelled' })
}

// ---------------------------------------------------------------- scheduler (cron, every minute)
export async function runCampaignScheduler(env: Env, db: Db): Promise<void> {
  const now = new Date()
  const iso = now.toISOString()

  // one-time
  for (const c of await db.select<CampaignRow>('campaigns', { where: { status: 'scheduled', type: 'one_time', send_at: { lte: iso } } })) {
    if ((await db.update('campaigns', { id: c.id, status: 'scheduled' }, { status: 'sending', last_run_at: iso })).length) await expandSafely(env, db, c, 'once')
  }
  // periodic: each occurrence gets its own run key (the slot), then the next slot is computed
  for (const c of await db.select<CampaignRow>('campaigns', { where: { status: { in: ['scheduled', 'active'] }, type: 'periodic', next_run_at: { lte: iso } } })) {
    const slot = c.next_run_at!
    const next = c.schedule.periodic ? nextPeriodicRun(c.schedule.periodic, now) : null
    const claimed = await db.update('campaigns', { id: c.id, next_run_at: slot }, { next_run_at: next?.toISOString() ?? null, last_run_at: iso, status: next ? 'active' : 'completed' })
    if (claimed.length) await expandSafely(env, db, c, `slot:${slot}`)
  }
  // continue expansions that did not finish (crash / timeout): idempotency keys make it safe to re-run
  for (const run of await db.select<{ id: string; campaign_id: string; phase: string; run_key: string | null }>('campaign_runs', { where: { status: 'running', started_at: { lt: new Date(now.getTime() - 5 * 60_000).toISOString() } }, limit: 5 })) {
    const c = await one<CampaignRow>(db, 'campaigns', { id: run.campaign_id })
    if (c && !['cancelled', 'paused'].includes(c.status)) await expandSafely(env, db, c, run.run_key ?? runKeyForPhase(run.phase), run.id)
  }
  // A/B: test period over -> pick the winner and send it to the rest
  for (const c of await db.select<CampaignRow>('campaigns', { where: { status: 'sending' } })) {
    if (c.ab_test?.status === 'testing' && c.ab_test.test_ends_at && c.ab_test.test_ends_at <= iso) {
      try { await sendAbWinner(env, db, c) } catch (e) { await failCampaign(env, db, c, e) }
    }
  }
  await completeFinishedCampaigns(env, db)
}

/** Legacy runs (no stored run_key): map the stored phase back to the key expandCampaign understands. */
export const runKeyForPhase = (phase: string): string => (phase === 'ab_winner' ? 'winner' : 'once')

/** One broken campaign (no segment / content, mass content errors) must not stop the others in the tick, nor end as a silent "completed". */
async function expandSafely(env: Env, db: Db, c: CampaignRow, runKey: string, existingRunId?: string): Promise<void> {
  try {
    await expandCampaign(env, db, c, runKey, existingRunId)
  } catch (e) {
    await failCampaign(env, db, c, e)
  }
}

async function failCampaign(env: Env, db: Db, c: CampaignRow, e: unknown): Promise<void> {
  const reason = e instanceof Error ? e.message : String(e)
  console.error('campaign failed', c.id, reason)
  await db.update('campaign_runs', { campaign_id: c.id, status: 'running' }, { status: 'failed', finished_at: new Date().toISOString() }).catch(() => undefined)
  // a periodic campaign keeps its schedule (the next occurrence may work); everything else stops here
  if (c.type !== 'periodic') await db.update('campaigns', { id: c.id }, { status: 'failed' }).catch(() => undefined)
  await notify(env, db, { type: 'campaign_failed', title: `Campaign "${c.name}" failed`, body: reason.slice(0, 300), severity: 'critical', link: `/campaigns/${c.id}` }).catch(() => undefined)
}

async function completeFinishedCampaigns(env: Env, db: Db): Promise<void> {
  for (const c of await db.select<CampaignRow>('campaigns', { where: { status: 'sending' } })) {
    if (c.ab_test?.status === 'testing') continue
    if (await db.count('campaign_runs', { campaign_id: c.id, status: 'running' })) continue
    const pending = await db.count('messages', { campaign_id: c.id, status: { in: ['scheduled', 'queued', 'sending'] } })
    if (pending === 0) {
      await db.update('campaigns', { id: c.id }, { status: 'completed' })
      await notify(env, db, { type: 'campaign_finished', title: `Campaign "${c.name}" finished`, severity: 'success', link: `/campaigns/${c.id}` })
    }
  }
}

// ---------------------------------------------------------------- expansion
async function reachablePage(db: Db, channel: Channel, ids: string[]): Promise<CustomerRow[]> {
  const col = { whatsapp: 'consent_whatsapp', sms: 'consent_sms', email: 'consent_email', push: 'consent_push', popup: 'consent_popup' }[channel]
  const rows = await db.select<CustomerRow & Record<string, unknown>>('customer_facts', { where: { id: { in: ids }, [col]: true } })
  let ok = rows.filter((r) => (channel === 'email' ? !!r.email : channel === 'push' ? true : !!r.phone))
  if (channel === 'push') {
    const owners = new Set((await db.select<{ customer_id: string }>('push_subscriptions', { where: { customer_id: { in: ids }, active: true }, columns: 'customer_id' })).map((x) => x.customer_id))
    ok = ok.filter((r) => owners.has(r.id))
  }
  // customer_facts carries `phone`; messages need the same columns as CustomerRow
  return ok.map((r) => ({ ...r, phone_e164: (r as unknown as { phone: string | null }).phone, custom: (r.custom as Record<string, unknown>) ?? {} })) as CustomerRow[]
}

function stableHash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
  return h >>> 0
}

/** Runs `fn` over `items` with at most `limit` in flight (enqueueing is one RPC per message, so a bounded fan-out keeps big audiences fast). */
async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await fn(items[next++]!)
  }))
}

export async function expandCampaign(env: Env, db: Db, c: CampaignRow, runKey: string, existingRunId?: string): Promise<void> {
  if (!c.segment_id) throw new Error('campaign has no segment')
  const versions = await db.select<VersionRow>('campaign_versions', { where: { campaign_id: c.id }, order: ['label', 'asc'] })
  if (!versions.length) throw new Error('campaign has no content')
  const abEnabled = !!c.ab_test?.enabled && versions.length > 1
  const ab = abEnabled && runKey === 'once'
  // Test and winner phases share ONE idempotency scope per campaign (a customer can be messaged at most once by an A/B campaign, whatever
  // run created the row); other runs are scoped by their key (one-time = 'once', periodic = the slot).
  const keyScope = abEnabled && (runKey === 'once' || runKey === 'winner') ? 'ab' : runKey

  let runId = existingRunId
  if (!runId) {
    const run = await db.insert<{ id: string }>('campaign_runs', { campaign_id: c.id, phase: ab ? 'ab_test' : runKey === 'winner' ? 'ab_winner' : 'full', run_key: runKey, audience: 0 })
    runId = run[0]!.id
  }
  await refreshSegmentIfStale(env, db, c.segment_id)

  const members = await selectAll<{ customer_id: string }>(db, 'segment_members', { where: { segment_id: c.segment_id }, columns: 'customer_id', order: ['customer_id', 'asc'] }, 1000, 500_000)
  let ids = members.map((m) => m.customer_id)
  if (runKey === 'winner') {
    // winner phase: everyone the test phase (or an earlier winner pass) already messaged is skipped
    const done = new Set((await selectAll<{ customer_id: string }>(db, 'messages', { where: { campaign_id: c.id }, columns: 'customer_id' }, 1000, 500_000)).map((m) => m.customer_id))
    ids = ids.filter((x) => !done.has(x))
  }
  // A/B test phase: only `test_percent` of the audience, split across versions; the rest wait for the winner
  let slices: string[][] = [ids]
  let usedVersions = versions
  if (ab) {
    // deterministic order (by campaign + customer), so a resumed / restarted test phase picks the same test group
    const shuffled = [...ids].sort((a, b) => stableHash(`${c.id}:${a}`) - stableHash(`${c.id}:${b}`) || (a < b ? -1 : 1))
    slices = splitForTest(shuffled, versions.length, c.ab_test?.test_percent ?? 20).slices
  } else if (runKey === 'winner') {
    usedVersions = versions.filter((v) => v.is_winner).slice(0, 1)
  }

  const rules = await getSendingRules(db)
  const perHour = c.schedule.throttle_per_hour ?? rules.throttle_per_hour
  const start = Date.now()
  let index = 0
  let total = 0
  let attempted = 0
  const errors: unknown[] = []
  for (let s = 0; s < slices.length; s++) {
    const version = usedVersions[ab ? s : 0] ?? usedVersions[0]!
    const slice = slices[s]!
    for (let i = 0; i < slice.length; i += 100) {
      const chunk = slice.slice(i, i + 100)
      const customers = await reachablePage(db, c.channel, chunk)
      await mapLimit(customers, 8, async (cust) => {
        attempted++
        const batch = Math.floor(index++ / Math.max(1, perHour)) // throttling: e.g. 5,000 per hour (the scheduled rows are released by cron)
        try {
          const spec: ContentSpec = { channel: c.channel, templateId: version.template_id, inline: version.content, fallbackToSms: c.fallback_sms, discount: (version.content as { discount?: ContentSpec['discount'] }).discount }
          const built = await buildContent(env, db, spec, cust)
          await enqueueMessage(env, db, {
            idempotencyKey: `c:${c.id}:${keyScope}:${cust.id}`, customerId: cust.id, channel: c.channel, purpose: 'marketing', payload: built.payload, templateId: built.templateId,
            campaignId: c.id, campaignVersionId: version.id, applyFrequencyCap: c.schedule.frequency_cap !== false, applyQuietHours: c.schedule.dnd !== false,
            smartSend: c.smart_send, fallbackToSms: c.channel === 'whatsapp' && c.fallback_sms, notBefore: batch > 0 ? new Date(start + batch * 3_600_000) : null,
          })
          total++
        } catch (e) {
          errors.push(e)
          if (errors.length <= 3) console.error('campaign content error', c.id, cust.id, e instanceof Error ? e.message : e)
        }
      })
    }
  }
  // most customers failing = a broken template / provider config, not bad luck: fail loudly instead of a silent "completed, 0 sent"
  if (errors.length && errors.length / Math.max(1, attempted) >= 0.5) {
    throw new Error(`content could not be built / enqueued for ${errors.length} of ${attempted} customers: ${errors[0] instanceof Error ? errors[0].message : String(errors[0])}`)
  }
  await db.update('campaign_runs', { id: runId }, { status: 'completed', audience: total, finished_at: new Date().toISOString() })
  if (ab) {
    const wait = c.ab_test?.wait_hours ?? 4
    await db.update('campaigns', { id: c.id }, { audience_size: ids.length, ab_test: { ...c.ab_test, status: 'testing', test_ends_at: addHours(new Date(), wait).toISOString() } })
  }
}

async function refreshSegmentIfStale(env: Env, db: Db, segmentId: string): Promise<void> {
  const seg = await one<{ last_refreshed_at: string | null; kind: string }>(db, 'segments', { id: segmentId })
  if (seg?.kind === 'dynamic' && (!seg.last_refreshed_at || Date.now() - new Date(seg.last_refreshed_at).getTime() > 15 * 60_000)) {
    for (let i = 0; i < 20; i++) if ((await refreshSegment(env, db, segmentId)).done) break
  }
}

// ---------------------------------------------------------------- A/B winner
export async function abResults(db: Db, campaignId: string): Promise<VariantResult[]> {
  const rows = await db.select<{ version_id: string; label: string; sent: number; clicked: number; revenue: number }>('v_ab_results', { where: { campaign_id: campaignId } })
  return rows.map((r) => ({ versionId: r.version_id, label: r.label, sent: Number(r.sent), clicks: Number(r.clicked), revenue: Number(r.revenue) }))
}

export async function sendAbWinner(env: Env, db: Db, c: CampaignRow): Promise<void> {
  const decision = pickWinner(await abResults(db, c.id), c.ab_test?.metric ?? 'clicks')
  const versions = await db.select<VersionRow>('campaign_versions', { where: { campaign_id: c.id }, order: ['label', 'asc'] })
  const winnerId = decision.winner?.versionId ?? versions[0]!.id // no data -> fall back to version A
  await db.update('campaign_versions', { id: winnerId }, { is_winner: true })
  await db.update('campaigns', { id: c.id }, { ab_test: { ...c.ab_test, status: 'winner_sent', winner_version_id: winnerId } })
  await expandCampaign(env, db, { ...c, ab_test: { ...c.ab_test, status: 'winner_sent' } }, 'winner')
}

// ---------------------------------------------------------------- event-triggered campaigns (e.g. new customer pop-up / welcome SMS)
export async function sendEventCampaigns(env: Env, db: Db, ev: TriggerEvent & { eventKey: string }): Promise<number> {
  const campaigns = await db.select<CampaignRow>('campaigns', { where: { status: 'active', type: 'event' } })
  let n = 0
  for (const c of campaigns) {
    if (c.channel === 'popup' || c.trigger_event?.event !== ev.name) continue
    const ok = Object.entries(c.trigger_event?.where ?? {}).every(([k, v]) => String(ev.properties?.[k]).toLowerCase() === String(v).toLowerCase())
    if (!ok) continue
    if (c.segment_id && !(await segmentContains(db, c.segment_id, ev.customerId))) continue
    const customer = await one<CustomerRow>(db, 'customers', { id: ev.customerId })
    const version = (await db.select<VersionRow>('campaign_versions', { where: { campaign_id: c.id }, order: ['label', 'asc'], limit: 1 }))[0]
    if (!customer || !version) continue
    const built = await buildContent(env, db, { channel: c.channel, templateId: version.template_id, inline: version.content }, customer)
    const r = await enqueueMessage(env, db, {
      idempotencyKey: `c:${c.id}:ev:${ev.eventKey}:${customer.id}`, customerId: customer.id, channel: c.channel, purpose: 'marketing', payload: built.payload, templateId: built.templateId,
      campaignId: c.id, campaignVersionId: version.id, applyFrequencyCap: c.schedule.frequency_cap !== false, applyQuietHours: c.schedule.dnd !== false, smartSend: c.smart_send, fallbackToSms: c.channel === 'whatsapp' && c.fallback_sms,
    })
    if (r.created) n++
  }
  return n
}
