import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryDb } from '../testing/memdb'
import { testEnv } from '../testing/env'
import { installFakeProviders, type FakeProvider } from '../testing/fake-provider'
import { enqueueMessage, sweepOrphans } from '../core/send'
import { queueOmsWriteback } from '../core/oms'
import { resetProviderBuckets } from '../lib/ratelimit'
import { drainQueues, type DrainDeps } from './drain'
import { MAX_READ_CT, QUEUES } from './queue'
import { sql } from './rpc'
import type { Env } from '../types'

const T0 = new Date('2026-12-20T07:00:00Z') // 12:00 Pakistan time: outside quiet hours
let db: MemoryDb
let env: Env
let fake: FakeProvider

const deps = (over: Partial<DrainDeps> = {}): DrainDeps => ({ db, env, queue: db.queue, log: () => undefined, ...over })
const advance = (ms: number) => vi.setSystemTime(new Date(Date.now() + ms))
const msgRow = (id: string) => db.rows('messages').find((m) => m.id === id)!

function sms(key = 'k1', over: Record<string, unknown> = {}) {
  return enqueueMessage(env, db, { idempotencyKey: key, customerId: 'c1', channel: 'sms', purpose: 'transactional', payload: { text: 'hello' }, ...over })
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(T0)
  resetProviderBuckets()
  db = new MemoryDb()
  env = testEnv()
  fake = installFakeProviders()
  db.rows('customers').push({ id: 'c1', name: 'Ayesha', phone_e164: '+923001234567', email: 'a@x.pk', total_orders: 1, whatsapp_valid: null, whatsapp_last_inbound_at: null, custom: {}, merged_into: null })
})
afterEach(() => {
  fake.restore()
  vi.useRealTimers()
})

describe('enqueue', () => {
  it('is idempotent: same key = one row and one queue entry', async () => {
    const a = await sms('dup')
    const b = await sms('dup')
    expect(a.created).toBe(true)
    expect(b).toEqual({ id: null, created: false })
    expect(db.rows('messages')).toHaveLength(1)
    expect(db.queue.depth(QUEUES.send)).toBe(1)
  })

  it('far-future sends are stored as scheduled with no queue entry, near-future ones carry a queue delay', async () => {
    const far = await sms('far', { notBefore: new Date(Date.now() + 3 * 3_600_000) })
    expect(msgRow(far.id!).status).toBe('scheduled')
    expect(db.queue.depth(QUEUES.send)).toBe(0)
    const near = await sms('near', { notBefore: new Date(Date.now() + 120_000) })
    expect(msgRow(near.id!).status).toBe('queued')
    expect(db.queue.all(QUEUES.send)[0]!.visibleInMs).toBeGreaterThan(110_000) // COD: sent after 2 minutes
  })
})

