// Shared inbox: customer-centric omnichannel threads, inbound SMS / email, replies through the send queue. No provider is ever called:
// replies only reach enqueueMessage (the queue is not drained), and the fetch stub asserts that nothing goes out.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Db, SelectOpts } from '../db/rest'
import { MemoryDb } from '../testing/memdb'
import { testEnv } from '../testing/env'
import { installFakeProviders, type FakeProvider } from '../testing/fake-provider'
import { INBOX_CHANNELS, CHANNELS } from './inbox-channels'
import { recordInboundMessage, parseAddress, stripQuotedReply, textFromMime, type ConversationRow } from './inbox-inbound'
import {
  InboxError, channelStates, conversationsOfKey, getCustomerThread, handoverConversations, listCustomers, markRead, patchConversations, replyBody, sendReply, type ReplyBody,
} from './inbox'

const env = testEnv()
const NOW = new Date('2026-12-21T10:00:00Z')
const iso = (hoursAgo: number) => new Date(NOW.getTime() - hoursAgo * 3_600_000).toISOString()
const G1 = '11111111-1111-4111-8111-111111111111'
const G2 = '22222222-2222-4222-8222-222222222222'
const G3 = '33333333-3333-4333-8333-333333333333'
const AGENT = '8f14e45f-ceea-467f-a0e6-1f2a3b4c5d6f'

/** MemoryDb ignores `like`; the real PostgREST client turns it into ilike. */
class SearchDb extends MemoryDb {
  override async select<T>(table: string, opts: SelectOpts = {}): Promise<T[]> {
    const likes = Object.entries(opts.where ?? {}).filter(([, c]) => c && typeof c === 'object' && 'like' in c)
    const rest = Object.fromEntries(Object.entries(opts.where ?? {}).filter(([k]) => !likes.some(([l]) => l === k)))
    const rows = await super.select<Record<string, unknown>>(table, { ...opts, where: rest, limit: undefined })
    return rows.filter((r) => likes.every(([k, c]) => String(r[k] ?? '').toLowerCase().includes(String((c as { like: string }).like).replace(/%/g, '').toLowerCase()))).slice(0, opts.limit ?? 1000) as T[]
  }
}

let db: SearchDb
let fake: FakeProvider
beforeEach(() => { db = new SearchDb(); fake = installFakeProviders() })
afterEach(() => { expect(fake.calls).toHaveLength(0); fake.restore() }) // nothing in this file may reach a provider

async function customer(over: Record<string, unknown> = {}): Promise<string> {
  const [c] = await db.insert<{ id: string }>('customers', { name: 'Ayesha Khan', phone_e164: '+923001234567', email: 'ayesha@example.com', language: 'English', total_orders: 2, total_spent: 5000, whatsapp_valid: true, whatsapp_last_inbound_at: null, merged_into: null, ...over })
  const phone = (over.phone_e164 as string | undefined) ?? '+923001234567'
  const email = 'email' in over ? (over.email as string | null) : 'ayesha@example.com'
  if (phone) await db.insert('customer_identities', { customer_id: c!.id, type: 'phone', value: phone })
  if (email) await db.insert('customer_identities', { customer_id: c!.id, type: 'email', value: email })
  return c!.id
}
async function conv(customerId: string | null, channel: string, over: Record<string, unknown> = {}) {
  const [c] = await db.insert<ConversationRow>('conversations', { customer_id: customerId, channel, status: 'open', tags: [], assigned_to: null, unread: 0, external_id: null, last_message_at: iso(1), last_inbound_at: iso(1), ...over })
  return c!
}
const msg = (conversationId: string, direction: 'in' | 'out', body: string, hoursAgo: number, over: Record<string, unknown> = {}) =>
  db.insert('conversation_messages', { conversation_id: conversationId, direction, sender: direction === 'in' ? 'customer' : 'agent', body, created_at: iso(hoursAgo), ...over })
const body = (b: Partial<ReplyBody>): ReplyBody => replyBody.parse(b)

