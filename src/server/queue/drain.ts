// Queue worker loop. Framework-agnostic: takes { db, env, queue } and a time budget, claims batches from the queues,
// runs the handlers, and acks / retries (exponential backoff) / dead-letters. The Next.js route POST /api/queue/drain
// calls it per invocation; a standalone Node worker would just call it in a loop - no logic changes.
import type { Db } from '../db/rest'
import { one } from '../db/rest'
import type { Env, SendJob } from '../types'
import { registerCodHooks } from '../core/cod-runner'
import { DRAIN_ORDER, MAX_READ_CT, QUEUES, QUEUE_VT, retryDelaySeconds, type Queue, type QueueMessage, type QueueName } from './queue'
import { HANDLERS, type Handler } from './handlers'

export interface DrainDeps {
  db: Db
  env: Env
  queue: Queue
  /** Injectable clock (ms). */
  now?: () => number
  /** Injectable sleep for the poll loop. */
  sleep?: (ms: number) => Promise<void>
  handlers?: Partial<Record<QueueName, Handler>>
  log?: (event: string, detail: Record<string, unknown>) => void
}

export interface DrainOptions {
  /** Absolute stop time (epoch ms). No new message is started after it. */
  deadline?: number
  /** Alternative to deadline: milliseconds from now. Default 30s (see the route: it leaves room for one provider call + DB calls after the deadline). */
  budgetMs?: number
  /** Messages read per queue per round. Default 25. */
  batchSize?: number
  /** Messages processed in parallel inside a batch. Default 5. */
  concurrency?: number
  queues?: QueueName[]
  /** 0 (default): return as soon as every queue is empty. > 0: keep polling at this interval until the deadline (long-poll style). */
  pollIntervalMs?: number
  /** Safety stop. */
  maxMessages?: number
}

export interface QueueStats { read: number; acked: number; requeued: number; retried: number; deadLettered: number; skippedForBudget: number }
export interface DrainReport {
  perQueue: Record<string, QueueStats>
  processed: number
  stoppedBy: 'empty' | 'deadline' | 'max_messages'
  durationMs: number
}

const emptyStats = (): QueueStats => ({ read: 0, acked: 0, requeued: 0, retried: 0, deadLettered: 0, skippedForBudget: 0 })

export async function drainQueues(deps: DrainDeps, opts: DrainOptions = {}): Promise<DrainReport> {
  registerCodHooks() // message results drive the COD confirmation state machine
  const now = deps.now ?? Date.now
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const started = now()
  const deadline = opts.deadline ?? started + (opts.budgetMs ?? 30_000)
  const batchSize = opts.batchSize ?? 25
  const concurrency = Math.max(1, opts.concurrency ?? 5)
  const queues = opts.queues ?? DRAIN_ORDER
  const maxMessages = opts.maxMessages ?? Infinity
  const perQueue: Record<string, QueueStats> = Object.fromEntries(queues.map((q) => [q, emptyStats()]))
  let processed = 0
  let stoppedBy: DrainReport['stoppedBy'] = 'empty'

  rounds: while (true) {
    let readAny = false
    for (const q of queues) {
      if (now() >= deadline) { stoppedBy = 'deadline'; break rounds }
      if (processed >= maxMessages) { stoppedBy = 'max_messages'; break rounds }
      const msgs = await deps.queue.read<unknown>(q, QUEUE_VT[q], Math.min(batchSize, maxMessages - processed))
      if (!msgs.length) continue
      readAny = true
      perQueue[q]!.read += msgs.length
      await runBatch(deps, q, msgs, concurrency, deadline, now, perQueue[q]!)
      processed += msgs.length
    }
    if (!readAny) {
      if (!opts.pollIntervalMs) { stoppedBy = 'empty'; break }
      if (now() + opts.pollIntervalMs >= deadline) { stoppedBy = 'deadline'; break }
      await sleep(opts.pollIntervalMs)
    }
  }
  return { perQueue, processed, stoppedBy, durationMs: now() - started }
}

async function runBatch(deps: DrainDeps, q: QueueName, msgs: QueueMessage<unknown>[], concurrency: number, deadline: number, now: () => number, stats: QueueStats): Promise<void> {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(concurrency, msgs.length) }, async () => {
    while (next < msgs.length) {
      const msg = msgs[next++]!
      if (now() >= deadline) {
        // out of time: hand the message straight back (visible again immediately) instead of holding it for the whole vt
        stats.skippedForBudget++
        await deps.queue.setVt(q, msg.msgId, 0).catch(() => undefined)
        continue
      }
      await processOne(deps, q, msg, stats)
    }
  }))
}

async function processOne(deps: DrainDeps, q: QueueName, msg: QueueMessage<unknown>, stats: QueueStats): Promise<void> {
  const { queue, db } = deps
  const log = deps.log ?? ((event, detail) => console.error(`queue ${event}`, detail))

  // poison guard: read too many times = consumers keep crashing / failing on it
  if (msg.readCt > MAX_READ_CT) {
    await deadLetter(deps, q, msg, `read ${msg.readCt} times without completing`)
    stats.deadLettered++
    return
  }

  let settled = false // requeue() already replaced / removed the current queue entry
  const ctl = {
    requeue: async (delaySeconds: number) => {
      await queue.requeue(q, msg.msgId, msg.body, Math.max(1, Math.round(delaySeconds))) // atomic: delayed copy + delete, never lost
      settled = true
      stats.requeued++
    },
  }
  const handler = deps.handlers?.[q] ?? HANDLERS[q]
  try {
    await handler({ db, env: deps.env }, msg, ctl)
    if (!settled) {
      if (q === QUEUES.deadLetter) await queue.archive(q, msg.msgId) // keep the audit trail of what was dead-lettered
      else await queue.delete(q, msg.msgId)
      stats.acked++
    }
  } catch (e) {
    if (settled) { log('error after requeue', { queue: q, msgId: msg.msgId, error: String(e) }); return }
    log('handler error', { queue: q, msgId: msg.msgId, readCt: msg.readCt, error: e instanceof Error ? e.message : String(e) })
    // keep the message invisible for an exponentially growing delay (15s, 30s, 1m ... 1h); it is re-read afterwards
    await queue.setVt(q, msg.msgId, retryDelaySeconds(msg.readCt)).catch(() => undefined)
    stats.retried++
  }
}

async function deadLetter(deps: DrainDeps, q: QueueName, msg: QueueMessage<unknown>, reason: string): Promise<void> {
  const { queue, db } = deps
  if (q === QUEUES.deadLetter) { await queue.archive(q, msg.msgId); return } // a poisoned DLQ entry is archived, never re-dead-lettered
  if (q === QUEUES.send) {
    // only a message whose row is still in flight is worth dead-lettering; otherwise it is simply stale
    const row = await one<{ status: string }>(db, 'messages', { id: (msg.body as SendJob).messageId }).catch(() => null)
    if (!row || !['queued', 'sending'].includes(row.status)) { await queue.delete(q, msg.msgId); return }
  }
  await queue.deadLetter(q, msg.msgId, reason) // atomic move to the dead_letter queue as {source, body, reason, read_ct}
}
