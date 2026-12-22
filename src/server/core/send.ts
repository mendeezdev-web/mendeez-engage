// Send pipeline: enqueue (idempotent, atomic with the pgmq entry) -> pgmq `send` queue -> consumer (gate -> throttle -> provider -> record).
//
// Guarantees
//  * no duplicate sends: messages.idempotency_key is UNIQUE (enqueue_message = INSERT ... ON CONFLICT DO NOTHING + pgmq.send in
//    ONE transaction); the consumer atomically claims queued -> sending (claim_message_for_send); Resend also receives the key
//    as Idempotency-Key.
//  * never lost: a message is never a row without a queue entry (atomic RPC); a consumer that crashes mid-send leaves a
//    'sending' row whose lease expires, so the queue (visibility timeout) or sweepOrphans re-delivers it; provider outages are
//    retried with exponential backoff; exhausted messages become status=failed (logged + alerted); poison messages go to the DLQ.
//  * provider rate limits + email IP warm-up are applied inside the consumer.
import type { Channel, CustomerRow, Dict, Env, MessageRow, Purpose, SendJob } from '../types'
import type { Db } from '../db/rest'
import { one } from '../db/rest'
import { getSendingRules, getSetting } from '../lib/settings'
import { providerWaitMs, reserveProviderCapacity } from '../lib/ratelimit'
import { sql } from '../queue/rpc'
import { minuteBucket, pktDayKey, pktWeekKey } from '../lib/time'
import { smsInfo, withOptOut } from '../lib/sms'
import { evaluateGate, serviceWindowOpen, type GateDecision } from './gate'
import { isSuppressed, suppress } from './consent'
import { DEFAULT_STAGES, warmupStatus, type WarmupStage } from './warmup'
import { issueDiscountCode, formatExpiry, type DiscountSpec } from './discount'
import { createShortLink, shortenLinksInText, trackLinksInHtml, unsubscribeUrl } from './links'
import { renderTemplate, SEND_TIME_TOKENS } from './render'
import { recordEvent, EVENT } from './events'
import { sendWhatsAppTemplate, sendWhatsAppText, type WaTemplateSend } from '../providers/whatsapp'
import { sendSms } from '../providers/sms'
import { sendEmail } from '../providers/email'
import { sendPush } from '../providers/push'
import { REPLY_ONLY_SENDERS } from '../providers/meta-social'
import type { SendResult } from '../providers/types'
import { notify } from './notify'
import { circuitOpenUntil, isOutage, recordOutage, recordRecovery } from './provider-circuit'

/** Attempts for failures that are about the message itself (rate-limited by the recipient side, template trouble, internal errors). */
export const MAX_ATTEMPTS = 6
/**
 * Provider outages (5xx / 429 / network) do not burn attempts: the message keeps being retried with exponential backoff (capped at 1h)
 * until it is this old, so an outage of hours does not lose campaign or COD sends. Marketing is not worth sending a day late.
 */
export const OUTAGE_RETRY_WINDOW_HOURS = { transactional: 24, marketing: 6 } as const
/** Consumer lease on a claimed message (shorter than the queue visibility timeout so a re-read can re-claim after a crash). */
export const SEND_LEASE_SECONDS = 90
/** `queued` rows whose queue entry should have been consumed this long ago are re-enqueued by sweepOrphans. */
export const ORPHAN_AFTER_MINUTES = 15

/** Exponential backoff with jitter: 15s, 30s, 1m, 2m, 4m ... capped at 1h. `rand` is injectable for tests. */
export function backoffSeconds(attempt: number, rand: () => number = Math.random): number {
  const base = Math.min(3600, 15 * 2 ** Math.max(0, attempt - 1))
  return Math.round(base * (0.8 + rand() * 0.4))
}

/** Message status only moves forward (a late "delivered" webhook must not undo "read"). */
export const STATUS_RANK: Record<string, number> = {
  scheduled: 0, queued: 1, sending: 2, sent: 3, delivered: 4, read: 5, failed: 3.5, suppressed: 3, skipped: 3, cancelled: 3,
}