describe('drain: send queue', () => {
  it('sends, records the result and acks', async () => {
    const { id } = await sms()
    const r = await drainQueues(deps())
    expect(fake.calls).toHaveLength(1)
    expect(msgRow(id!).status).toBe('sent')
    expect(msgRow(id!).attempts).toBe(1)
    expect(r.perQueue.send!.acked).toBe(1)
    expect(db.queue.depth(QUEUES.send)).toBe(0)
  })

  it('provider down: retries with exponential backoff and never loses the message', async () => {
    const { id } = await sms()
    fake.failWith(503, 'unavailable', 2)
    await drainQueues(deps())
    expect(msgRow(id!).status).toBe('queued')
    expect(msgRow(id!).attempts).toBe(1)
    const [copy] = db.queue.all(QUEUES.send)
    expect(copy!.visibleInMs).toBeGreaterThan(10_000) // ~15s backoff with jitter
    expect(db.queue.depth(QUEUES.send)).toBe(1) // exactly one entry: the original was replaced by the delayed copy

    await drainQueues(deps()) // still invisible: nothing happens
    expect(fake.calls).toHaveLength(1)

    advance(25_000)
    await drainQueues(deps()) // second failure -> ~30s
    expect(msgRow(id!).attempts).toBe(2)
    advance(45_000)
    await drainQueues(deps())
    expect(msgRow(id!).status).toBe('sent')
    expect(msgRow(id!).attempts).toBe(3)
  })

  it('a provider OUTAGE does not burn the retry budget: the breaker defers the whole queue, the message survives hours and is sent when the provider is back', async () => {
    const a = await sms('o1')
    const b = await sms('o2')
    fake.failWith(503, 'down', 1000)
    await drainQueues(deps(), { concurrency: 1 })
    expect(fake.calls).toHaveLength(1) // the first 503 opened the breaker: the second message did not even call the provider
    expect(msgRow(a.id!).attempts).toBe(1)
    expect(msgRow(b.id!).attempts).toBe(0)
    expect(msgRow(b.id!).status).toBe('queued')
    for (let i = 0; i < 20; i++) { advance(15 * 60_000); await drainQueues(deps()) } // 5 hours of outage
    expect(msgRow(a.id!).status).toBe('queued')
    expect(msgRow(a.id!).attempts).toBeLessThan(25) // probes are rare (breaker backoff capped at 10 min), and attempts are irrelevant for an outage
    expect(db.queue.depth(QUEUES.send)).toBe(2)
    fake.calls.length = 0
    fake.restore(); fake = installFakeProviders() // provider recovers
    advance(15 * 60_000)
    await drainQueues(deps())
    expect(msgRow(a.id!).status).toBe('sent')
    expect(msgRow(b.id!).status).toBe('sent')
  })

  it('an outage longer than the retry window (24h transactional) finally fails the message, with an alert', async () => {
    const { id } = await sms()
    fake.failWith(500, 'boom', 5000)
    for (let i = 0; i < 30; i++) { await drainQueues(deps()); advance(2 * 3_600_000) }
    expect(msgRow(id!).status).toBe('failed')
    expect(db.rows('message_events').some((e) => e.type === 'failed')).toBe(true)
    expect(db.queue.depth(QUEUES.send)).toBe(0)
  })

  it('an ambiguous outcome (timeout) on a provider without idempotency is NOT resent: recorded as sent-unconfirmed', async () => {
    const { id } = await sms()
    const orig = globalThis.fetch
    vi.stubGlobal('fetch', vi.fn(async () => { throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }) }))
    await drainQueues(deps())
    expect(msgRow(id!).status).toBe('sent')
    expect(String(msgRow(id!).status_reason)).toMatch(/^unconfirmed/)
    vi.stubGlobal('fetch', orig)
    await drainQueues(deps())
    expect(fake.calls).toHaveLength(0) // nothing was sent a second time
  })

  it('a permanent provider error fails immediately without retries', async () => {
    const { id } = await sms()
    fake.failWith(400, 'invalid number msisdn')
    await drainQueues(deps())
    expect(msgRow(id!).status).toBe('failed')
    expect(msgRow(id!).attempts).toBe(1)
    expect(db.rows('suppression_list')).toHaveLength(1) // invalid number is suppressed
    expect(db.queue.depth(QUEUES.send)).toBe(0)
  })

  it('unexpected handler errors back off via the visibility timeout, then dead-letter the message (marked failed)', async () => {
    const { id } = await sms()
    const boom = { send: async () => { throw new Error('database blip') } }
    for (let i = 0; i < MAX_READ_CT; i++) {
      const r = await drainQueues(deps({ handlers: boom }))
      expect(r.perQueue.send!.retried).toBe(1)
      expect(db.queue.depth(QUEUES.deadLetter)).toBe(0)
      advance(2 * 3_600_000) // longer than the max backoff
    }
    // read #9: poison guard moves it to the DLQ; the DLQ handler (real one) marks the message failed
    const last = await drainQueues(deps({ handlers: boom }))
    expect(last.perQueue.send!.deadLettered).toBe(1)
    expect(msgRow(id!).status).toBe('failed')
    expect(msgRow(id!).status_reason).toBe('dead-lettered after repeated consumer errors')
    expect(db.queue.depth(QUEUES.send)).toBe(0)
    expect(db.queue.depth(QUEUES.deadLetter)).toBe(0)
    expect(db.queue.archivedBodies(QUEUES.deadLetter)).toHaveLength(1) // audit trail kept
  })

  it('time budget: stops starting work at the deadline and hands unstarted messages straight back', async () => {
    for (let i = 0; i < 10; i++) await sms(`b${i}`)
    let clock = Date.now()
    const slow = { send: async () => { clock += 1000 } } // each message "takes" one second
    const r = await drainQueues(deps({ now: () => clock, handlers: slow }), { deadline: clock + 2500, concurrency: 1, batchSize: 10 })
    expect(r.stoppedBy).toBe('deadline')
    expect(r.perQueue.send!.acked).toBe(3)
    expect(r.perQueue.send!.skippedForBudget).toBe(7)
    expect(db.queue.depth(QUEUES.send)).toBe(7)
    expect(db.queue.all(QUEUES.send).every((m) => m.visibleInMs === 0)).toBe(true) // visible immediately, not after the 120s vt
  })

  it('concurrent consumers: a duplicated queue entry is sent exactly once', async () => {
    const { id } = await sms()
    await db.queue.send(QUEUES.send, { messageId: id }) // at-least-once delivery
    await Promise.all([drainQueues(deps()), drainQueues(deps())])
    expect(fake.calls).toHaveLength(1)
    expect(msgRow(id!).status).toBe('sent')
    expect(db.queue.depth(QUEUES.send)).toBe(0)
  })

  it('crash recovery: a consumer that died mid-send is recovered when its lease and the visibility timeout expire', async () => {
    const { id } = await sms()
    const [claimed] = await db.queue.read(QUEUES.send, 120, 1)
    expect(claimed).toBeDefined()
    expect(await sql.claimMessageForSend(db, id!, 90)).not.toBeNull() // ...then the consumer crashed
    expect(msgRow(id!).status).toBe('sending')
    await drainQueues(deps())
    expect(fake.calls).toHaveLength(0) // invisible and leased
    advance(130_000)
    await drainQueues(deps())
    expect(msgRow(id!).status).toBe('sent')
    expect(msgRow(id!).attempts).toBe(2) // the crashed attempt counts
    expect(fake.calls).toHaveLength(1)
  })

  it('a live lease blocks takeover (message skipped, not sent twice)', async () => {
    const { id } = await sms()
    await sql.claimMessageForSend(db, id!, 90)
    await drainQueues(deps())
    expect(fake.calls).toHaveLength(0)
    expect(db.queue.depth(QUEUES.send)).toBe(0) // acked as skipped; sweepOrphans is the safety net
  })

  it('quiet hours defer marketing messages (delay is not capped at 12h)', async () => {
    vi.setSystemTime(new Date('2026-12-20T18:30:00Z')) // 23:30 PKT
    db.rows('consents').push({ customer_id: 'c1', channel: 'sms', status: 'opted_in' })
    const { id } = await sms('mk', { purpose: 'marketing', applyFrequencyCap: false })
    await drainQueues(deps())
    expect(fake.calls).toHaveLength(0)
    expect(msgRow(id!).status).toBe('queued')
    expect(msgRow(id!).attempts).toBe(0)
    const delayMs = db.queue.all(QUEUES.send)[0]!.visibleInMs
    expect(delayMs).toBeGreaterThan(9.4 * 3_600_000) // until 09:00 PKT = 04:00 UTC
    expect(delayMs).toBeLessThan(9.6 * 3_600_000)
    advance(delayMs + 1000)
    await drainQueues(deps())
    expect(msgRow(id!).status).toBe('sent')
  })

  it('respects the per-provider rate limit by deferring, not dropping', async () => {
    env = testEnv({ PROVIDER_RATES: 'sms=1' })
    const a = await sms('r1')
    const b = await sms('r2')
    await drainQueues(deps())
    const statuses = [msgRow(a.id!).status, msgRow(b.id!).status].sort()
    expect(statuses).toEqual(['queued', 'sent'])
    expect(fake.calls).toHaveLength(1)
    advance(3000)
    await drainQueues(deps())
    expect(msgRow(a.id!).status).toBe('sent')
    expect(msgRow(b.id!).status).toBe('sent')
  })

  it('global per-second provider cap (SQL reservation) defers when exhausted', async () => {
    const a = await sms('g1')
    await db.rpc('reserve_provider_capacity', { p_provider: 'sms', p_wanted: 20, p_per_second: 20 }) // another worker used the whole second
    await drainQueues(deps())
    expect(msgRow(a.id!).status).toBe('queued')
    expect(msgRow(a.id!).attempts).toBe(0)
    advance(2000)
    await drainQueues(deps())
    expect(msgRow(a.id!).status).toBe('sent')
  })

  it('paused campaigns hold their messages; cancelled campaigns cancel them', async () => {
    db.rows('campaigns').push({ id: 'camp1', status: 'paused' })
    const { id } = await sms('cp', { campaignId: 'camp1' })
    await drainQueues(deps())
    expect(msgRow(id!).status).toBe('queued')
    expect(fake.calls).toHaveLength(0)
    db.rows('campaigns')[0]!.status = 'cancelled'
    advance(301_000)
    await drainQueues(deps())
    expect(msgRow(id!).status).toBe('cancelled')
  })
})