describe('channel registry', () => {
  it('drives the channel list (whatsapp has a window and templates, email a subject, sms a counter)', () => {
    expect(INBOX_CHANNELS).toEqual(['whatsapp', 'sms', 'email', 'instagram', 'messenger', 'livechat'])
    expect(CHANNELS.whatsapp.windowHours).toBe(24)
    expect(CHANNELS.whatsapp.composer.templates).toBe(true)
    expect(CHANNELS.email.composer.subject).toBe(true)
    expect(CHANNELS.sms.composer.counter).toBe('sms')
    expect(CHANNELS.email.threadKey(' Ayesha@Example.com ')).toBe('ayesha@example.com')
  })
})

describe('inbound SMS / email -> one customer, one conversation per channel', () => {
  it('a known phone joins the existing profile; the conversation is keyed by external_id and unread counts up', async () => {
    const id = await customer()
    const a = await recordInboundMessage(db, { channel: 'sms', phone: '0300 1234567', text: 'Where is my order?', externalId: 'sms:1', at: NOW, source: 'sms' })
    const b = await recordInboundMessage(db, { channel: 'sms', phone: '+923001234567', text: 'Hello?', externalId: 'sms:2', at: new Date(NOW.getTime() + 60_000), source: 'sms' })
    expect(a).toMatchObject({ customerId: id, createdCustomer: false, duplicate: false })
    expect(b!.conversationId).toBe(a!.conversationId)
    const [c] = db.rows('conversations')
    expect(c).toMatchObject({ customer_id: id, channel: 'sms', external_id: '+923001234567', unread: 2, status: 'open' })
    expect(db.rows('conversation_messages')).toHaveLength(2)
  })

  it('a redelivered message is ignored (no second row, unread unchanged)', async () => {
    await customer()
    await recordInboundMessage(db, { channel: 'sms', phone: '+923001234567', text: 'hi', externalId: 'sms:9', at: NOW, source: 'sms' })
    const again = await recordInboundMessage(db, { channel: 'sms', phone: '+923001234567', text: 'hi', externalId: 'sms:9', at: NOW, source: 'sms' })
    expect(again!.duplicate).toBe(true)
    expect(db.rows('conversation_messages')).toHaveLength(1)
    expect(db.rows('conversations')[0]!.unread).toBe(1)
  })

  it('an unknown sender gets a minimal profile (no consent rows) and the creation is logged', async () => {
    const r = await recordInboundMessage(db, { channel: 'email', email: 'New.Person@Example.com', name: 'New Person', text: 'Do you ship to Quetta?', subject: 'Shipping', externalId: 'email:a', at: NOW, source: 'email' })
    expect(r!.createdCustomer).toBe(true)
    expect(db.rows('customers')[0]).toMatchObject({ email: 'new.person@example.com', name: 'New Person' })
    expect(db.rows('consents')).toHaveLength(0)
    expect(db.rows('activity_log')[0]).toMatchObject({ action: 'create', entity_type: 'customer', entity_id: r!.customerId })
    expect(db.rows('conversations')[0]).toMatchObject({ channel: 'email', external_id: 'new.person@example.com' })
    expect(db.rows('conversation_messages')[0]!.media).toEqual({ type: 'email', subject: 'Shipping' })
  })

  it('allowCreate=false (a STOP from a stranger) creates nothing', async () => {
    expect(await recordInboundMessage(db, { channel: 'sms', phone: '+923009999999', text: 'STOP', externalId: null, at: NOW, source: 'sms', allowCreate: false, countUnread: false })).toBeNull()
    expect(db.rows('customers')).toHaveLength(0)
  })

  it('the same person on whatsapp, sms and email is ONE customer with three conversations', async () => {
    const id = await customer()
    await conv(id, 'whatsapp', { external_id: '+923001234567' })
    await recordInboundMessage(db, { channel: 'sms', phone: '+923001234567', text: 'sms hi', externalId: 'sms:x', at: NOW, source: 'sms' })
    await recordInboundMessage(db, { channel: 'email', email: 'ayesha@example.com', text: 'mail hi', subject: 'Q', externalId: 'email:x', at: NOW, source: 'email' })
    expect(db.rows('customers')).toHaveLength(1)
    expect(db.rows('conversations').map((c) => c.channel).sort()).toEqual(['email', 'sms', 'whatsapp'])
  })
})

