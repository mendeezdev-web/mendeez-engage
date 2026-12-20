// COD confirmation flow, end to end, against the requirements doc ("COD order confirmation linked to the OMS").
//
// Real code under test: Shopify webhook handler -> order ingest -> COD runner / state machine -> send pipeline (gate, 24h window,
// SMS fallback) -> pgmq drain loop -> OMS write-back outbox -> WhatsApp webhook handler (button replies, STOP) -> cron timers.
// Faked: provider HTTP (WhatsApp / SMS / OMS via installFakeProviders), the database + pgmq (MemoryDb) and the clock (vi fake Date).
//
// Tests named "DIVERGENCE: ..." are wrapped in it.fails(): they assert what the requirements say and currently FAIL against the
// implementation (so the suite stays green). When one of them is fixed, vitest reports it as unexpectedly passing: drop `.fails`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryDb } from '../testing/memdb'
import { testEnv } from '../testing/env'
import { installFakeProviders, type FakeProvider } from '../testing/fake-provider'
import { drainQueues } from '../queue/drain'
import { runCron } from '../jobs/cron'
import { resetProviderBuckets } from '../lib/ratelimit'
import { clearSettingsCache } from '../lib/settings'
import { verifyToken } from '../lib/crypto'
import type { Env } from '../types'
import { handleShopifyTopic } from '@/app/api/_lib/handlers/shopify'
import { handleWhatsAppPayload, type WaPayload } from '@/app/api/_lib/handlers/whatsapp'
import { handleOmsStage } from '@/app/api/_lib/handlers/oms'
import { applyCodAnswer } from '@/app/api/_lib/handlers/public'
import { applyEvent, runCodTimers } from '../core/cod-runner'

const T0 = new Date('2026-12-20T07:00:00Z') // 12:00 PKT: outside quiet hours
const MIN = 60_000
const HOUR = 3_600_000
const PHONE_LOCAL = '03001234567'
const PHONE_E164 = '+923001234567'

let db: MemoryDb
let env: Env
let fake: FakeProvider
let omsCallsSeen = 0

const advance = (ms: number) => vi.setSystemTime(new Date(Date.now() + ms))
const drain = () => drainQueues({ db, env, queue: db.queue, log: () => undefined }, { batchSize: 100 })

/** What pg_cron does every minute: COD timers + queue drain. */
async function minute() {
  advance(MIN)
  await runCron('cod', env, db)
  await drain()
}
async function minutes(n: number) { for (let i = 0; i < n; i++) await minute() }

const cod = () => db.rows('cod_confirmations')[0]!
const msgs = (tag: string) => db.rows('messages').filter((m) => m.purpose_tag === tag)
const waCalls = () => fake.calls.filter((c) => c.url.includes('graph.facebook.com'))
const smsCalls = () => fake.calls.filter((c) => c.url.includes('sms.test'))
const omsCalls = (kind: 'tags' | 'notes') => fake.calls.filter((c) => c.url.includes('oms.test') && c.url.endsWith(`/${kind}`))
const omsTags = () => omsCalls('tags').map((c) => (c.body as { tag: string }).tag)
const omsNotes = () => omsCalls('notes').map((c) => c.body as { note: string; at: string; author: string })
const outboxTags = () => db.rows('oms_outbox').filter((o) => o.action === 'tag').map((o) => o.tag as string)
const outboxNotes = () => db.rows('oms_outbox').filter((o) => o.action === 'note').map((o) => o.body as string)
const customer = () => db.rows('customers')[0]!

function shopifyOrder(over: Record<string, unknown> = {}) {
  return {
    id: 5001, name: '#5001', order_number: 5001, created_at: new Date().toISOString(), financial_status: 'pending',
    total_price: '3500.00', subtotal_price: '3500.00', total_discounts: '0.00', currency: 'PKR',
    payment_gateway_names: ['Cash on Delivery (COD)'],
    customer: { id: 77, first_name: 'Ayesha', last_name: 'Khan', phone: PHONE_E164 },
    shipping_address: { phone: PHONE_LOCAL, city: 'Lahore', address1: 'House 5, Street 2', name: 'Ayesha Khan' },
    line_items: [{ product_id: 11, title: 'Kurta', quantity: 2, price: '1750.00' }],
    ...over,
  }
}
const placeOrder = (over: Record<string, unknown> = {}) => handleShopifyTopic(env, db, 'orders/create', shopifyOrder(over))
const orderId = () => db.rows('orders')[0]!.id as string

