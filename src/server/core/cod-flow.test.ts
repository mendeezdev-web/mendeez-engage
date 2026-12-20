// End-to-end COD confirmation flow through the real runner, the pgmq-backed send pipeline and the drain loop.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryDb } from '../testing/memdb'
import { testEnv } from '../testing/env'
import { installFakeProviders, type FakeProvider } from '../testing/fake-provider'
import { drainQueues } from '../queue/drain'
import { resetProviderBuckets } from '../lib/ratelimit'
import { applyEvent, handleCodReply, runCodTimers, startCodFlow } from './cod-runner'
import { runCron } from '../jobs/cron'
import type { Env } from '../types'

const T0 = new Date('2026-12-20T07:00:00Z')
let db: MemoryDb
let env: Env
let fake: FakeProvider

const advance = (ms: number) => vi.setSystemTime(new Date(Date.now() + ms))
const drain = () => drainQueues({ db, env, queue: db.queue, log: () => undefined })
const cod = () => db.rows('cod_confirmations')[0]!
const msgs = (tag: string) => db.rows('messages').filter((m) => m.purpose_tag === tag)
const waCalls = () => fake.calls.filter((c) => c.url.includes('graph.facebook.com'))
const outboxTags = () => db.rows('oms_outbox').filter((o) => o.action === 'tag').map((o) => o.tag)

function order(over: Record<string, unknown> = {}) {
  db.rows('orders').push({ id: 'o1', order_number: '#1001', shopify_order_id: '1001', customer_id: 'c1', payment_method: 'cod', source: 'online', total: 3500, shipping_address: { address1: 'House 5', city: 'Lahore' }, city: 'Lahore', placed_at: new Date().toISOString(), ...over })
  db.rows('order_items').push({ order_id: 'o1', title: 'Kurta', quantity: 2 })
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(T0)
  resetProviderBuckets()
  db = new MemoryDb()
  env = testEnv()
  fake = installFakeProviders()
  db.rows('customers').push({ id: 'c1', name: 'Ayesha Khan', phone_e164: '+923001234567', email: null, total_orders: 1, cod_refused: 0, cod_returned: 0, whatsapp_valid: null, whatsapp_last_inbound_at: null, language: 'English', custom: {}, merged_into: null })
})
afterEach(() => {
  fake.restore()
  vi.useRealTimers()
})