// ---------------------------------------------------------------- hooks (COD runner registers here)
export interface SendHooks {
  onSent?: (env: Env, db: Db, msg: MessageRow) => Promise<void>
  onFailed?: (env: Env, db: Db, msg: MessageRow, reason: string) => Promise<void>
}
export const hooks: SendHooks = {}

// ---------------------------------------------------------------- enqueue
export interface EnqueueRequest {
  idempotencyKey: string
  customerId: string | null
  channel: Channel
  purpose: Purpose
  payload: Dict
  toAddress?: string | null
  purposeTag?: string
  campaignId?: string | null
  campaignVersionId?: string | null
  journeyId?: string | null
  journeyNodeKey?: string | null
  enrollmentId?: string | null
  orderId?: string | null
  templateId?: string | null
  applyFrequencyCap?: boolean
  applyQuietHours?: boolean
  smartSend?: boolean
  fallbackToSms?: boolean
  fallbackOf?: string | null
  isTest?: boolean
  notBefore?: Date | null
}

export function addressFor(c: Pick<CustomerRow, 'phone_e164' | 'email'>, channel: Channel): string | null {
  return channel === 'email' ? c.email : channel === 'whatsapp' || channel === 'sms' ? c.phone_e164 : null
}

export async function enqueueMessage(_env: Env, db: Db, req: EnqueueRequest): Promise<{ id: string | null; created: boolean }> {
  if (req.channel === 'popup') throw new Error('popup campaigns are rendered by the tracking script, not queued')
  let address = req.toAddress ?? null
  if (!address && req.customerId) {
    const c = await one<CustomerRow>(db, 'customers', { id: req.customerId })
    if (c) address = req.channel === 'push'
      ? (await db.select<{ token: string }>('push_subscriptions', { where: { customer_id: c.id, active: true }, order: ['created_at', 'desc'], limit: 1 }))[0]?.token ?? null
      : addressFor(c, req.channel)
  }
  const now = Date.now()
  const notBefore = req.notBefore && req.notBefore.getTime() > now ? req.notBefore : null
  const farFuture = !!notBefore && notBefore.getTime() - now > 10 * 60_000 // cron releases it later (no queue entry yet)
  const delay = !farFuture && notBefore ? Math.ceil((notBefore.getTime() - now) / 1000) : 0
  const id = await sql.enqueueMessage(db, {
    idempotency_key: req.idempotencyKey, customer_id: req.customerId, channel: req.channel, purpose: req.purpose,
    status: farFuture ? 'scheduled' : 'queued', purpose_tag: req.purposeTag ?? null,
    campaign_id: req.campaignId ?? null, campaign_version_id: req.campaignVersionId ?? null, journey_id: req.journeyId ?? null,
    journey_node_key: req.journeyNodeKey ?? null, enrollment_id: req.enrollmentId ?? null, order_id: req.orderId ?? null, template_id: req.templateId ?? null,
    to_address: address, payload: req.payload,
    apply_frequency_cap: req.applyFrequencyCap ?? req.purpose === 'marketing', apply_quiet_hours: req.applyQuietHours ?? req.purpose === 'marketing',
    smart_send: req.smartSend ?? false, fallback_to_sms: req.fallbackToSms ?? false, fallback_of: req.fallbackOf ?? null,
    is_test: req.isTest ?? false, not_before: notBefore?.toISOString() ?? null, queued_at: farFuture ? null : new Date().toISOString(),
  }, delay)
  if (!id) return { id: null, created: false } // duplicate: already enqueued before -> no duplicate send
  return { id, created: true }
}

/** Cron: release due 'scheduled' messages (throttled campaign batches, far-future sends): status -> queued + pgmq.send_batch, atomic in SQL. */
export async function releaseScheduledMessages(_env: Env, db: Db, limit = 2000): Promise<number> {
  return sql.releaseScheduledMessages(db, limit)
}

/**
 * Cron safety net (SQL function sweep_orphan_messages, atomic): re-enqueues
 *  - 'queued' rows whose queue entry should have been consumed long ago (entry lost / consumer never ran), and
 *  - 'sending' rows whose consumer lease expired (crashed consumer).
 * Duplicate queue entries are harmless: the claim is atomic, so only one consumer ever sends. Consumers that defer or retry a
 * message set messages.not_before to the retry time, so a delayed retry is never swept early.
 */