let waSeq = 0
function inbound(m: Record<string, unknown>, at = new Date()): WaPayload {
  return { entry: [{ changes: [{ field: 'messages', value: { contacts: [{ wa_id: '923001234567', profile: { name: 'Ayesha' } }], messages: [{ from: '923001234567', id: `wamid.in.${++waSeq}`, timestamp: String(Math.floor(at.getTime() / 1000)), ...m }] } }] }] } as unknown as WaPayload
}
const tap = (answer: 'confirm' | 'cancel' | 'change_address', id = orderId()) =>
  handleWhatsAppPayload(env, db, inbound({ type: 'button', button: { payload: `cod:${id}:${answer}`, text: answer }, context: { id: msgs('cod_confirm')[0]?.provider_message_id } }))
const typed = (body: string) => handleWhatsAppPayload(env, db, inbound({ type: 'text', text: { body } }))
const waStatus = (providerId: string, status: 'delivered' | 'read' | 'failed', errors?: unknown[]) =>
  handleWhatsAppPayload(env, db, { entry: [{ changes: [{ field: 'messages', value: { statuses: [{ id: providerId, status, timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: '923001234567', errors }] } }] }] } as unknown as WaPayload)

/** Order placed, confirmation template delivered (sent + delivered receipt). Leaves the clock ~2 minutes after the order. */
async function orderAndDeliveredTemplate(over: Record<string, unknown> = {}) {
  await placeOrder(over)
  await minutes(2)
  expect(msgs('cod_confirm')[0]?.status).toBe('sent')
  await waStatus(msgs('cod_confirm')[0]!.provider_message_id as string, 'delivered')
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(T0)
  resetProviderBuckets()
  clearSettingsCache()
  waSeq = 0
  omsCallsSeen = 0
  db = new MemoryDb()
  env = testEnv()
  fake = installFakeProviders()
})
afterEach(() => {
  fake.restore()
  vi.useRealTimers()
})

// =====================================================================================================================
describe('1. Shopify COD order -> OMS pending order -> WhatsApp template within 2 minutes', () => {
  it('creates the order + COD flow from the Shopify webhook and sends the template with order no., items, total, address and 3 buttons', async () => {
    await placeOrder()
    expect(db.rows('orders')).toHaveLength(1)
    expect(db.rows('orders')[0]!.payment_method).toBe('cod')
    expect(cod().state).toBe('pending_send')
    await minutes(2)
    expect(waCalls()).toHaveLength(1)
    const t = (waCalls()[0]!.body as { to: string; template: { name: string; components: Array<{ type: string; parameters: Array<{ text?: string; payload?: string }> }> } })
    expect(t.template.name).toBe('cod_order_confirmation')
    const body = t.template.components.find((c) => c.type === 'body')!.parameters.map((p) => p.text)
    expect(body).toEqual(['Ayesha', '#5001', '2 x Kurta', 'Rs 3,500', 'House 5, Street 2, Lahore'])
    const buttons = t.template.components.filter((c) => c.type === 'button').map((c) => c.parameters[0]!.payload)
    expect(buttons).toEqual([`cod:${orderId()}:confirm`, `cod:${orderId()}:cancel`, `cod:${orderId()}:change_address`])
    expect(cod().state).toBe('awaiting_reply')
  })

  it('a redelivered orders/create webhook (or orders/updated) never sends a second template', async () => {
    await placeOrder()
    await placeOrder()
    await handleShopifyTopic(env, db, 'orders/updated', shopifyOrder())
    await minutes(3)
    expect(db.rows('cod_confirmations')).toHaveLength(1)
    expect(waCalls()).toHaveLength(1)
  })

  /** Order created at second `o` of a minute, webhook handled `lag` s later; pg_cron drains at every hh:mm:00. Returns seconds from order creation to the WhatsApp call. */
  async function secondsToFirstSend(o: number, lag: number): Promise<number | null> {
    vi.setSystemTime(new Date(T0.getTime() + (o + lag) * 1000))
    await placeOrder({ created_at: new Date(T0.getTime() + o * 1000).toISOString() })
    for (let s = o + lag; s <= o + 400; s++) {
      vi.setSystemTime(new Date(T0.getTime() + s * 1000))
      if (s % 60 === 0) await drain()
      if (waCalls().length) return s - o
    }
    return null
  }

  it('order created exactly on a minute boundary: first send at 120 s (zero slack against the 2-minute promise)', async () => {
    expect(await secondsToFirstSend(0, 3)).toBeLessThanOrEqual(120)
  })

  it.fails('DIVERGENCE: first send must be within 2 minutes of the order for EVERY arrival second (order at hh:mm:58, webhook 3 s later)', async () => {
    // delay 60 s + queue visible at hh:mm+1:01 -> the every-minute drain only picks it up at hh:mm+3:00 = 122 s after the order
    expect(await secondsToFirstSend(58, 3)).toBeLessThanOrEqual(120)
  })
})