describe('customer thread (merged timeline)', () => {
  it('merges whatsapp + sms + email messages with campaign / journey / COD sends, labelled with channel, direction, source and status', async () => {
    const id = await customer({ whatsapp_last_inbound_at: iso(2) })
    const wa = await conv(id, 'whatsapp', { external_id: '+923001234567', unread: 1, last_inbound_at: iso(2), last_message_at: iso(2) })
    const sms = await conv(id, 'sms', { external_id: '+923001234567', unread: 2, last_inbound_at: iso(5), last_message_at: iso(5) })
    const em = await conv(id, 'email', { external_id: 'ayesha@example.com', last_inbound_at: iso(30), last_message_at: iso(30) })
    await msg(wa.id, 'in', 'Is it in stock?', 2)
    await msg(sms.id, 'in', 'Please call me', 5)
    await msg(em.id, 'in', 'Invoice please', 30, { media: { type: 'email', subject: 'Invoice' } })
    const [camp] = await db.insert<{ id: string }>('campaigns', { name: 'Winter Sale' })
    const [jr] = await db.insert<{ id: string }>('journeys', { name: 'Abandoned cart' })
    await db.insert('messages', { idempotency_key: 'k1', customer_id: id, channel: 'whatsapp', purpose: 'marketing', status: 'read', campaign_id: camp!.id, payload: { kind: 'template', template: { name: 'sale', bodyParams: ['Ayesha'] } }, sent_at: iso(48), created_at: iso(48), is_test: false })
    await db.insert('messages', { idempotency_key: 'k2', customer_id: id, channel: 'email', purpose: 'marketing', status: 'delivered', journey_id: jr!.id, payload: { subject: 'You left something', html: '<p>Cart</p>' }, sent_at: iso(40), created_at: iso(40), is_test: false })
    await db.insert('messages', { idempotency_key: 'k3', customer_id: id, channel: 'whatsapp', purpose: 'transactional', status: 'sent', purpose_tag: 'cod_confirm', payload: { kind: 'template', template: { name: 'cod_confirm' } }, sent_at: iso(60), created_at: iso(60), is_test: false })
    await db.insert('messages', { idempotency_key: 'k4', customer_id: id, channel: 'sms', purpose: 'transactional', status: 'failed', status_reason: 'x', purpose_tag: 'shipped', payload: { text: 'Shipped' }, sent_at: iso(10), created_at: iso(10), is_test: false })
    await db.insert('messages', { idempotency_key: 'k5', customer_id: id, channel: 'sms', purpose: 'marketing', status: 'delivered', payload: { text: 'test' }, created_at: iso(9), is_test: true }) // test sends are excluded

    const t = await getCustomerThread(db, id, null, NOW)
    expect(t.timeline.map((i) => i.at)).toEqual([...t.timeline.map((i) => i.at)].sort()) // chronological
    expect(t.timeline).toHaveLength(7)
    const by = (p: (i: (typeof t.timeline)[number]) => boolean) => t.timeline.find(p)!
    expect(by((i) => i.text === 'Is it in stock?')).toMatchObject({ channel: 'whatsapp', direction: 'in', source: { type: 'customer' }, status: null })
    expect(by((i) => i.text === 'Invoice please')).toMatchObject({ channel: 'email', subject: 'Invoice' })
    expect(by((i) => i.source.label === 'Winter Sale')).toMatchObject({ channel: 'whatsapp', direction: 'out', status: 'read', kind: 'template', text: 'Template "sale"' })
    expect(by((i) => i.source.label === 'Abandoned cart')).toMatchObject({ channel: 'email', subject: 'You left something', status: 'delivered' })
    expect(by((i) => i.source.type === 'cod')).toMatchObject({ source: { label: 'COD confirmation' }, status: 'sent' })
    expect(by((i) => i.text === 'Shipped')).toMatchObject({ source: { type: 'automated', label: 'shipped' }, status: 'failed', statusReason: 'x' })
    // one customer, three conversations, per-channel conversation ids to reply to
    expect(t.conversations.map((c) => c.channel).sort()).toEqual(['email', 'sms', 'whatsapp'])
    expect(t.unread).toBe(3)
    // default reply channel = channel of the latest inbound message (whatsapp, 2 h ago)
    expect(t.defaultChannel).toBe('whatsapp')
    expect(t.channels.find((c) => c.channel === 'whatsapp')).toMatchObject({ canReply: true, mode: 'text', windowOpen: true })
    expect(t.consents).toEqual({ whatsapp: 'unknown', sms: 'unknown', email: 'unknown' })
  })

  it('an agent reply shows once, with the delivery status of the message it created', async () => {
    const id = await customer({ whatsapp_last_inbound_at: iso(1) })
    const wa = await conv(id, 'whatsapp', { external_id: '+923001234567' })
    await msg(wa.id, 'in', 'hi', 1)
    await sendReply(env, db, { customerId: id, conversationId: wa.id, userId: AGENT, body: body({ text: 'Hello Ayesha' }), now: NOW })
    const t = await getCustomerThread(db, id, AGENT, NOW)
    const out = t.timeline.filter((i) => i.direction === 'out')
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ text: 'Hello Ayesha', status: 'queued', source: { type: 'agent' } })
  })

  it('WhatsApp window: open inside 24 h, template-only after; SMS and email have no window', async () => {
    const id = await customer({ whatsapp_last_inbound_at: iso(25) })
    await conv(id, 'whatsapp', { last_inbound_at: iso(25) })
    await conv(id, 'sms', { last_inbound_at: iso(100) })
    await conv(id, 'email', { last_inbound_at: iso(100) })
    const customerRow = (await db.select<never>('customers', { where: { id } }))[0]
    const convs = await conversationsOfKey(db, id)
    const s = await channelStates(db, customerRow, convs, NOW)
    expect(s.find((c) => c.channel === 'whatsapp')).toMatchObject({ windowOpen: false, mode: 'template', canReply: true })
    expect(s.find((c) => c.channel === 'sms')).toMatchObject({ windowOpen: null, mode: 'text' })
    expect(s.find((c) => c.channel === 'email')).toMatchObject({ windowOpen: null, mode: 'text' })
  })

  it('channels that are not possible are not offered: no contact detail, suppressed, never wrote and not opted in', async () => {
    const id = await customer({ email: null })
    await db.insert('suppression_list', { type: 'phone', value: '+923001234567', reason: 'manual' })
    const customerRow = (await db.select<never>('customers', { where: { id } }))[0]
    const s = await channelStates(db, customerRow, [], NOW)
    expect(s.find((c) => c.channel === 'email')).toMatchObject({ canReply: false, reason: 'no_address' })
    expect(s.find((c) => c.channel === 'sms')).toMatchObject({ canReply: false, reason: 'suppressed' })
    const id2 = await customer({ name: 'Other', phone_e164: '+923111111111', email: 'o@example.com' })
    const row2 = (await db.select<never>('customers', { where: { id: id2 } }))[0]
    expect((await channelStates(db, row2, [], NOW)).find((c) => c.channel === 'sms')).toMatchObject({ canReply: false, reason: 'no_consent' })
    await db.insert('consents', { customer_id: id2, channel: 'sms', status: 'opted_in' })
    expect((await channelStates(db, row2, [], NOW)).find((c) => c.channel === 'sms')).toMatchObject({ canReply: true })
  })

  it('a conversation without a customer profile is shown on its own and cannot be replied to', async () => {
    const c = await conv(null, 'whatsapp', { external_id: '+923330000000' })
    await msg(c.id, 'in', 'hello', 1)
    const t = await getCustomerThread(db, `conversation:${c.id}`, null, NOW)
    expect(t.customerId).toBeNull()
    expect(t.timeline).toHaveLength(1)
    expect(t.channels).toEqual([])
  })

  it('404 for an unknown customer', async () => {
    await expect(getCustomerThread(db, 'nope', null)).rejects.toMatchObject({ status: 404 })
  })
})