export async function sweepOrphans(_env: Env, db: Db, limit = 1000): Promise<number> {
  return sql.sweepOrphanMessages(db, ORPHAN_AFTER_MINUTES, limit)
}

// ---------------------------------------------------------------- consumer
export interface JobControl {
  /** Re-enqueue the same message after N seconds (the drain loop sends a delayed copy, then deletes the current entry; does not consume the retry budget). */
  requeue(delaySeconds: number): Promise<void>
}

type Outcome = 'sent' | 'blocked' | 'deferred' | 'retry' | 'failed' | 'skipped'

async function finish(db: Db, id: string, patch: Dict): Promise<void> {
  await db.update('messages', { id }, patch)
}

export async function processSendJob(env: Env, db: Db, job: SendJob, ctl: JobControl): Promise<Outcome> {
  const existing = await one<MessageRow & { locked_until?: string | null }>(db, 'messages', { id: job.messageId })
  if (!existing || (existing.status !== 'queued' && existing.status !== 'sending')) return 'skipped' // already handled (queue delivers at least once)
  // 'sending' with a live lease = another consumer is working on it; with an expired lease = a crashed consumer, take over
  if (existing.status === 'sending' && existing.locked_until && new Date(existing.locked_until).getTime() > Date.now()) return 'skipped'

  // pause / cancel while a campaign is sending
  if (existing.campaign_id) {
    const camp = await one<{ status: string }>(db, 'campaigns', { id: existing.campaign_id })
    if (camp?.status === 'paused') { await finish(db, existing.id, { status: 'queued', not_before: new Date(Date.now() + 300_000).toISOString() }); await ctl.requeue(300); return 'deferred' }
    if (camp?.status === 'cancelled') { await finish(db, existing.id, { status: 'cancelled', status_reason: 'campaign_cancelled' }); return 'blocked' }
  }

  // atomic claim: only one consumer wins queued (or lease-expired sending) -> sending; attempts + 1; locked_until = now + lease
  const msg = await sql.claimMessageForSend(db, existing.id, SEND_LEASE_SECONDS)
  if (!msg) return 'skipped'

  const customer = msg.customer_id ? await one<CustomerRow>(db, 'customers', { id: msg.customer_id }) : null
  const now = new Date()

  // ---------- one send gate (skipped only for internal test sends)
  if (!msg.is_test) {
    const decision = await runGate(db, msg, customer, now)
    if (decision.action === 'block') {
      await finish(db, msg.id, { status: 'suppressed', status_reason: decision.reason })
      await releaseSlot(db, msg, customer, now) // a retried message that holds its frequency reservation gives it back
      await maybeFallback(env, db, msg, decision.reason)
      // WhatsApp cannot be used for this customer (known not on WhatsApp / no number): COD must still reach them by SMS link
      if (msg.channel === 'whatsapp' && (decision.reason === 'whatsapp_unavailable' || decision.reason === 'no_address') && hooks.onFailed) {
        await retryLocal(() => hooks.onFailed!(env, db, msg, decision.reason)).catch((e) => logBookkeeping('onFailed(gate)', msg.id, e))
      }
      return 'blocked'
    }
    if (decision.action === 'defer') {
      const delay = Math.max(30, Math.ceil((decision.until.getTime() - now.getTime()) / 1000))
      await finish(db, msg.id, { status: 'queued', attempts: msg.attempts - 1, locked_until: null, not_before: decision.until.toISOString(), status_reason: 'quiet_hours' })
      await ctl.requeue(delay)
      return 'deferred'
    }
    // marketing frequency cap: atomic reservation (retries reuse the reservation)
    if (msg.purpose === 'marketing' && msg.apply_frequency_cap && customer && !msg.freq_slot_consumed) {
      const rules = await getSendingRules(db)
      const ok = await db.rpc<boolean>('consume_frequency_slot', {
        p_customer: customer.id, p_day: pktDayKey(now), p_week: pktWeekKey(now),
        p_daily: rules.frequency_cap.per_day, p_weekly: rules.frequency_cap.per_week,
      })
      if (!ok) { await finish(db, msg.id, { status: 'suppressed', status_reason: 'frequency_cap' }); return 'blocked' }
      await finish(db, msg.id, { freq_slot_consumed: true })
      msg.freq_slot_consumed = true // this attempt holds the reservation (released again on a terminal failure)
    }
  }

  // ---------- provider throughput + email IP warm-up
  const defer = async (seconds: number, patch: Dict = {}): Promise<'deferred'> => {
    await finish(db, msg.id, { status: 'queued', attempts: msg.attempts - 1, locked_until: null, not_before: new Date(Date.now() + seconds * 1000).toISOString(), ...patch })
    await ctl.requeue(seconds)
    return 'deferred'
  }
  // circuit breaker: the provider is known to be down -> wait for it without burning this message's retry budget
  const openUntil = await circuitOpenUntil(db, msg.channel)
  if (openUntil) {
    if (outageExpired(msg)) return failMessage(env, db, msg, customer, now, { ok: false, retriable: false, error: `provider outage: gave up after ${retryWindowHours(msg)}h` }, true)
    return defer(Math.max(5, Math.ceil((openUntil - Date.now()) / 1000)) + Math.floor(Math.random() * 10))
  }
  const wait = providerWaitMs(msg.channel, env.PROVIDER_RATES) // per-process fast path ...
  if (wait > 0) return defer(Math.max(1, Math.ceil(wait / 1000)))
  if (!(await reserveProviderCapacity(db, msg.channel, 1, env.PROVIDER_RATES))) return defer(1) // ... and the global per-second cap
  let warmupReserved = false
  if (msg.channel === 'email' && msg.purpose === 'transactional') {
    warmupReserved = true // order / COD mail is not held back by the marketing warm-up cap or reputation pause; it still counts toward the volume
  } else if (msg.channel === 'email') {
    const status = await currentWarmup(db)
    const granted = status.effectiveLimitPerMinute > 0
      ? await db.rpc<number>('reserve_email_capacity', { p_minute: minuteBucket(now), p_limit: status.effectiveLimitPerMinute, p_wanted: 1 })
      : 0
    if (!granted) return defer(status.paused ? 300 : 61 - now.getUTCSeconds() + Math.floor(Math.random() * 20)) // next minute bucket (jittered so a deferred campaign does not re-arrive in one burst)
    warmupReserved = true
  }

  // ---------- content (discount code, tracked links, opt-out line) then provider call
  let result: SendResult
  let prepared: MessageRow
  try {
    prepared = await prepareContent(env, db, msg, customer)
    result = await dispatch(env, db, prepared, customer, now)
  } catch (e) {
    result = { ok: false, retriable: true, error: `internal: ${e instanceof Error ? e.message : String(e)}` }
    prepared = msg
  }

  // An ambiguous outcome (timeout / reset / 2xx without an id) on a provider with no idempotency key may mean the message WAS accepted:
  // resending would duplicate it, so it is recorded as sent-unconfirmed (status_reason) instead of retried.
  if (!result.ok && result.ambiguous && !hasProviderIdempotency(env, msg.channel)) {
    await retryLocal(() => finish(db, msg.id, { status: 'sent', provider: providerName(env, msg.channel), sent_at: new Date().toISOString(), status_reason: `unconfirmed: ${result.error.slice(0, 150)}`, locked_until: null }))
    await retryLocal(() => db.insert('message_events', { message_id: msg.id, type: 'unconfirmed', detail: { error: result.error } })).catch((e) => logBookkeeping('event', msg.id, e))
    if (hooks.onSent) await hooks.onSent(env, db, { ...prepared, status: 'sent' }).catch((e) => logBookkeeping('onSent', msg.id, e))
    return 'sent'
  }

  if (result.ok) {
    // persist the provider id + sent status FIRST (short local retry: a lost write here would re-send the message after the lease)
    await retryLocal(() => finish(db, msg.id, { status: 'sent', provider: providerName(env, msg.channel), provider_message_id: result.providerMessageId, sent_at: new Date().toISOString(), status_reason: null, locked_until: null }))
    await recordRecovery(db, msg.channel)
    await retryLocal(() => db.insert('message_events', { message_id: msg.id, type: 'sent', detail: {} })).catch((e) => logBookkeeping('event', msg.id, e))
    if (warmupReserved) await db.rpc('record_warmup_send', { p_count: 1 }).catch((e) => logBookkeeping('warmup', msg.id, e))
    if (hooks.onSent) await retryLocal(() => hooks.onSent!(env, db, { ...prepared, status: 'sent' })).catch((e) => logBookkeeping('onSent', msg.id, e))
    return 'sent'
  }

  const outage = isOutage(result)
  const exhausted = outage ? outageExpired(msg) : msg.attempts >= MAX_ATTEMPTS
  if (outage) {
    // provider is down: open the breaker so the other queued messages wait too (they keep their attempts)
    const until = await recordOutage(db, msg.channel, result.error)
    if (!exhausted) {
      const delay = Math.max(result.retryAfterSeconds ?? 0, Math.ceil((until - Date.now()) / 1000)) + Math.floor(Math.random() * 10) // the breaker's own backoff (15s ... 10min) paces the probes
      await finish(db, msg.id, { status: 'queued', locked_until: null, status_reason: result.error.slice(0, 200), not_before: new Date(Date.now() + delay * 1000).toISOString() })
      await ctl.requeue(delay)
      return 'retry'
    }
  }
  if (result.retriable && !exhausted) {
    const delay = result.retryAfterSeconds ?? backoffSeconds(msg.attempts)
    await finish(db, msg.id, { status: 'queued', locked_until: null, status_reason: result.error.slice(0, 200), not_before: new Date(Date.now() + delay * 1000).toISOString() })
    await ctl.requeue(delay)
    return 'retry'
  }
  return failMessage(env, db, msg, customer, now, result, exhausted)
}