// =====================================================================================================================
describe('2. Customer answers: Confirm / Cancel / Change address -> OMS tag + time-stamped note + message back', () => {
  it('Confirm: tag "Customer confirmed" + note in the OMS, thank-you to the customer (24h window opened by the tap)', async () => {
    await orderAndDeliveredTemplate()
    advance(10 * MIN)
    const tapAt = Date.now()
    await tap('confirm')
    expect(cod().state).toBe('confirmed')
    await drain()
    expect(omsTags()).toContain('Customer confirmed')
    const note = omsNotes().find((n) => /confirmed the order/.test(n.note))!
    expect(note).toBeTruthy()
    expect(note.author).toBe('Mendeez Engage')
    expect(Date.parse(note.at)).toBe(tapAt) // time-stamped with the event time
    expect(msgs('cod_thanks')[0]!.status).toBe('sent')
    expect((waCalls().at(-1)!.body as { type: string }).type).toBe('text')
  })

  it('the OMS note carries the event time, not the delivery time, when the OMS was down for a while', async () => {
    await orderAndDeliveredTemplate()
    const tapAt = Date.now()
    await tap('confirm')
    await drainQueues({ db, env, queue: db.queue, log: () => undefined }, { queues: ['send'] }) // thank-you goes out first
    fake.failWith(503, 'oms down', 2) // tag + note rejected on the first attempt
    await drainQueues({ db, env, queue: db.queue, log: () => undefined }, { queues: ['webhook_retry'] })
    expect(db.rows('oms_outbox').filter((o) => o.status === 'pending').length).toBe(2)
    await minutes(10)
    const delivered = db.rows('oms_outbox').filter((o) => o.status === 'done')
    expect(delivered.length).toBeGreaterThanOrEqual(2)
    expect(omsNotes().at(-1)!.at).toBe(new Date(tapAt).toISOString())
  })

  it('Cancel: tag "Customer cancelled", acknowledgement with an optional reason question, typed reason lands as a note', async () => {
    await orderAndDeliveredTemplate()
    await tap('cancel')
    await drain()
    expect(cod().state).toBe('cancelled')
    expect(omsTags()).toContain('Customer cancelled')
    expect((msgs('cod_cancel_ack')[0]!.payload as { text: string }).text).toMatch(/tell us why/)
    await typed('Found it cheaper elsewhere')
    await drain()
    expect(cod().cancel_reason).toBe('Found it cheaper elsewhere')
    expect(omsNotes().some((n) => /Found it cheaper elsewhere/.test(n.note))).toBe(true)
  })

  it('Change address: asks for the address; the typed address becomes tag "Address change requested" + a note with the address + confirmation', async () => {
    await orderAndDeliveredTemplate()
    await tap('change_address')
    await drain()
    expect(cod().state).toBe('awaiting_address')
    expect(msgs('cod_ask_address')).toHaveLength(1)
    expect(omsTags()).not.toContain('Address change requested') // not yet: no address typed
    await typed('Flat 9, Gulberg III, Lahore')
    await drain()
    expect(cod().state).toBe('address_change_requested')
    expect(omsTags()).toContain('Address change requested')
    expect(omsNotes().some((n) => n.note.includes('Flat 9, Gulberg III, Lahore'))).toBe(true)
    expect((msgs('cod_address_ack')[0]!.payload as { text: string }).text).toContain('Flat 9, Gulberg III, Lahore')
  })

  it('tapping Confirm twice is idempotent (one tag, one thank-you)', async () => {
    await orderAndDeliveredTemplate()
    await tap('confirm')
    await tap('confirm')
    await drain()
    expect(omsTags().filter((t) => t === 'Customer confirmed')).toHaveLength(1)
    expect(msgs('cod_thanks')).toHaveLength(1)
  })

  it('the team approving in the OMS locks the flow: later taps change nothing, timers stop', async () => {
    await orderAndDeliveredTemplate()
    await handleOmsStage(env, db, { event_id: 'e1', order_ref: '#5001', stage: 'approved' })
    expect(cod().locked).toBe(true)
    await tap('cancel')
    expect(outboxTags()).not.toContain('Customer cancelled')
    advance(30 * HOUR)
    await runCodTimers(env, db)
    expect(outboxTags()).not.toContain('Unconfirmed')
    expect(msgs('cod_reminder')).toHaveLength(0)
  })
})

