// OMS write-back through a durable outbox: tags + time-stamped notes are never lost if the OMS is down.
// Each row is also sent to the pgmq `webhook_retry` queue; the drain loop delivers one row per message and re-enqueues
// failures with exponential backoff (delay = queue delay). The outbox cron (sweep_webhook_retries) re-enqueues rows whose queue entry was lost.
import type { Env } from '../types'
import type { Db } from '../db/rest'
import { omsAddNote, omsAddTag } from '../providers/oms'
import { QUEUES } from '../queue/queue'
import { PgmqQueue } from '../queue/pgmq'
import type { WebhookRetryJob } from '../types'

export interface OutboxItem {
  id: string; order_ref: string; action: 'tag' | 'note'; tag: string | null; body: string | null; attempts: number; created_at: string
}

/** Queue a tag or note for the OMS. `idempotencyKey` makes redeliveries harmless. */
export async function queueOmsWriteback(db: Db, orderId: string, orderRef: string, item: { tag: string } | { note: string }, idempotencyKey: string): Promise<void> {
  const rows = await db.insert<{ id: string }>('oms_outbox', {
    order_id: orderId, order_ref: orderRef, idempotency_key: idempotencyKey,
    ...('tag' in item ? { action: 'tag', tag: item.tag } : { action: 'note', body: item.note }),
  }, { onConflict: 'idempotency_key', ignoreDuplicates: true })
  const id = rows[0]?.id
  if (id) await new PgmqQueue(db).send(QUEUES.webhookRetry, { kind: 'oms', id } satisfies WebhookRetryJob)
}

export const backoffMinutes = (attempts: number) => Math.min(60, 2 ** Math.min(attempts, 6))

export const OMS_MAX_ATTEMPTS = 20
const CLAIM_LEASE_SECONDS = 120

export type DeliveryOutcome = { outcome: 'done' | 'failed' | 'skipped' } | { outcome: 'retry'; retryAfterSeconds: number }

/** Delivers ONE outbox row (called by the webhook_retry handler). The claim moves next_attempt_at forward, so concurrent copies of the message cannot double-write a note. */
export async function deliverOmsOutboxItem(env: Env, db: Db, id: string): Promise<DeliveryOutcome> {
  const claimed = await db.update<OutboxItem>('oms_outbox', { id, status: 'pending', next_attempt_at: { lte: new Date().toISOString() } }, { next_attempt_at: new Date(Date.now() + CLAIM_LEASE_SECONDS * 1000).toISOString() })
  const it = claimed[0]
  if (!it) return { outcome: 'skipped' } // done already, or not due yet (a delayed copy is still queued)
  try {
    // notes carry the time they were written, not the time they were delivered
    if (it.action === 'tag') await omsAddTag(env, it.order_ref, it.tag!)
    else await omsAddNote(env, it.order_ref, it.body!, new Date(it.created_at))
    await db.update('oms_outbox', { id: it.id }, { status: 'done', done_at: new Date().toISOString(), attempts: it.attempts + 1 })
    return { outcome: 'done' }
  } catch (e) {
    const attempts = it.attempts + 1
    const failed = attempts >= OMS_MAX_ATTEMPTS
    const retryAfterSeconds = backoffMinutes(attempts) * 60
    await db.update('oms_outbox', { id: it.id }, {
      attempts, last_error: String(e instanceof Error ? e.message : e).slice(0, 300),
      status: failed ? 'failed' : 'pending', next_attempt_at: new Date(Date.now() + retryAfterSeconds * 1000).toISOString(),
    })
    return failed ? { outcome: 'failed' } : { outcome: 'retry', retryAfterSeconds }
  }
}

