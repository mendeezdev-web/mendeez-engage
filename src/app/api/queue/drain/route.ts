import { getDb } from '@/server/db/client'
import { getEnv } from '@/server/env'
import { HTTP_TIMEOUT_MS } from '@/server/lib/http'
import { drainQueues } from '@/server/queue/drain'
import { PgmqQueue } from '@/server/queue/pgmq'
import { requireCronSecret } from '../../_lib/cron-auth'
import { json, safe } from '../../_lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Time budget for STARTING work. A message started at the deadline can still take one provider call (HTTP_TIMEOUT_MS) plus a few
 * database calls (each bounded by DB_TIMEOUT_MS), so the budget leaves maxDuration - HTTP timeout - 10s of headroom: the invocation
 * is never killed mid-send (which would leave the row 'sending' and re-send it after the lease).
 */
const MAX_BUDGET_MS = 60_000 - HTTP_TIMEOUT_MS - 10_000

// Worker loop: claims batches from pgmq (send, journey_step, webhook_retry, dead_letter), sends through the providers,
// acks / retries with backoff / dead-letters. pg_cron calls it every minute; a standalone Node worker can call drainQueues() in a loop instead.
// Optional query: ?budgetMs=&batchSize=&concurrency= (budgetMs is clamped to MAX_BUDGET_MS so in-flight work finishes before maxDuration).
export const POST = safe('queue/drain', async (req) => {
  const denied = requireCronSecret(req)
  if (denied) return denied
  const q = new URL(req.url).searchParams
  const num = (k: string, max: number, min = 1) => {
    const v = Number(q.get(k))
    return Number.isFinite(v) && v >= min ? Math.min(v, max) : undefined
  }
  const db = getDb()
  const report = await drainQueues(
    { db, env: getEnv(), queue: new PgmqQueue(db) },
    { budgetMs: num('budgetMs', MAX_BUDGET_MS, 1_000) ?? MAX_BUDGET_MS, batchSize: num('batchSize', 100), concurrency: num('concurrency', 20) },
  )
  return json({ ok: true, ...report })
})