const retryWindowHours = (msg: MessageRow) => OUTAGE_RETRY_WINDOW_HOURS[msg.purpose === 'transactional' ? 'transactional' : 'marketing']
/** Age is counted from when the message became sendable (queued_at: set at enqueue, or when a throttled / far-future batch was released), never from retry times. */
function outageExpired(msg: MessageRow): boolean {
  const born = new Date(msg.queued_at ?? msg.created_at ?? 0).getTime()
  return born > 0 && Date.now() - born > retryWindowHours(msg) * 3_600_000
}

const providerName = (env: Env, channel: Channel) => (channel === 'email' ? env.EMAIL_PROVIDER : channel)
/** Resend takes our Idempotency-Key (a retried request returns the first result); SMS, WhatsApp, SES and FCM do not. */
const hasProviderIdempotency = (env: Env, channel: Channel) => channel === 'email' && env.EMAIL_PROVIDER === 'resend'

/** Gives back the marketing frequency reservation of a message that will never be (successfully) delivered. */
export async function releaseSlot(db: Db, msg: Pick<MessageRow, 'id' | 'freq_slot_consumed' | 'customer_id'>, customer: Pick<CustomerRow, 'id'> | null, at: Date): Promise<void> {
  const customerId = customer?.id ?? msg.customer_id
  if (msg.freq_slot_consumed && customerId) {
    await db.rpc('release_frequency_slot', { p_customer: customerId, p_day: pktDayKey(at), p_week: pktWeekKey(at) }).catch(() => undefined)
    await db.update('messages', { id: msg.id }, { freq_slot_consumed: false }).catch(() => undefined)
  }
}