// =====================================================================================================================
describe('3. No answer: 4h reminder, SMS fallback link, 24h Unconfirmed', () => {
  it('one WhatsApp reminder after 4 hours (template delivered), never twice', async () => {
    await orderAndDeliveredTemplate()
    await minutes(3 * 60 + 55) // 3h57 after the order
    expect(msgs('cod_reminder')).toHaveLength(0)
    await minutes(10)
    expect(msgs('cod_reminder')).toHaveLength(1)
    expect(msgs('cod_reminder')[0]!.channel).toBe('whatsapp')
    expect(msgs('cod_reminder')[0]!.status).toBe('sent')
    expect(cod().state).toBe('reminded')
    expect(smsCalls()).toHaveLength(0)
    await minutes(60)
    expect(msgs('cod_reminder')).toHaveLength(1)
  })

  it('the reminder is a template, so it is allowed even though the customer never wrote in (outside the 24h service window)', async () => {
    await orderAndDeliveredTemplate()
    expect(customer().whatsapp_last_inbound_at ?? null).toBeNull()
    await minutes(4 * 60 + 5)
    expect((waCalls().at(-1)!.body as { type: string; template: { name: string } }).template.name).toBe('cod_order_reminder')
  })

  it('WhatsApp NOT delivered after 4 hours: SMS with a signed confirmation link instead of the reminder; the link confirms the order', async () => {
    await placeOrder()
    await minutes(2) // sent, but Meta never reports "delivered"
    await minutes(4 * 60)
    expect(msgs('cod_reminder')).toHaveLength(0)
    expect(msgs('cod_sms_link')).toHaveLength(1)
    const sms = smsCalls().at(-1)!.body as { text: string }
    const link = /https:\/\/engage\.test\/api\/c\/(\S+)/.exec(sms.text)
    expect(link).toBeTruthy()
    const tok = await verifyToken<{ o: string }>(env.LINK_SIGNING_SECRET, link![1]!)
    expect(tok?.o).toBe(orderId())
    await applyCodAnswer(env, db, tok!.o, 'confirm', '')
    expect(cod().state).toBe('confirmed')
    expect(outboxTags()).toContain('Customer confirmed')
  })

  it('WhatsApp undeliverable straight away (not on WhatsApp, 131026): SMS link is sent and the profile is flagged', async () => {
    await placeOrder()
    advance(65_000)
    fake.failWith(400, { error: { code: 131026, message: 'Message undeliverable' } })
    await drain()
    expect(msgs('cod_confirm')[0]!.status).toBe('failed')
    expect(customer().whatsapp_valid).toBe(false)
    await drain()
    expect(msgs('cod_sms_link')[0]!.status).toBe('sent')
    expect(omsNotes().length + outboxNotes().length).toBeGreaterThan(0)
  })

  it('asynchronous "failed" status from Meta after the API accepted the message also falls back to SMS', async () => {
    await placeOrder()
    await minutes(2)
    await waStatus(msgs('cod_confirm')[0]!.provider_message_id as string, 'failed', [{ code: 131026, title: 'undeliverable' }])
    await drain()
    expect(msgs('cod_sms_link')).toHaveLength(1)
    expect(msgs('cod_sms_link')[0]!.status).toBe('sent')
  })

  it('no answer after 24 hours: tag "Unconfirmed" (no message to the customer)', async () => {
    await orderAndDeliveredTemplate()
    await minutes(23 * 60 + 50)
    expect(cod().state).toBe('reminded')
    expect(outboxTags()).not.toContain('Unconfirmed')
    await minutes(15)
    expect(cod().state).toBe('unconfirmed')
    await drain()
    expect(omsTags()).toContain('Unconfirmed')
    expect(db.rows('messages').filter((m) => (m.purpose_tag as string)?.startsWith('cod_')).map((m) => m.purpose_tag).sort()).toEqual(['cod_confirm', 'cod_reminder']) // nothing sent at 24h
  })

  it('a late answer after Unconfirmed is still accepted (state machine moves on)', async () => {
    await orderAndDeliveredTemplate()
    await minutes(24 * 60 + 5)
    expect(cod().state).toBe('unconfirmed')
    await tap('confirm')
    expect(cod().state).toBe('confirmed')
  })
})