describe('reply: validation paths and the send queue', () => {
  it('WhatsApp free text outside the 24-hour window is rejected with requiresTemplate; nothing is queued', async () => {
    const id = await customer({ whatsapp_last_inbound_at: iso(30) })
    const wa = await conv(id, 'whatsapp', { last_inbound_at: iso(30) })
    const err = await sendReply(env, db, { customerId: id, conversationId: wa.id, userId: AGENT, body: body({ text: 'hi' }), now: NOW }).catch((e) => e)
    expect(err).toBeInstanceOf(InboxError)
    expect(err).toMatchObject({ status: 422, code: 'window_closed', details: { requiresTemplate: true } })
    expect(db.rows('messages')).toHaveLength(0)
  })

  it('inside the window it is queued as a TRANSACTIONAL service reply through enqueueMessage (no cap, no quiet hours), and logged in the thread', async () => {
    const id = await customer({ whatsapp_last_inbound_at: iso(2) })
    const wa = await conv(id, 'whatsapp', { last_inbound_at: iso(2), unread: 3 })
    const r = await sendReply(env, db, { customerId: id, conversationId: wa.id, userId: AGENT, body: body({ text: 'Your order ships today', clientMessageId: 'client-msg-1' }), now: NOW })
    expect(r).toMatchObject({ channel: 'whatsapp', status: 'queued' })
    expect(db.rows('messages')[0]).toMatchObject({ channel: 'whatsapp', purpose: 'transactional', purpose_tag: 'service_reply', status: 'queued', customer_id: id, to_address: '+923001234567', apply_frequency_cap: false, apply_quiet_hours: false, payload: { kind: 'text', text: 'Your order ships today' } })
    expect(db.rows('conversation_messages').at(-1)).toMatchObject({ direction: 'out', sender: 'agent', user_id: AGENT, body: 'Your order ships today', message_id: r.messageId })
    expect(db.rows('conversations')[0]).toMatchObject({ unread: 0, assigned_to: AGENT })
  })

  it('the same clientMessageId never sends twice', async () => {
    const id = await customer({ whatsapp_last_inbound_at: iso(1) })
    const wa = await conv(id, 'whatsapp')
    const b = body({ text: 'once', clientMessageId: 'same-client-id' })
    await sendReply(env, db, { customerId: id, conversationId: wa.id, userId: null, body: b, now: NOW })
    await expect(sendReply(env, db, { customerId: id, conversationId: wa.id, userId: null, body: b, now: NOW })).rejects.toMatchObject({ status: 409, code: 'duplicate' })
    expect(db.rows('messages')).toHaveLength(1)
  })

  it('SMS: length limit; email: subject required; empty text rejected', async () => {
    const id = await customer()
    const sms = await conv(id, 'sms', { external_id: '+923001234567' })
    const em = await conv(id, 'email', { external_id: 'ayesha@example.com' })
    await expect(sendReply(env, db, { customerId: id, conversationId: sms.id, userId: null, body: body({ text: 'x'.repeat(1700) }), now: NOW })).rejects.toMatchObject({ code: 'validation_failed' })
    await expect(sendReply(env, db, { customerId: id, conversationId: em.id, userId: null, body: body({ text: 'hello' }), now: NOW })).rejects.toMatchObject({ message: 'a subject is required' })
    await expect(sendReply(env, db, { customerId: id, conversationId: em.id, userId: null, body: body({ text: '   ' }), now: NOW })).rejects.toMatchObject({ message: 'message is empty' })
    const ok = await sendReply(env, db, { customerId: id, conversationId: em.id, userId: null, body: body({ text: 'Hi <b>there</b>', subject: 'Re: Invoice' }), now: NOW })
    expect(ok.channel).toBe('email')
    expect(db.rows('messages').find((m) => m.channel === 'email')).toMatchObject({ purpose: 'transactional', payload: { subject: 'Re: Invoice', text: 'Hi <b>there</b>', html: expect.stringContaining('Hi &lt;b&gt;there&lt;/b&gt;') } })
    const s = await sendReply(env, db, { customerId: id, conversationId: sms.id, userId: null, body: body({ text: 'ok' }), now: NOW })
    expect(db.rows('messages').find((m) => m.id === s.messageId)).toMatchObject({ channel: 'sms', payload: { text: 'ok' } })
  })

  it('a suppressed number, a closed conversation, another customer\'s conversation and a missing channel are refused', async () => {
    const id = await customer({ whatsapp_last_inbound_at: iso(1) })
    const wa = await conv(id, 'whatsapp', { status: 'closed' })
    await expect(sendReply(env, db, { customerId: id, conversationId: wa.id, userId: null, body: body({ text: 'hi' }), now: NOW })).rejects.toMatchObject({ code: 'conversation_closed' })
    const other = await customer({ name: 'B', phone_e164: '+923222222222', email: 'b@example.com' })
    await expect(sendReply(env, db, { customerId: other, conversationId: wa.id, userId: null, body: body({ text: 'hi' }), now: NOW })).rejects.toMatchObject({ status: 404 })
    await expect(sendReply(env, db, { customerId: id, userId: null, body: body({ text: 'hi' }), now: NOW })).rejects.toMatchObject({ code: 'validation_failed' })
    await db.insert('suppression_list', { type: 'phone', value: '+923001234567', reason: 'manual' })
    await expect(sendReply(env, db, { customerId: id, channel: 'sms', userId: null, body: body({ text: 'hi' }), now: NOW })).rejects.toMatchObject({ code: 'channel_blocked', details: { reason: 'suppressed' } })
    expect(db.rows('messages')).toHaveLength(0)
  })

  it('a template must be approved and get exactly its variables; a marketing template is sent as marketing (consent applies)', async () => {
    const id = await customer({ whatsapp_last_inbound_at: iso(30) })
    const wa = await conv(id, 'whatsapp', { last_inbound_at: iso(30) })
    const [pending] = await db.insert<{ id: string }>('templates', { id: G1, name: 'P', channel: 'whatsapp', wa_template_name: 'p', wa_status: 'pending', variables: [], buttons: [], header: null })
    const [util] = await db.insert<{ id: string }>('templates', { id: G2, name: 'U', channel: 'whatsapp', language: 'English', body: 'Hi {{1}}, order {{2}} is on its way', wa_template_name: 'u', wa_status: 'approved', wa_category: 'utility', variables: [{ key: '1' }, { key: '2' }], buttons: [], header: null })
    const [mkt] = await db.insert<{ id: string }>('templates', { id: G3, name: 'M', channel: 'whatsapp', language: 'Urdu', body: 'Sale', wa_template_name: 'm', wa_status: 'approved', wa_category: 'marketing', variables: [], buttons: [], header: null })
    const send = (template: ReplyBody['template']) => sendReply(env, db, { customerId: id, conversationId: wa.id, userId: AGENT, body: body({ template }), now: NOW })
    await expect(send({ id: pending!.id, params: [] })).rejects.toMatchObject({ code: 'template_not_approved' })
    await expect(send({ id: util!.id, params: ['Ayesha'] })).rejects.toMatchObject({ details: { expected: 2 } })
    const r = await send({ id: util!.id, params: ['Ayesha', '#1001'] })
    expect(db.rows('messages').find((m) => m.id === r.messageId)).toMatchObject({ purpose: 'transactional', template_id: util!.id, payload: { kind: 'template', template: { name: 'u', language: 'en', bodyParams: ['Ayesha', '#1001'] } } })
    expect(db.rows('conversation_messages').at(-1)!.body).toBe('Hi Ayesha, order #1001 is on its way')
    const m = await send({ id: mkt!.id, params: [] })
    expect(db.rows('messages').find((x) => x.id === m.messageId)).toMatchObject({ purpose: 'marketing', payload: { template: { language: 'ur' } } })
  })
})