describe('COD confirmation flow', () => {
  it('sends the WhatsApp confirmation after the 60-second delay (inside the 2-minute promise) and waits for the answer', async () => {
    order()
    await startCodFlow(env, db, 'o1')
    expect(cod().state).toBe('pending_send')
    await drain()
    expect(waCalls()).toHaveLength(0) // not yet
    advance(65_000)
    await drain()
    expect(waCalls()).toHaveLength(1)
    const body = waCalls()[0]!.body as { template: { name: string; components: Array<{ type: string; sub_type?: string; parameters: Array<{ payload?: string; text?: string }> }> } }
    expect(body.template.name).toBe('cod_order_confirmation')
    const buttons = body.template.components.filter((c) => c.type === 'button').map((c) => c.parameters[0]!.payload)
    expect(buttons).toEqual(['cod:o1:confirm', 'cod:o1:cancel', 'cod:o1:change_address'])
    expect(cod().state).toBe('awaiting_reply') // onSent hook drove the state machine
    expect(cod().first_sent_at).toBeTruthy()
  })

  it('a duplicate order webhook never starts a second flow or sends a second message', async () => {
    order()
    await startCodFlow(env, db, 'o1')
    await startCodFlow(env, db, 'o1')
    expect(db.rows('cod_confirmations')).toHaveLength(1)
    expect(msgs('cod_confirm')).toHaveLength(1)
  })

  it('Confirm: OMS gets a tag + time-stamped note through the retry queue, customer gets a thank-you', async () => {
    order()
    await startCodFlow(env, db, 'o1')
    advance(65_000)
    await drain()
    db.rows('customers')[0]!.whatsapp_last_inbound_at = new Date().toISOString() // the tap opens the 24h window
    expect(await handleCodReply(env, db, 'c1', { buttonPayload: 'cod:o1:confirm' })).toBe(true)
    expect(cod().state).toBe('confirmed')
    expect(outboxTags()).toContain('Customer confirmed')
    expect(db.rows('oms_outbox').some((o) => o.action === 'note')).toBe(true)
    await drain()
    expect(db.rows('oms_outbox').every((o) => o.status === 'done')).toBe(true)
    expect(fake.calls.some((c) => c.url.includes('/orders/%231001/tags'))).toBe(true)
    expect(msgs('cod_thanks')[0]!.status).toBe('sent')
  })

  it('OMS down: write-backs are kept and delivered later (never lost)', async () => {
    order()
    await startCodFlow(env, db, 'o1')
    advance(65_000)
    await drain()
    await handleCodReply(env, db, 'c1', { buttonPayload: 'cod:o1:cancel' })
    fake.failWith(503, 'oms down', 2)
    await drain()
    expect(db.rows('oms_outbox').some((o) => o.status === 'pending')).toBe(true)
    advance(10 * 60_000)
    await drain()
    expect(db.rows('oms_outbox').every((o) => o.status === 'done')).toBe(true)
  })

  it('no answer and WhatsApp not delivered after 4 hours: SMS with a confirmation link instead of a reminder', async () => {
    order()
    await startCodFlow(env, db, 'o1')
    advance(65_000)
    await drain()
    advance(4 * 3_600_000)
    await runCodTimers(env, db)
    expect(cod().state).toBe('reminded')
    expect(msgs('cod_reminder')).toHaveLength(0)
    expect(msgs('cod_sms_link')).toHaveLength(1)
  })

  it('no answer: one reminder after 4 hours, Unconfirmed tag after 24 hours', async () => {
    order()
    await startCodFlow(env, db, 'o1')
    advance(65_000)
    await drain()
    await applyEvent(env, db, 'o1', { type: 'WA_DELIVERED' }) // delivery receipt from Meta
    advance(4 * 3_600_000)
    await runCodTimers(env, db)
    expect(cod().state).toBe('reminded')
    expect(msgs('cod_reminder')).toHaveLength(1)
    await runCodTimers(env, db) // not twice
    expect(msgs('cod_reminder')).toHaveLength(1)
    advance(21 * 3_600_000)
    await runCodTimers(env, db)
    expect(cod().state).toBe('unconfirmed')
    expect(outboxTags()).toContain('Unconfirmed')
    await drain()
    expect(msgs('cod_reminder')[0]!.status).toBe('sent')
  })

  it('the /api/cron/cod job (runCron) runs the timers; a concurrent second call finds the job locked and does nothing', async () => {
    order()
    await startCodFlow(env, db, 'o1')
    advance(65_000)
    await drain()
    await applyEvent(env, db, 'o1', { type: 'WA_DELIVERED' })
    advance(4 * 3_600_000)
    const [a, b] = await Promise.all([runCron('cod', env, db), runCron('cod', env, db)])
    expect([a.locked, b.locked].sort()).toEqual([false, true])
    expect(cod().state).toBe('reminded')
    expect(msgs('cod_reminder')).toHaveLength(1)
    expect((await runCron('cod', env, db)).locked).toBe(false) // lock released after the run
  })

  it('WhatsApp number not on WhatsApp: SMS with a confirmation link goes out instead', async () => {
    order()
    await startCodFlow(env, db, 'o1')
    advance(65_000)
    fake.failWith(400, { error: { code: 131026, message: 'Message undeliverable' } })
    await drain()
    expect(msgs('cod_confirm')[0]!.status).toBe('failed')
    expect(db.rows('customers')[0]!.whatsapp_valid).toBe(false)
    expect(cod().sms_fallback_sent_at).toBeTruthy()
    await drain()
    const sms = fake.calls.find((c) => c.url.includes('sms.test'))!
    expect((sms.body as { text: string }).text).toMatch(/https:\/\/engage\.test\/api\/c\/\S+/) // signed confirmation link
    expect(msgs('cod_sms_link')[0]!.status).toBe('sent')
  })

  it('prepaid orders skip the confirmation and get the order-confirmed message', async () => {
    order({ payment_method: 'prepaid' })
    await startCodFlow(env, db, 'o1')
    expect(cod().state).toBe('skipped_prepaid')
    expect(msgs('cod_confirm')).toHaveLength(0)
    expect(msgs('order_confirmed')).toHaveLength(1)
  })

  it('high-risk customers are flagged on the order and in the OMS', async () => {
    db.rows('customers')[0]!.cod_refused = 2
    order()
    await startCodFlow(env, db, 'o1')
    expect(db.rows('orders')[0]!.cod_risk_flag).toBe(true)
    expect(outboxTags()).toContain('High COD Risk')
  })

  it('a staff move in the OMS (approved) stops the automation', async () => {
    order()
    await startCodFlow(env, db, 'o1')
    const { onOmsStageChanged } = await import('./cod-runner')
    await onOmsStageChanged(env, db, 'o1', 'approved')
    expect(cod().locked).toBe(true)
    advance(30 * 3_600_000)
    await runCodTimers(env, db)
    expect(cod().state).not.toBe('unconfirmed')
  })
})