// =====================================================================================================================
describe('4. Prepaid skip, High COD risk flag, optional prepaid discount offer', () => {
  it('prepaid orders skip confirmation and get the order-confirmed message only', async () => {
    await placeOrder({ payment_gateway_names: ['Shopify Payments'], financial_status: 'paid' })
    await minutes(2)
    expect(cod().state).toBe('skipped_prepaid')
    expect(msgs('cod_confirm')).toHaveLength(0)
    expect(msgs('order_confirmed')).toHaveLength(1)
    expect(msgs('order_confirmed')[0]!.status).toBe('sent')
    expect(waCalls()).toHaveLength(1)
    await minutes(5 * 60)
    expect(msgs('cod_reminder')).toHaveLength(0)
    expect(outboxTags()).toEqual([])
  })

  async function highRiskCustomerOrder(over: Record<string, unknown> = {}) {
    // the customer exists with 2 refused COD orders (maintained by recompute_customer_stats in SQL)
    await handleShopifyTopic(env, db, 'customers/create', { id: 77, first_name: 'Ayesha', last_name: 'Khan', phone: PHONE_E164 })
    customer().cod_refused = 2
    customer().cod_returned = 0 // NOT NULL default 0 in SQL
    await placeOrder(over)
  }

  it('High COD risk customers are flagged on the order in the OMS (tag + note) and in our DB', async () => {
    await highRiskCustomerOrder()
    expect(db.rows('orders')[0]!.cod_risk_flag).toBe(true)
    await drain()
    expect(omsTags()).toContain('High COD Risk')
    expect(omsNotes().some((n) => /High COD risk/.test(n.note))).toBe(true)
    expect(cod().high_risk).toBe(true)
    expect(msgs('cod_prepaid_offer')).toHaveLength(0) // offer is optional and off by default
  })

  it('optional prepaid discount offer: sent only when enabled, with a unique code', async () => {
    db.rows('settings').push({ key: 'cod', value: { offer_prepaid_discount_to_high_risk: true, prepaid_discount_percent: 5 } })
    await highRiskCustomerOrder()
    await minutes(2)
    expect(msgs('cod_prepaid_offer')).toHaveLength(1)
    expect(msgs('cod_prepaid_offer')[0]!.status).toBe('sent')
    expect(db.rows('discount_codes').length).toBe(1)
  })

  it('a normal customer (0 refused) is not flagged', async () => {
    await placeOrder()
    expect(db.rows('orders')[0]!.cod_risk_flag ?? false).toBe(false)
    expect(outboxTags()).not.toContain('High COD Risk')
  })

  it.fails('DIVERGENCE: the prepaid offer is a marketing message and must respect WhatsApp opt-out (STOP): it is sent as transactional/utility and bypasses consent', async () => {
    db.rows('settings').push({ key: 'cod', value: { offer_prepaid_discount_to_high_risk: true } })
    await handleShopifyTopic(env, db, 'customers/create', { id: 77, first_name: 'Ayesha', last_name: 'Khan', phone: PHONE_E164 })
    customer().cod_refused = 3
    customer().cod_returned = 0
    await typed('STOP') // customer opted out of marketing on WhatsApp
    expect(db.rows('consents').find((c) => c.channel === 'whatsapp')!.status).toBe('opted_out')
    await placeOrder()
    await minutes(2)
    expect(msgs('cod_prepaid_offer')[0]?.status ?? 'none').not.toBe('sent') // marketing offer must be gated by consent
  })

  it.fails('DIVERGENCE: a high-risk PREPAID order must not be marked as COD-risk (no OMS tag is written, but the DB flag is set)', async () => {
    await handleShopifyTopic(env, db, 'customers/create', { id: 77, first_name: 'Ayesha', last_name: 'Khan', phone: PHONE_E164 })
    customer().cod_refused = 2
    customer().cod_returned = 0
    await placeOrder({ payment_gateway_names: ['Shopify Payments'], financial_status: 'paid' })
    expect(db.rows('orders')[0]!.cod_risk_flag ?? false).toBe(false)
  })
})