describe('customer list', () => {
  async function seed() {
    const a = await customer()
    const b = await customer({ name: 'Bilal Ahmed', phone_e164: '+923215550000', email: 'bilal@example.com' })
    const aWa = await conv(a, 'whatsapp', { external_id: '+923001234567', unread: 1, last_message_at: iso(3) })
    const aSms = await conv(a, 'sms', { external_id: '+923001234567', unread: 2, last_message_at: iso(1), assigned_to: AGENT })
    const bEm = await conv(b, 'email', { external_id: 'bilal@example.com', last_message_at: iso(2), status: 'closed' })
    await msg(aWa.id, 'in', 'Do you have size M?', 3)
    await msg(aSms.id, 'in', 'Call me please', 1)
    await msg(bEm.id, 'in', 'Refund status', 2, { media: { type: 'email', subject: 'Refund' } })
    return { a, b }
  }

  it('one row per customer, sorted by last activity, with channels, per-channel unread and the last message', async () => {
    const { a, b } = await seed()
    const r = await listCustomers(db, {}, null, NOW)
    expect(r.total).toBe(2)
    expect(r.rows.map((x) => x.customerId)).toEqual([a, b])
    expect(r.rows[0]).toMatchObject({ name: 'Ayesha Khan', lastChannel: 'sms', unread: 3, unreadByChannel: { whatsapp: 1, sms: 2, email: 0 }, assignedTo: AGENT, status: 'open', preview: { text: 'Call me please', direction: 'in' } })
    expect(r.rows[0]!.channels.map((c) => c.channel).sort()).toEqual(['sms', 'whatsapp'])
    expect(r.rows[1]).toMatchObject({ status: 'closed', preview: { text: 'Refund: Refund status' } })
    expect(r.counts).toMatchObject({ open: 1, closed: 1, unread: 1, unassigned: 1 })
  })

  it('filters: channel, status, assignee, unread, tag, search (name, phone, email, message text), pagination', async () => {
    const { a, b } = await seed()
    const ids = async (f: Parameters<typeof listCustomers>[1], me: string | null = null) => (await listCustomers(db, f, me, NOW)).rows.map((x) => x.customerId)
    expect(await ids({ channel: 'email' })).toEqual([b])
    expect(await ids({ status: ['closed'] })).toEqual([b])
    expect(await ids({ status: ['open', 'bot'] })).toEqual([a])
    expect(await ids({ assignee: 'none' })).toEqual([b, a]) // a still has the unassigned whatsapp conversation
    expect(await ids({ assignee: 'me' }, AGENT)).toEqual([a])
    expect(await ids({ assignee: 'me' }, null)).toEqual([])
    expect(await ids({ unread: true })).toEqual([a])
    expect(await ids({ q: 'bilal' })).toEqual([b])
    expect(await ids({ q: '3001234567' })).toEqual([a])
    expect(await ids({ q: 'refund' })).toEqual([b])
    expect(await ids({ q: 'size m' })).toEqual([a])
    expect(await ids({ q: 'zzz-nothing' })).toEqual([])
    await db.update('conversations', { id: db.rows('conversations')[0]!.id as string }, { tags: ['VIP'] })
    expect(await ids({ tag: 'VIP' })).toEqual([a])
    const p1 = await listCustomers(db, { page: 1, pageSize: 1 }, null, NOW)
    const p2 = await listCustomers(db, { page: 2, pageSize: 1 }, null, NOW)
    expect([p1.rows[0]!.customerId, p2.rows[0]!.customerId]).toEqual([a, b])
    expect(p1.total).toBe(2)
  })
})

