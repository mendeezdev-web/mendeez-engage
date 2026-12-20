// Outgoing webhooks: other systems (e.g. the OMS) react to replies and events. HMAC signed; every delivery is a pgmq
// `webhook_retry` message ({kind:'outgoing', id}), retried by the drain loop with exponential backoff (queue delay).
import type { Db } from '../db/rest'
import { hmacSha256, toHex } from '../lib/crypto'
import { safePost } from '../lib/safe-fetch'
import { QUEUES } from '../queue/queue'
import { PgmqQueue } from '../queue/pgmq'
import type { WebhookRetryJob } from '../types'
import type { DeliveryOutcome } from './oms'

export interface OutgoingWebhook { id: string; url: string; secret: string; events: string[] }
interface Delivery { id: string; webhook_id: string; event: string; payload: unknown; attempts: number }

/** Fan an event out to every active subscriber (matched by exact name or "prefix.*"). */
export async function emitOutgoing(db: Db, event: string, payload: Record<string, unknown>): Promise<void> {
  const hooks = await db.select<OutgoingWebhook>('outgoing_webhooks', { where: { active: true } })
  const matches = hooks.filter((h) => h.events.some((e) => e === event || (e.endsWith('.*') && event.startsWith(e.slice(0, -1))) || e === '*'))
  if (!matches.length) return
  const rows = await db.insert<{ id: string }>('webhook_deliveries', matches.map((h) => ({ webhook_id: h.id, event, payload: { event, at: new Date().toISOString(), data: payload } })))
  if (rows.length) await new PgmqQueue(db).sendBatch(QUEUES.webhookRetry, rows.map((r) => ({ kind: 'outgoing', id: r.id }) satisfies WebhookRetryJob))
}

export const OUTGOING_MAX_ATTEMPTS = 8
const CLAIM_LEASE_SECONDS = 60

/** One delivery per call (the webhook_retry handler re-enqueues failures with the returned delay). */
export async function deliverOutgoing(db: Db, id: string): Promise<DeliveryOutcome> {
  const claimed = await db.update<Delivery>('webhook_deliveries', { id, status: 'pending', next_attempt_at: { lte: new Date().toISOString() } }, { next_attempt_at: new Date(Date.now() + CLAIM_LEASE_SECONDS * 1000).toISOString() })
  const d = claimed[0]
  if (!d) return { outcome: 'skipped' }
  const [hook] = await db.select<OutgoingWebhook>('outgoing_webhooks', { where: { id: d.webhook_id }, limit: 1 })
  if (!hook) { await db.update('webhook_deliveries', { id: d.id }, { status: 'failed' }); return { outcome: 'failed' } }
  const body = JSON.stringify(d.payload)
  const sig = toHex(await hmacSha256(hook.secret, body))
  let code = 0
  try {
    // URL re-validated + resolved at delivery time, connection pinned to the checked address, redirects never followed (a 3xx is a failure)
    const res = await safePost(hook.url, { headers: { 'Content-Type': 'application/json', 'X-Mendeez-Signature': `sha256=${sig}`, 'X-Mendeez-Event': d.event }, body, timeoutMs: 15_000 })
    code = res.status
  } catch (e) {
    if (e instanceof Error && /public (https )?(endpoint|address)|non-public/.test(e.message)) { // permanent: the URL itself is not allowed, retrying cannot help
      await db.update('webhook_deliveries', { id: d.id }, { attempts: d.attempts + 1, status: 'failed' })
      return { outcome: 'failed' }
    }
    /* network error: retry below */
  }
  const attempts = d.attempts + 1
  const ok = code >= 200 && code < 300
  const failed = !ok && attempts >= OUTGOING_MAX_ATTEMPTS
  const retryAfterSeconds = Math.min(60, 2 ** attempts) * 60
  await db.update('webhook_deliveries', { id: d.id }, {
    attempts, response_code: code || null, status: ok ? 'delivered' : failed ? 'failed' : 'pending',
    next_attempt_at: new Date(Date.now() + retryAfterSeconds * 1000).toISOString(),
  })
  return ok ? { outcome: 'done' } : failed ? { outcome: 'failed' } : { outcome: 'retry', retryAfterSeconds }
}