// =====================================================================================================================
describe('5. STOP opt-out and the 24-hour service window', () => {
  it('STOP: opt-out recorded immediately (logged with source), acknowledged, never treated as a COD answer or address', async () => {
    await orderAndDeliveredTemplate()
    await tap('change_address')
    expect(cod().state).toBe('awaiting_address')
    await typed('STOP')
    expect(db.rows('consents').find((c) => c.channel === 'whatsapp')!.status).toBe('opted_out')
    expect(db.rows('consent_log').some((l) => l.status === 'opted_out' && String(l.source).includes('STOP'))).toBe(true)
    expect(cod().state).toBe('awaiting_address') // STOP was not taken as the new address
    expect(cod().new_address).toBeNull()
    expect(msgs(null as unknown as string).length + db.rows('messages').filter((m) => String(m.idempotency_key).startsWith('wa-stop-ack')).length).toBeGreaterThan(0)
  })

  it('after STOP, marketing WhatsApp is blocked but COD order messages (transactional) still go out', async () => {
    await orderAndDeliveredTemplate()
    await typed('stop')
    // a marketing send is suppressed by the gate
    const { enqueueMessage } = await import('../core/send')
    await enqueueMessage(env, db, { idempotencyKey: 'mk1', customerId: customer().id as string, channel: 'whatsapp', purpose: 'marketing', payload: { kind: 'template', template: { name: 'promo', language: 'en' } } })
    await drain()
    expect(db.rows('messages').find((m) => m.idempotency_key === 'mk1')!.status).toBe('suppressed')
    // the 4h reminder is an order update: still delivered
    await minutes(4 * 60 + 5)
    expect(msgs('cod_reminder')[0]!.status).toBe('sent')
  })

  it('free-form replies (thank-you) are sent as text only inside the 24h window the customer\'s tap opened', async () => {
    await orderAndDeliveredTemplate()
    await tap('confirm')
    await drain()
    const last = waCalls().at(-1)!.body as { type: string }
    expect(last.type).toBe('text')
    expect(msgs('cod_thanks')[0]!.status).toBe('sent')
  })

  it('outside the window (answer given via the SMS link 30h later) the thank-you is NOT sent as free-form WhatsApp; the SMS fallback text is used', async () => {
    await placeOrder()
    await minutes(2) // never delivered -> SMS link at 4h
    await minutes(4 * 60)
    expect(msgs('cod_sms_link')).toHaveLength(1)
    await minutes(26 * 60)
    const waBefore = waCalls().length
    await applyCodAnswer(env, db, orderId(), 'confirm', '')
    await drain()
    await drain()
    expect(cod().state).toBe('confirmed')
    expect(msgs('cod_thanks')[0]!.status).toBe('failed') // template required outside 24h window
    expect(waCalls().length).toBe(waBefore) // no WhatsApp call was even attempted
    expect(db.rows('messages').find((m) => m.fallback_of === msgs('cod_thanks')[0]!.id)!.status).toBe('sent') // customer still gets the thank-you by SMS
  })

  it('a window of exactly 24h: a tap 23h59 ago allows text, 24h01 ago does not', async () => {
    const { serviceWindowOpen } = await import('../core/gate')
    const now = new Date()
    expect(serviceWindowOpen(new Date(now.getTime() - (24 * HOUR - MIN)), now)).toBe(true)
    expect(serviceWindowOpen(new Date(now.getTime() + 0 - (24 * HOUR + MIN)), now)).toBe(false)
  })
})

