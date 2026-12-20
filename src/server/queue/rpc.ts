// Single place that knows the SQL function signatures added by supabase/migrations/0010_queues.sql.
// (Everything else calls these typed helpers, so a renamed argument is a one-file change.)
import type { Db } from '../db/rest'
import type { Dict, MessageRow } from '../types'
import type { QueueMessage, QueueMetrics, QueueName } from './queue'

interface ReadRow { msg_id: number | string; read_ct: number; enqueued_at: string; message: unknown }

export const sql = {
  /** Atomic: insert the message row (ON CONFLICT (idempotency_key) DO NOTHING) + pgmq.send when status = 'queued'. Returns the new id, or null for a duplicate. */
  async enqueueMessage(db: Db, row: Dict, delaySeconds: number): Promise<string | null> {
    const res = await db.rpc<unknown>('enqueue_message', { p_row: row, p_delay_seconds: Math.max(0, Math.round(delaySeconds)) })
    const first = Array.isArray(res) ? res[0] : res
    if (first == null) return null
    if (typeof first === 'string') return first
    return ((first as { id?: string }).id ?? null) as string | null
  },

  /** Atomic claim: status -> 'sending', attempts + 1, locked_until = now + lease; only when queued, or sending with an expired lease. Returns the claimed row or null. */
  async claimMessageForSend(db: Db, id: string, leaseSeconds: number): Promise<MessageRow | null> {
    const res = await db.rpc<MessageRow | MessageRow[] | null>('claim_message_for_send', { p_id: id, p_lease_s: leaseSeconds })
    const row = Array.isArray(res) ? res[0] : res
    return row && (row as MessageRow).id ? (row as MessageRow) : null
  },

  /** scheduled -> queued + pgmq.send_batch, atomic. Returns how many were released. */
  async releaseScheduledMessages(db: Db, limit: number): Promise<number> {
    return Number((await db.rpc<number | null>('release_scheduled_messages', { p_limit: limit })) ?? 0)
  },

  async reserveProviderCapacity(db: Db, provider: string, wanted: number, perSecond: number): Promise<number> {
    return Number((await db.rpc<number | null>('reserve_provider_capacity', { p_provider: provider, p_wanted: wanted, p_per_second: perSecond })) ?? 0)
  },

  /** Safety net: re-enqueue 'queued' rows that lost their queue entry and 'sending' rows whose lease expired (atomic, skip locked). */
  async sweepOrphanMessages(db: Db, staleMinutes = 15, limit = 1000): Promise<number> {
    return Number((await db.rpc<number | null>('sweep_orphan_messages', { p_stale_minutes: staleMinutes, p_limit: limit })) ?? 0)
  },
  /** Safety net: re-enqueue overdue pending OMS outbox rows / outgoing deliveries onto the webhook_retry queue. */
  async sweepWebhookRetries(db: Db, staleMinutes = 10, limit = 500): Promise<number> {
    return Number((await db.rpc<number | null>('sweep_webhook_retries', { p_stale_minutes: staleMinutes, p_limit: limit })) ?? 0)
  },
  /** Persists the IP warm-up stage reached; `changed` tells whether it moved. */
  async advanceWarmupStage(db: Db): Promise<{ previousStage: number; currentStage: number; changed: boolean; totalSent: number } | null> {
    const res = await db.rpc<Array<{ previous_stage: number; current_stage: number; changed: boolean; total_sent: number | string }> | null>('advance_warmup_stage', {})
    const r = res?.[0]
    return r ? { previousStage: r.previous_stage, currentStage: r.current_stage, changed: r.changed, totalSent: Number(r.total_sent) } : null
  },

  async acquireJobLock(db: Db, name: string, ttlSeconds: number, holder: string): Promise<boolean> {
    return !!(await db.rpc<boolean | null>('acquire_job_lock', { p_name: name, p_ttl_s: ttlSeconds, p_holder: holder }))
  },
  async releaseJobLock(db: Db, name: string, holder: string): Promise<void> {
    await db.rpc('release_job_lock', { p_name: name, p_holder: holder })
  },

  // ---- pgmq wrappers (public.queue_*)
  async queueSend(db: Db, queue: QueueName, body: unknown, delaySeconds: number): Promise<number | null> {
    const id = await db.rpc<number | string | null>('queue_send', { queue_name: queue, msg: body, delay_seconds: Math.max(0, Math.round(delaySeconds)) })
    return id == null ? null : Number(id)
  },
  async queueSendBatch(db: Db, queue: QueueName, bodies: unknown[], delaySeconds: number): Promise<number[]> {
    const ids = await db.rpc<Array<number | string> | null>('queue_send_batch', { queue_name: queue, msgs: bodies, delay_seconds: Math.max(0, Math.round(delaySeconds)) })
    return (ids ?? []).map(Number)
  },
  async queueRead<T>(db: Db, queue: QueueName, vtSeconds: number, qty: number): Promise<QueueMessage<T>[]> {
    const rows = await db.rpc<ReadRow[] | null>('queue_read', { queue_name: queue, vt: vtSeconds, qty })
    return (rows ?? []).map((r) => ({ msgId: Number(r.msg_id), readCt: Number(r.read_ct), enqueuedAt: r.enqueued_at, body: r.message as T }))
  },
  async queueDelete(db: Db, queue: QueueName, msgId: number): Promise<void> {
    await db.rpc('queue_delete', { queue_name: queue, msg_id: msgId })
  },
  async queueArchive(db: Db, queue: QueueName, msgId: number): Promise<void> {
    await db.rpc('queue_archive', { queue_name: queue, msg_id: msgId })
  },
  /** Atomic: delayed copy + delete of the current entry (resets read_ct). */
  async queueRequeue(db: Db, queue: QueueName, msgId: number, body: unknown, delaySeconds: number): Promise<number | null> {
    const id = await db.rpc<number | string | null>('queue_requeue', { queue_name: queue, msg_id: msgId, msg: body, delay_seconds: Math.max(0, Math.round(delaySeconds)) })
    return id == null ? null : Number(id)
  },
  /** Atomic: move the entry to the dead_letter queue as {source, body, reason, read_ct}. */
  async queueDeadLetter(db: Db, queue: QueueName, msgId: number, reason: string): Promise<void> {
    await db.rpc('queue_dead_letter', { queue_name: queue, msg_id: msgId, reason })
  },
  async queueMetrics(db: Db, name?: QueueName): Promise<QueueMetrics[]> {
    const rows = await db.rpc<Array<{ queue_name: string; queue_length: number | string; newest_msg_age_sec: number | null; oldest_msg_age_sec: number | null; total_messages: number | string }> | null>('queue_metrics', name ? { name } : {})
    return (rows ?? []).map((r) => ({ queue: r.queue_name, length: Number(r.queue_length), newestAgeSec: r.newest_msg_age_sec, oldestAgeSec: r.oldest_msg_age_sec, total: Number(r.total_messages) }))
  },
  async queueSetVt(db: Db, queue: QueueName, msgId: number, vtSeconds: number): Promise<void> {
    await db.rpc('queue_set_vt', { queue_name: queue, msg_id: msgId, vt: Math.max(0, Math.round(vtSeconds)) })
  },
}