describe('drain: polling mode', () => {
  it('keeps polling until the deadline and picks up work that arrives meanwhile', async () => {
    let polls = 0
    const sleep = async (ms: number) => { polls++; advance(ms); if (polls === 2) await sms('late') }
    const r = await drainQueues(deps({ sleep }), { budgetMs: 10_000, pollIntervalMs: 1000 })
    expect(fake.calls).toHaveLength(1) // the message enqueued during the 2nd idle poll was sent in the same invocation
    expect(r.stoppedBy).toBe('deadline')
  })
  it('without pollIntervalMs it returns as soon as the queues are empty', async () => {
    const r = await drainQueues(deps(), { budgetMs: 10_000 })
    expect(r.stoppedBy).toBe('empty')
    expect(r.processed).toBe(0)
  })
})

describe('sweepOrphans (safety net)', () => {
  it('re-enqueues a queued row whose queue entry was lost, once', async () => {
    const { id } = await sms()
    await db.queue.delete(QUEUES.send, db.queue.all(QUEUES.send)[0]!.msgId) // queue entry lost
    msgRow(id!).queued_at = new Date(Date.now() - 20 * 60_000).toISOString()
    expect(await sweepOrphans(env, db)).toBe(1)
    expect(await sweepOrphans(env, db)).toBe(0) // stamped: not swept again
    await drainQueues(deps())
    expect(msgRow(id!).status).toBe('sent')
  })

  it('re-enqueues a sending row whose lease expired, and leaves deferred rows alone', async () => {
    const { id } = await sms('x1')
    await db.queue.delete(QUEUES.send, db.queue.all(QUEUES.send)[0]!.msgId)
    await sql.claimMessageForSend(db, id!, 90) // crashed consumer, queue entry gone
    advance(5 * 60_000)
    const deferred = await sms('x2', { notBefore: new Date(Date.now() + 8 * 3_600_000) }) // far future: scheduled, not queued
    expect(await sweepOrphans(env, db)).toBe(1)
    await drainQueues(deps())
    expect(msgRow(id!).status).toBe('sent')
    expect(msgRow(deferred.id!).status).toBe('scheduled')
  })

  it('releaseScheduledMessages moves due scheduled rows into the queue', async () => {
    const { releaseScheduledMessages } = await import('../core/send')
    const { id } = await sms('sch', { notBefore: new Date(Date.now() + 3 * 3_600_000) })
    expect(await releaseScheduledMessages(env, db)).toBe(0)
    advance(3 * 3_600_000 + 1000)
    expect(await releaseScheduledMessages(env, db)).toBe(1)
    await drainQueues(deps())
    expect(msgRow(id!).status).toBe('sent')
  })
})