/** Short local retry for a single idempotent bookkeeping write (a DB blip must not turn into a duplicate send). */
export async function retryLocal<T>(fn: () => Promise<T>, tries = 3): Promise<T> {
  let last: unknown
  for (let i = 0; i < tries; i++) {
    try { return await fn() } catch (e) { last = e; if (i < tries - 1) await new Promise((r) => setTimeout(r, 50 * 4 ** i)) }
  }
  throw last
}
const logBookkeeping = (what: string, id: string, e: unknown) => console.error(`send bookkeeping failed (${what}) for message ${id}:`, e instanceof Error ? e.message : String(e))

/** Permanent failure or retries exhausted: terminal status first, then the (re-runnable, idempotent) follow-ups: fallback, COD hook, alert. */
async function failMessage(env: Env, db: Db, msg: MessageRow, customer: CustomerRow | null, now: Date, result: Extract<SendResult, { ok: false }>, exhausted: boolean): Promise<Outcome> {
  await retryLocal(() => finish(db, msg.id, { status: 'failed', failed_at: new Date().toISOString(), status_reason: result.error.slice(0, 300), locked_until: null }))
  await retryLocal(() => db.insert('message_events', { message_id: msg.id, type: 'failed', detail: { error: result.error, code: result.code ?? null, attempts: msg.attempts } })).catch((e) => logBookkeeping('event', msg.id, e))
  await releaseSlot(db, msg, customer, now)
  if (result.permanent === 'invalid_number' && customer) {
    if (msg.channel === 'whatsapp') await db.update('customers', { id: customer.id }, { whatsapp_valid: false }).catch((e) => logBookkeeping('whatsapp_valid', msg.id, e)) // marked on the profile
    if (msg.channel === 'sms' && msg.to_address) await suppress(db, 'phone', msg.to_address, 'invalid_number').catch((e) => logBookkeeping('suppress', msg.id, e))
  }
  await retryLocal(() => maybeFallback(env, db, msg, result.permanent === 'invalid_number' ? 'whatsapp_unavailable' : 'failed')).catch((e) => logBookkeeping('fallback', msg.id, e))
  if (hooks.onFailed) await retryLocal(() => hooks.onFailed!(env, db, msg, result.error)).catch((e) => logBookkeeping('onFailed', msg.id, e))
  if (!result.retriable || exhausted) {
    await notify(env, db, { type: 'provider_failure', title: `${msg.channel} sends are failing`, body: result.error.slice(0, 300), severity: 'warning' }).catch(() => undefined)
  }
  return 'failed'
}