describe('assign, status, tags, read, handover', () => {
  it('assign + tags apply to the open conversations; close and re-open (newest closed per channel only if none is open there)', async () => {
    const id = await customer()
    const wa = await conv(id, 'whatsapp', { unread: 2 })
    const sms = await conv(id, 'sms', { unread: 1 })
    await db.insert('app_users', { id: AGENT, email: 'a@x.com', role: 'support_agent', active: true })
    await patchConversations(db, await conversationsOfKey(db, id), { assignedTo: AGENT, tags: ['VIP', 'COD'] })
    expect(db.rows('conversations').map((c) => c.assigned_to)).toEqual([AGENT, AGENT])
    await patchConversations(db, await conversationsOfKey(db, id), { status: 'closed' })
    expect(db.rows('conversations').map((c) => c.status)).toEqual(['closed', 'closed'])
    const r = await patchConversations(db, await conversationsOfKey(db, id), { status: 'open' })
    expect(r.updated.sort()).toEqual([wa.id, sms.id].sort())
    await markRead(db, await conversationsOfKey(db, id))
    expect(db.rows('conversations').map((c) => c.unread)).toEqual([0, 0])
  })

  it('refuses to assign to a user who is not an active agent', async () => {
    const id = await customer()
    await conv(id, 'sms')
    await db.insert('app_users', { id: AGENT, email: 'v@x.com', role: 'viewer', active: true })
    await expect(patchConversations(db, await conversationsOfKey(db, id), { assignedTo: AGENT })).rejects.toMatchObject({ status: 422 })
    await expect(patchConversations(db, [], { status: 'closed' })).rejects.toMatchObject({ status: 404 })
  })

  it('handover: status open, handover tag added (other tags kept), assigned to the agent; closed conversations untouched', async () => {
    const id = await customer()
    await conv(id, 'whatsapp', { status: 'bot', tags: ['VIP'] })
    await conv(id, 'sms', { status: 'closed' })
    const done = await handoverConversations(db, await conversationsOfKey(db, id), AGENT)
    expect(done).toHaveLength(1)
    expect(db.rows('conversations')[0]).toMatchObject({ status: 'open', tags: ['VIP', 'handover'], assigned_to: AGENT })
    expect(db.rows('conversations')[1]!.status).toBe('closed')
  })
})

