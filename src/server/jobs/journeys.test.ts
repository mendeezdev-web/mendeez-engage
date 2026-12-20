import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryDb } from '../testing/memdb'
import { testEnv } from '../testing/env'
import { installFakeProviders, type FakeProvider } from '../testing/fake-provider'
import { drainQueues } from '../queue/drain'
import { QUEUES } from '../queue/queue'
import { resetProviderBuckets } from '../lib/ratelimit'
import { enqueueDueEnrollments, processEnrollment } from './journeys'
import type { Env } from '../types'

let db: MemoryDb
let env: Env
let fake: FakeProvider
const T0 = new Date('2026-12-20T07:00:00Z')
const advance = (ms: number) => vi.setSystemTime(new Date(Date.now() + ms))
const enr = () => db.rows('journey_enrollments')[0]!

function seed(nodes: Array<Record<string, unknown>>, edges: Array<[string, string]>, journey: Record<string, unknown> = {}) {
  db.rows('journeys').push({ id: 'j1', name: 'Welcome', type: 'event', status: 'active', published_version: 1, trigger: {}, entry: {}, segment_id: null, goal: {}, exit_criteria: [], schedule: {}, ...journey })
  for (const n of nodes) db.rows('journey_nodes').push({ journey_id: 'j1', version: 1, config: {}, ...n })
  for (const [from_key, to_key] of edges) db.rows('journey_edges').push({ journey_id: 'j1', version: 1, from_key, to_key, label: 'next' })
  db.rows('journey_enrollments').push({ id: 'e1', journey_id: 'j1', version: 1, customer_id: 'c1', status: 'active', current_node_key: 's', next_run_at: new Date(Date.now() - 1000).toISOString(), wait_event: null, context: {}, entered_at: new Date(Date.now() - 3600_000).toISOString(), attempts: 0 })
}
const simple = () => seed(
  [{ key: 't', type: 'trigger' }, { key: 's', type: 'send', config: { channel: 'sms', purpose: 'transactional', content: { body: 'Hi {{name}}' } } }, { key: 'w', type: 'wait', config: { hours: 1 } }, { key: 'x', type: 'exit' }],
  [['t', 's'], ['s', 'w'], ['w', 'x']],
)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(T0)
  resetProviderBuckets()
  db = new MemoryDb()
  env = testEnv()
  fake = installFakeProviders()
  db.rows('customers').push({ id: 'c1', name: 'Ayesha Khan', phone_e164: '+923001234567', email: null, total_orders: 1, language: 'English', custom: {}, merged_into: null })
})
afterEach(() => { fake.restore(); vi.useRealTimers() })

describe('journey step queue', () => {
  it('enqueueDueEnrollments queues only enrollments that are due', async () => {
    simple()
    db.rows('journey_enrollments').push({ id: 'e2', journey_id: 'j1', version: 1, customer_id: 'c1', status: 'waiting', next_run_at: new Date(Date.now() + 3600_000).toISOString() })
    expect(await enqueueDueEnrollments(db, 100, db.queue)).toBe(1)
    expect(db.queue.all(QUEUES.journeyStep).map((m) => m.body)).toEqual([{ enrollmentId: 'e1' }])
  })

  it('runs the send step, then waits for the Wait block', async () => {
    simple()
    expect(await processEnrollment(env, db, 'e1')).toBe('processed')
    expect(db.rows('messages')).toHaveLength(1)
    expect(db.rows('messages')[0]!.idempotency_key).toBe('j:e1:s')
    expect(enr().status).toBe('waiting')
    expect(enr().current_node_key).toBe('x')
    expect(new Date(enr().next_run_at as string).getTime()).toBe(Date.now() + 3600_000)
  })

  it('claims the enrollment: concurrent copies of the same job run it once', async () => {
    simple()
    const r = await Promise.all([processEnrollment(env, db, 'e1'), processEnrollment(env, db, 'e1')])
    expect(r.sort()).toEqual(['processed', 'skipped'])
    expect(db.rows('messages')).toHaveLength(1)
  })

  it('a not-yet-due enrollment is skipped', async () => {
    simple()
    enr().next_run_at = new Date(Date.now() + 60_000).toISOString()
    expect(await processEnrollment(env, db, 'e1')).toBe('skipped')
  })

  it('paused journeys are frozen (+5 min), not lost', async () => {
    simple()
    db.rows('journeys')[0]!.status = 'paused'
    expect(await processEnrollment(env, db, 'e1')).toBe('paused')
    expect(new Date(enr().next_run_at as string).getTime()).toBe(Date.now() + 5 * 60_000)
    expect(db.rows('messages')).toHaveLength(0)
  })

  it('end to end through the drain loop: send now, exit one hour later', async () => {
    simple()
    const run = () => drainQueues({ db, env, queue: db.queue, log: () => undefined })
    await enqueueDueEnrollments(db, 100, db.queue)
    await run() // journey step -> message queued -> send queue handled in the same drain round
    await run()
    expect(fake.calls.filter((c) => c.url.includes('sms.test'))).toHaveLength(1)
    expect(db.rows('messages')[0]!.status).toBe('sent')
    advance(3600_000 + 1000)
    await enqueueDueEnrollments(db, 100, db.queue)
    await run()
    expect(enr().status).toBe('completed')
  })

  it('a failing step is retried with backoff and marked failed after 8 attempts', async () => {
    seed([{ key: 't', type: 'trigger' }, { key: 'h', type: 'webhook', config: { url: 'http://hook.test/x' } }, { key: 'x', type: 'exit' }], [['t', 'h'], ['h', 'x']])
    enr().current_node_key = 'h'
    fake.failWith(500, 'err', 20)
    expect(await processEnrollment(env, db, 'e1')).toBe('error')
    expect(enr().attempts).toBe(1)
    expect(new Date(enr().next_run_at as string).getTime()).toBe(Date.now() + 2 * 60_000)
    for (let i = 0; i < 7; i++) { advance(3_600_000); await processEnrollment(env, db, 'e1') }
    expect(enr().status).toBe('failed')
  })
})