async function runGate(db: Db, msg: MessageRow, customer: CustomerRow | null, now: Date): Promise<GateDecision> {
  const rules = await getSendingRules(db)
  if (!customer) return { action: 'block', reason: 'no_address' }
  const consentRows = msg.purpose === 'marketing'
    ? await db.select<{ status: 'opted_in' | 'opted_out' | 'unknown' }>('consents', { where: { customer_id: customer.id, channel: msg.channel }, limit: 1 })
    : []
  const [day, week] = [pktDayKey(now), pktWeekKey(now)]
  // a message that already holds its reservation (retry / deferral) must not be blocked by its own slot
  const counters = msg.purpose === 'marketing' && msg.apply_frequency_cap && !msg.freq_slot_consumed
    ? await db.select<{ window_type: string; count: number }>('frequency_counters', { where: { customer_id: customer.id, window_key: { in: [day, week] } } })
    : []
  let lastMarketingAt: Date | null = null
  if (msg.smart_send) {
    const last = await db.select<{ sent_at: string }>('messages', { where: { customer_id: customer.id, purpose: 'marketing', sent_at: { notNull: true }, is_test: false }, order: ['sent_at', 'desc'], limit: 1, columns: 'sent_at' })
    if (last[0]) lastMarketingAt = new Date(last[0].sent_at)
  }
  const suppressed = await isSuppressed(db, msg.channel === 'email' ? null : msg.to_address, msg.channel === 'email' ? msg.to_address : null)
  return evaluateGate({
    now, channel: msg.channel, purpose: msg.purpose, address: msg.to_address, consent: consentRows[0]?.status ?? null, suppressed,
    // the sign-up confirmation goes to people who have no order yet
    hasOrder: customer.total_orders > 0 || !!msg.order_id || msg.purpose_tag === 'optin_confirm' || msg.purpose_tag === 'service_reply', whatsappValid: customer.whatsapp_valid,
    sentToday: counters.find((c) => c.window_type === 'day')?.count ?? 0, sentThisWeek: counters.find((c) => c.window_type === 'week')?.count ?? 0,
    applyFrequencyCap: msg.apply_frequency_cap && !msg.freq_slot_consumed, applyQuietHours: msg.apply_quiet_hours, smartSend: msg.smart_send, lastMarketingAt, rules,
  })
}