// =====================================================================================================================
// Divergences from the requirements (each asserts the requirement and currently fails)
describe('6. Reliability divergences found by the simulation', () => {
  it('FIXED: a Shopify orders/create webhook that fails after the order row is saved and is redelivered must still start the COD confirmation', async () => {
    const realRpc = db.rpc.bind(db)
    let failed = false
    db.rpc = (async (fn: string, args?: Record<string, unknown>) => {
      if (fn === 'recompute_customer_stats' && !failed) { failed = true; throw new Error('transient db error') }
      return realRpc(fn, args)
    }) as typeof db.rpc
    await expect(placeOrder()).rejects.toThrow('transient db error') // route answers 500, Shopify retries
    await placeOrder() // redelivery: order exists -> created=false
    await minutes(2)
    expect(db.rows('cod_confirmations')).toHaveLength(1)
    expect(waCalls()).toHaveLength(1)
  })

  it('FIXED: a customer reply whose side effects (OMS tag/thank-you) fail once and is redelivered by Meta must still write the OMS tag', async () => {
    await orderAndDeliveredTemplate()
    const realInsert = db.insert.bind(db)
    let failed = false
    db.insert = (async (t: string, rows: never, opts?: never) => {
      if (t === 'oms_outbox' && !failed) { failed = true; throw new Error('transient db error') }
      return realInsert(t, rows, opts)
    }) as typeof db.insert
    const payload = inbound({ type: 'button', button: { payload: `cod:${orderId()}:confirm`, text: 'Confirm' } })
    await expect(handleWhatsAppPayload(env, db, payload)).rejects.toThrow() // 500 -> Meta redelivers the same message id
    await handleWhatsAppPayload(env, db, payload)
    await drain()
    expect(omsTags()).toContain('Customer confirmed')
  })

  it('FIXED: first send blocked by the gate (number known not to be on WhatsApp) must still lead to the SMS confirmation link', async () => {
    await handleShopifyTopic(env, db, 'customers/create', { id: 77, first_name: 'Ayesha', last_name: 'Khan', phone: PHONE_E164 })
    customer().whatsapp_valid = false // marked by an earlier failed send
    await placeOrder()
    await minutes(2)
    await minutes(4 * 60 + 5)
    expect(msgs('cod_sms_link')).toHaveLength(1)
  })

  it.fails('DIVERGENCE: an order cancelled in Shopify must stop the COD automation (no reminder, no Unconfirmed tag)', async () => {
    await orderAndDeliveredTemplate()
    await handleShopifyTopic(env, db, 'orders/cancelled', shopifyOrder({ cancelled_at: new Date().toISOString() }))
    await minutes(4 * 60 + 5)
    expect(msgs('cod_reminder')).toHaveLength(0)
    await minutes(21 * 60)
    expect(outboxTags()).not.toContain('Unconfirmed')
  })

  it.fails('DIVERGENCE: more than 500 open COD orders: the timer sweep must still send every due reminder', async () => {
    for (let i = 0; i < 520; i++) {
      db.rows('customers').push({ id: `cx${i}`, name: 'X', phone_e164: `+92300${String(1000000 + i)}`, total_orders: 1, whatsapp_valid: null, whatsapp_last_inbound_at: null })
      db.rows('orders').push({ id: `ox${i}`, order_number: `#${9000 + i}`, customer_id: `cx${i}`, payment_method: 'cod', source: 'online', total: 100, shipping_address: {}, city: 'Lahore', placed_at: new Date().toISOString() })
      const due = i >= 500 // the last 20 rows are 5h old, the first 500 are 1h old and have nothing to do yet
      db.rows('cod_confirmations').push({ id: `cc${i}`, order_id: `ox${i}`, customer_id: `cx${i}`, state: 'awaiting_reply', high_risk: false, wa_delivered: true, locked: false, version: 0, placed_at: new Date(Date.now() - (due ? 5 : 1) * HOUR).toISOString(), first_sent_at: new Date(Date.now() - (due ? 5 : 1) * HOUR).toISOString(), reminder_sent_at: null, sms_fallback_sent_at: null, new_address: null, cancel_reason: null })
    }
    await runCodTimers(env, db)
    expect(db.rows('cod_confirmations').filter((r) => r.state === 'reminded')).toHaveLength(20)
  })

  it.fails('DIVERGENCE: the OMS tags must not contradict each other when the customer changes their mind or answers after "Unconfirmed"', async () => {
    await orderAndDeliveredTemplate()
    await minutes(24 * 60 + 5)
    expect(cod().state).toBe('unconfirmed')
    await tap('confirm')
    await drain()
    // Pending Orders are filtered by tag: an order tagged both "Unconfirmed" and "Customer confirmed" is ambiguous.
    const removed = fake.calls.filter((c) => c.url.includes('oms.test') && (c.method === 'DELETE' || /untag|remove/i.test(c.url)))
    expect(removed.length).toBeGreaterThan(0)
  })

  it('FIXED: the 4h OMS note must not claim a WhatsApp reminder was sent when the number is known undeliverable (message was suppressed)', async () => {
    await placeOrder()
    advance(65_000)
    fake.failWith(400, { error: { code: 131026, message: 'Message undeliverable' } })
    await drain() // WA fails permanently -> SMS link sent immediately, whatsapp_valid=false
    await drain()
    await minutes(4 * 60 + 5)
    const claimsReminder = outboxNotes().some((n) => /sent one WhatsApp reminder/.test(n))
    const reminderDelivered = msgs('cod_reminder').some((m) => m.status === 'sent')
    expect(claimsReminder && !reminderDelivered).toBe(false)
  })
})

describe('7. Operational noise', () => {
  it.fails('DIVERGENCE: an expected 24h-window policy block (thank-you falls back to SMS) must not raise a "whatsapp sends are failing" provider alert (emailed to admins)', async () => {
    await placeOrder()
    await minutes(2 + 4 * 60 + 26 * 60)
    await applyCodAnswer(env, db, orderId(), 'confirm', '')
    await drain()
    expect(db.rows('notifications').filter((n) => n.type === 'provider_failure')).toHaveLength(0)
  })

  it.fails('DIVERGENCE: the minute timer must not rewrite an untouched COD row every minute (version bump per tick)', async () => {
    await orderAndDeliveredTemplate()
    const v = cod().version
    await minutes(10)
    expect(cod().version).toBe(v)
  })
})

void omsCallsSeen
void applyEvent