describe('email parsing', () => {
  it('parseAddress', () => {
    expect(parseAddress('"Ayesha K" <Ayesha@Example.com>')).toEqual({ name: 'Ayesha K', email: 'ayesha@example.com' })
    expect(parseAddress('plain@example.com')).toEqual({ name: null, email: 'plain@example.com' })
    expect(parseAddress('garbage').email).toBeNull()
  })
  it('stripQuotedReply keeps the new text only', () => {
    expect(stripQuotedReply('Thanks, got it.\n\nOn Mon, 21 Dec 2026 at 10:00, Mendeez <hello@mendeez.com> wrote:\n> your order shipped')).toBe('Thanks, got it.')
    expect(stripQuotedReply('Plain message')).toBe('Plain message')
  })
  it('textFromMime reads plain, multipart/alternative, quoted-printable and base64', () => {
    const multipart = ['From: a@b.com', 'Content-Type: multipart/alternative; boundary="XX"', '', '--XX', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '', 'Caf=C3=A9 order=\r\n 42', '--XX', 'Content-Type: text/html', '', '<p>ignored</p>', '--XX--'].join('\r\n')
    expect(textFromMime(multipart)).toBe('Café order 42')
    const b64 = ['Content-Type: text/plain', 'Content-Transfer-Encoding: base64', '', Buffer.from('سلام').toString('base64')].join('\n')
    expect(textFromMime(b64)).toBe('سلام')
    expect(textFromMime('Content-Type: text/html\n\n<p>Hello&nbsp;<b>you</b></p>')).toBe('Hello you')
    expect(textFromMime('Content-Type: image/png\n\nxxx')).toBeNull()
  })
})

// keep the type import used (Db is the interface the module depends on)
export type _Db = Db