/** WhatsApp -> SMS fallback when WhatsApp cannot deliver (not on WhatsApp / failed). */
async function maybeFallback(env: Env, db: Db, msg: MessageRow, reason: string): Promise<void> {
  if (msg.channel !== 'whatsapp' || !msg.fallback_to_sms || msg.fallback_of) return
  if (!['whatsapp_unavailable', 'failed'].includes(reason)) return
  const text = (msg.payload as { sms_fallback_text?: string }).sms_fallback_text
  if (!text) return
  await enqueueMessage(env, db, {
    idempotencyKey: `${msg.idempotency_key}:sms-fallback`, customerId: msg.customer_id, channel: 'sms', purpose: msg.purpose,
    payload: { text }, purposeTag: msg.purpose_tag ? `${msg.purpose_tag}_sms` : undefined, campaignId: msg.campaign_id, campaignVersionId: msg.campaign_version_id,
    journeyId: msg.journey_id, journeyNodeKey: msg.journey_node_key, enrollmentId: msg.enrollment_id, orderId: msg.order_id,
    applyFrequencyCap: msg.apply_frequency_cap, applyQuietHours: msg.apply_quiet_hours, fallbackOf: msg.id,
  })
}

async function currentWarmup(db: Db) {
  const [state] = await db.select<{ total_sent: number; paused: boolean; slowdown_factor: number }>('ip_warmup_state', { where: { id: 1 } })
  const stages = await db.select<WarmupStage>('ip_warmup_stages', { order: ['idx', 'asc'] })
  return warmupStatus(Number(state?.total_sent ?? 0), { stages: stages.length ? stages : DEFAULT_STAGES, slowdownFactor: Number(state?.slowdown_factor ?? 1), paused: state?.paused })
}
export { currentWarmup }

// ---------------------------------------------------------------- content preparation
function deepMap(v: unknown, fn: (s: string) => string): unknown {
  if (typeof v === 'string') return fn(v)
  if (Array.isArray(v)) return v.map((x) => deepMap(x, fn))
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deepMap(x, fn)]))
  return v
}

export async function prepareContent(env: Env, db: Db, msg: MessageRow, customer: CustomerRow | null): Promise<MessageRow> {
  let payload = msg.payload as Dict & { prepared?: boolean; discount?: DiscountSpec; discount_issued?: { code: string; expiresAt: string } }
  if (payload.prepared) return msg

  // 1. unique discount code, generated at send time (issued once, reused on retries)
  const tokens: Record<string, string> = {}
  if (payload.discount && customer) {
    if (!payload.discount_issued) {
      const issued = await issueDiscountCode(env, db, payload.discount, { customerId: customer.id, campaignId: msg.campaign_id, journeyId: msg.journey_id })
      payload.discount_issued = { code: issued.code, expiresAt: issued.expiresAt.toISOString() }
      await db.update('messages', { id: msg.id }, { payload })
    }
    tokens.discount_code = payload.discount_issued.code
    tokens.discount_expiry = formatExpiry(new Date(payload.discount_issued.expiresAt))
  }
  if (msg.channel === 'email' && customer) tokens.unsubscribe_url = await unsubscribeUrl(env, customer.id, 'email')
  const subst = (s: string) => renderTemplate(s, tokens, SEND_TIME_TOKENS.filter((t) => !(t in tokens))).text
  payload = deepMap(payload, subst) as typeof payload

  // 2. tracked short links + opt-out line
  const linkCtx = { messageId: msg.id, customerId: msg.customer_id, campaignId: msg.campaign_id, journeyId: msg.journey_id, channel: msg.channel }
  let parts = 1
  switch (msg.channel) {
    case 'sms': {
      let text = await shortenLinksInText(env, db, String(payload.text ?? ''), linkCtx)
      if (msg.purpose === 'marketing') text = withOptOut(text)
      payload.text = text
      parts = smsInfo(text).parts
      break
    }
    case 'whatsapp': {
      if (payload.kind === 'text') payload.text = await shortenLinksInText(env, db, String(payload.text ?? ''), linkCtx)
      break
    }
    case 'email': {
      let html = await trackLinksInHtml(env, db, String(payload.html ?? ''), linkCtx)
      if (msg.purpose === 'marketing' && !/unsubscribe/i.test(html) && tokens.unsubscribe_url) html += `<p style="font-size:12px;color:#888;text-align:center"><a href="${tokens.unsubscribe_url}">Unsubscribe</a> · Mendeez</p>`
      if (!msg.is_test) html += `<img src="${env.PUBLIC_BASE_URL.replace(/\/$/, '')}/api/o/${msg.id}.gif" width="1" height="1" alt="" style="display:none">` // open pixel
      payload.html = html
      if (msg.is_test && !String(payload.subject).startsWith('[TEST]')) payload.subject = `[TEST] ${payload.subject}`
      break
    }
    case 'push': {
      payload.link = await createShortLink(env, db, String(payload.link ?? env.PUBLIC_BASE_URL), linkCtx)
      break
    }
  }

  // 3. cost (from each provider's rates)
  const cost = await estimateCost(db, msg.channel, parts, String(payload.waCategory ?? 'marketing'))
  payload.prepared = true
  await db.update('messages', { id: msg.id }, { payload, parts, cost })
  return { ...msg, payload, parts }
}