describe('drain: webhook_retry queue (OMS write-back)', () => {
  beforeEach(() => {
    db.rows('orders').push({ id: 'o1', order_number: '#1001' })
  })

  it('delivers a tag; on OMS failure retries with a growing queue delay; then succeeds', async () => {
    await queueOmsWriteback(db, 'o1', '#1001', { tag: 'COD Confirmed' }, 'k:tag')
    expect(db.queue.depth(QUEUES.webhookRetry)).toBe(1)
    fake.failWith(500, 'oms down', 1)
    await drainQueues(deps())
    const row = db.rows('oms_outbox')[0]!
    expect(row.status).toBe('pending')
    expect(row.attempts).toBe(1)
    expect(db.queue.depth(QUEUES.webhookRetry)).toBe(1)
    expect(db.queue.all(QUEUES.webhookRetry)[0]!.visibleInMs).toBeGreaterThan(100_000) // 2 min backoff
    advance(3 * 60_000)
    await drainQueues(deps())
    expect(row.status).toBe('done')
    expect(db.queue.depth(QUEUES.webhookRetry)).toBe(0)
    expect(fake.calls.filter((c) => c.url.includes('/tags'))).toHaveLength(2)
  })

  it('duplicate queue copies never double-write a note', async () => {
    await queueOmsWriteback(db, 'o1', '#1001', { note: 'hello' }, 'k:note')
    await db.queue.send(QUEUES.webhookRetry, db.queue.all(QUEUES.webhookRetry)[0]!.body)
    await Promise.all([drainQueues(deps()), drainQueues(deps())])
    expect(fake.calls.filter((c) => c.url.includes('/notes'))).toHaveLength(1)
  })

  it('stops after 20 attempts: row failed', async () => {
    await queueOmsWriteback(db, 'o1', '#1001', { tag: 'X' }, 'k:x')
    fake.failWith(500, 'down', 50)
    for (let i = 0; i < 25; i++) { await drainQueues(deps()); advance(2 * 3_600_000) }
    expect(db.rows('oms_outbox')[0]!.status).toBe('failed')
    expect(db.queue.depth(QUEUES.webhookRetry)).toBe(0)
  })
})

describe('cron: outbox safety net', () => {
  it('re-enqueues overdue pending OMS rows whose queue entry was lost', async () => {
    const { runCron } = await import('../jobs/cron')
    db.rows('orders').push({ id: 'o1', order_number: '#1001' })
    await queueOmsWriteback(db, 'o1', '#1001', { tag: 'Unconfirmed' }, 'k:lost')
    await db.queue.delete(QUEUES.webhookRetry, db.queue.all(QUEUES.webhookRetry)[0]!.msgId) // entry lost
    advance(15 * 60_000)
    const r = await runCron('outbox', env, db)
    expect(r.steps.every((s) => s.ok)).toBe(true)
    expect(db.queue.depth(QUEUES.webhookRetry)).toBe(1)
    await drainQueues(deps())
    expect(db.rows('oms_outbox')[0]!.status).toBe('done')
  })
})