async function estimateCost(db: Db, channel: Channel, parts: number, waCategory: string): Promise<number> {
  if (channel === 'sms') return parts * (await getSetting(db, 'sms', { cost_per_part: 2.5 })).cost_per_part
  if (channel === 'whatsapp') {
    const s = await getSetting(db, 'whatsapp', { cost_marketing: 6.5, cost_utility: 1.5 })
    return waCategory === 'utility' ? s.cost_utility : s.cost_marketing
  }
  return 0
}

async function dispatch(env: Env, db: Db, msg: MessageRow, customer: CustomerRow | null, now: Date): Promise<SendResult> {
  const p = msg.payload as Dict
  const to = msg.to_address
  if (!to) return { ok: false, retriable: false, error: 'no address' }
  // reply-only channels (Instagram, Messenger): customer-service replies inside their 24-hour window, never marketing
  const replyOnly = REPLY_ONLY_SENDERS[msg.channel]
  if (replyOnly) return replyOnly(env, db, msg, now)
  switch (msg.channel) {
    case 'whatsapp': {
      if (p.kind === 'text') {
        // free-form replies are only allowed inside the 24h service window; otherwise a template is mandatory
        if (!serviceWindowOpen(customer?.whatsapp_last_inbound_at, now)) return { ok: false, retriable: false, error: 'outside 24h window: template required', permanent: 'policy' }
        return sendWhatsAppText(env, to, String(p.text))
      }
      return sendWhatsAppTemplate(env, to, p.template as WaTemplateSend)
    }
    case 'sms':
      return sendSms(env, to, String(p.text), msg.id)
    case 'email':
      return sendEmail(env, {
        fromName: String(p.fromName ?? 'Mendeez'), fromLocal: String(p.fromLocal ?? 'hello'), to, subject: String(p.subject ?? ''), html: String(p.html ?? ''),
        text: p.text ? String(p.text) : undefined, idempotencyKey: msg.idempotency_key,
        unsubscribeUrl: msg.purpose === 'marketing' && customer ? await unsubscribeUrl(env, customer.id, 'email') : undefined,
        tags: { message_id: msg.id, ...(msg.campaign_id ? { campaign_id: msg.campaign_id } : {}) },
      })
    case 'push':
      return sendPush(env, { token: to, title: String(p.title), body: String(p.body), icon: p.icon as string | undefined, image: p.image as string | undefined, link: String(p.link), actions: p.actions as Array<{ title: string; link: string }> | undefined, ttlSeconds: p.ttlSeconds as number | undefined }, db)
    default:
      return { ok: false, retriable: false, error: `unsupported channel ${msg.channel}` }
  }
}

// convenience used by routes/journeys to record message lifecycle events as customer events
export async function recordMessageEvent(db: Db, msg: Pick<MessageRow, 'customer_id' | 'channel' | 'campaign_id' | 'journey_id'>, name: string, extra: Dict = {}): Promise<void> {
  if (!msg.customer_id) return
  await recordEvent(db, { name, customerId: msg.customer_id, source: 'system', properties: { channel: msg.channel, campaign_id: msg.campaign_id, journey_id: msg.journey_id, ...extra } })
}
export { EVENT }
