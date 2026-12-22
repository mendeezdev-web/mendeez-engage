// Website live chat + "Link to existing customer". No provider exists for live chat: the fetch stub asserts that nothing goes out.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { testEnv } from '../testing/env'
import { InboxError, getCustomerThread, listCustomers, replyBody, sendReply } from './inbox'
import { clearSettingsCache } from '../lib/settings'
import { LIVECHAT_MAX_CHARS, liveChatEnabled, liveChatEnvOverride, liveChatMessages, liveChatSend, sanitizeChatText } from './inbox-livechat'
import { linkThreadToCustomer, searchCustomers } from './inbox-link'
import { handleMetaSocialPayload } from './inbox-social'
import { InboxTestDb } from './inbox-testdb'

const env = testEnv()
const NOW = new Date('2026-12-21T10:00:00Z')
const AGENT = '8f14e45f-ceea-467f-a0e6-1f2a3b4c5d6f'
const ANON_A = 'a1b2c3d4-aaaa-4aaa-8aaa-000000000001'
const ANON_B = 'b1b2c3d4-bbbb-4bbb-8bbb-000000000002'

let db: InboxTestDb
const fetchSpy = vi.fn()
beforeEach(() => { db = new InboxTestDb(); fetchSpy.mockReset(); vi.stubGlobal('fetch', fetchSpy) })
afterEach(() => { expect(fetchSpy).not.toHaveBeenCalled(); vi.unstubAllGlobals() })

const at = (s: number) => new Date(NOW.getTime() + s * 1000)
async function realCustomer(over: Record<string, unknown> = {}) {
  const [c] = await db.insert<{ id: string }>('customers', { name: 'Ayesha Khan', phone_e164: '+923001234567', email: 'ayesha@example.com', language: 'English', total_orders: 2, merged_into: null, ...over })
  await db.insert('customer_identities', { customer_id: c!.id, type: 'phone', value: (over.phone_e164 as string) ?? '+923001234567' })
  return c!.id
}

describe('sanitisation', () => {
  it('strips tags, script / style blocks, control and bidi-override characters; limits length; keeps Urdu and line breaks', () => {
    expect(sanitizeChatText('<b>Hello</b> <script>alert(1)</script>world')).toBe('Hello world')
    expect(sanitizeChatText('<img src=x onerror=alert(1)>hi')).toBe('hi')
    expect(sanitizeChatText('<<b>script>alert(1)<</b>/script>ok')).not.toMatch(/<\/?script/i)
    expect(sanitizeChatText('a\u0000b\u0007c\u202Ed\u2066e')).toBe('abcde')
    expect(sanitizeChatText('line1\r\n\r\n\r\n\r\nline2')).toBe('line1\n\nline2')
    expect(sanitizeChatText('السلام علیکم، آرڈر کہاں ہے؟')).toBe('السلام علیکم، آرڈر کہاں ہے؟')
    expect(sanitizeChatText('x'.repeat(5000))).toHaveLength(LIVECHAT_MAX_CHARS)
    expect(sanitizeChatText('3 < 5 and 7 > 2')).toBe('3 < 5 and 7 > 2') // plain comparison signs are text, not tags
    expect(sanitizeChatText(undefined)).toBe('')
    expect(sanitizeChatText('  Ali \n Khan ', 100, false)).toBe('Ali Khan')
  })
  it('LIVECHAT_ENABLED forces the answer only when it is clearly on or off', () => {
    for (const v of ['true', ' TRUE ', '1', 'yes', 'on']) expect(liveChatEnvOverride({ LIVECHAT_ENABLED: v })).toBe('on')
    for (const v of ['false', 'FALSE', '0', 'no', 'off']) expect(liveChatEnvOverride({ LIVECHAT_ENABLED: v })).toBe('off')
    for (const v of [undefined, '', 'enabled?']) expect(liveChatEnvOverride({ LIVECHAT_ENABLED: v })).toBeNull()
  })
  it('is off by default, follows the dashboard switch, and the environment overrides it', async () => {
    clearSettingsCache()
    expect(await liveChatEnabled({}, db)).toBe(false) // nothing stored: off
    await db.insert('settings', { key: 'livechat', value: { enabled: true } }, { onConflict: 'key' })
    clearSettingsCache()
    expect(await liveChatEnabled({}, db)).toBe(true) // switched on in Settings
    expect(await liveChatEnabled({ LIVECHAT_ENABLED: 'false' }, db)).toBe(false) // forced off by the server
    await db.insert('settings', { key: 'livechat', value: { enabled: false } }, { onConflict: 'key' })
    clearSettingsCache()
    expect(await liveChatEnabled({}, db)).toBe(false)
    expect(await liveChatEnabled({ LIVECHAT_ENABLED: 'true' }, db)).toBe(true) // forced on by the server
  })
})

describe('visitor -> conversation', () => {
  it('the first message creates a profile (livechat_id), a visitor, a conversation keyed by the anonymous id and an activity_log row', async () => {
    const r = await liveChatSend(db, { anonymousId: ANON_A, text: '<b>Hi</b>, where is my order?', clientId: 'c1', pageUrl: 'https://store.test/products/kurta', userAgent: 'UA' }, NOW)
    expect(r).toMatchObject({ ok: true, duplicate: false, identified: false })
    const [c] = db.rows('customers')
    expect(c!.name).toBeNull()
    expect(db.rows('customer_identities')).toEqual([expect.objectContaining({ customer_id: c!.id, type: 'livechat_id', value: ANON_A })])
    expect(db.rows('visitors')).toEqual([expect.objectContaining({ anonymous_id: ANON_A })])
    expect(db.rows('conversations')).toEqual([expect.objectContaining({ channel: 'livechat', external_id: ANON_A, customer_id: c!.id, unread: 1, status: 'open' })])
    expect(db.rows('conversation_messages')).toEqual([expect.objectContaining({ direction: 'in', body: 'Hi, where is my order?', provider_message_id: `livechat:${ANON_A}:c1`, media: { type: 'text', page_url: 'https://store.test/products/kurta' } })])
    expect(db.rows('activity_log')).toHaveLength(1)
    expect(db.rpcCalls.filter((c) => c.fn === 'stitch_visitor')).toEqual([expect.objectContaining({ args: { p_anonymous: ANON_A, p_customer: c!.id } })])
  })

  it('a retried request (same client id) is stored once; an empty / tag-only message is rejected', async () => {
    await liveChatSend(db, { anonymousId: ANON_A, text: 'one', clientId: 'c1' }, NOW)
    const again = await liveChatSend(db, { anonymousId: ANON_A, text: 'one', clientId: 'c1' }, at(1))
    expect(again).toMatchObject({ ok: true, duplicate: true })
    expect(db.rows('conversation_messages')).toHaveLength(1)
    expect(await liveChatSend(db, { anonymousId: ANON_A, text: '<br><script>x</script>   ' }, NOW)).toEqual({ ok: false, error: 'message is empty' })
  })

  it('the next messages reuse the conversation and the profile; two visitors are two conversations', async () => {
    await liveChatSend(db, { anonymousId: ANON_A, text: 'a1', clientId: '1' }, NOW)
    await liveChatSend(db, { anonymousId: ANON_A, text: 'a2', clientId: '2' }, at(5))
    await liveChatSend(db, { anonymousId: ANON_B, text: 'b1', clientId: '1' }, at(6))
    expect(db.rows('customers')).toHaveLength(2)
    expect(db.rows('conversations').map((c) => [c.external_id, c.unread])).toEqual([[ANON_A, 2], [ANON_B, 1]])
  })

  it('a name from the pre-chat form names the new profile; a visitor with no phone / email stays Unlinked', async () => {
    await liveChatSend(db, { anonymousId: ANON_A, text: 'hello', name: '  <i>Sana</i>  Malik ' }, NOW)
    expect(db.rows('customers')[0]).toMatchObject({ name: 'Sana Malik' })
    const list = await listCustomers(db, {}, null, NOW)
    expect(list.rows[0]).toMatchObject({ unlinked: true, name: 'Sana Malik' })
  })
})

describe('identifying a visitor (phone / email in the pre-chat form)', () => {
  it('matches the known customer, merges the visitor stub into it and keeps ONE customer thread with the earlier messages', async () => {
    const id = await realCustomer()
    await liveChatSend(db, { anonymousId: ANON_A, text: 'first, anonymous', clientId: '1' }, NOW)
    const stubId = db.rows('customers').find((c) => c.id !== id)!.id
    const r = await liveChatSend(db, { anonymousId: ANON_A, text: 'my number is below', clientId: '2', phone: '0300 1234567', name: 'Someone Else' }, at(30))
    expect(r).toMatchObject({ ok: true, identified: true })
    expect(db.rpcCalls.some((c) => c.fn === 'merge_customers' && c.args.p_primary === id && c.args.p_secondary === stubId)).toBe(true)
    expect(db.rows('customers').find((c) => c.id === stubId)).toMatchObject({ merged_into: id })
    expect(db.rows('customer_identities').filter((i) => i.type === 'livechat_id')).toEqual([expect.objectContaining({ customer_id: id, value: ANON_A })])
    expect(db.rows('conversations')).toEqual([expect.objectContaining({ customer_id: id, external_id: ANON_A, unread: 2 })])
    // the claim never edits the existing profile
    expect(db.rows('customers').find((c) => c.id === id)).toMatchObject({ name: 'Ayesha Khan', email: 'ayesha@example.com' })
    const thread = await getCustomerThread(db, id, null, at(60))
    expect(thread.timeline.map((m) => m.text)).toEqual(['first, anonymous', 'my number is below'])
    expect(thread.timeline.every((m) => m.channel === 'livechat')).toBe(true)
    expect(thread.channels.find((c) => c.channel === 'livechat')).toMatchObject({ canReply: true, replyOnly: true, windowOpen: null })
    expect(thread.customer.unlinked).toBe(false)
  })

  it('a phone nobody has creates a profile with that phone (no consent rows); the thread is no longer Unlinked', async () => {
    const r = await liveChatSend(db, { anonymousId: ANON_A, text: 'hi', phone: '+92 300 7654321', email: 'new@example.com', name: 'New Person' }, NOW)
    expect(r).toMatchObject({ ok: true, identified: true })
    const [c] = db.rows('customers')
    expect(c).toMatchObject({ phone_e164: '+923007654321', email: 'new@example.com', name: 'New Person' })
    expect(db.rows('consents')).toHaveLength(0)
    expect(db.rows('customer_identities').map((i) => i.type).sort()).toEqual(['email', 'livechat_id', 'phone'])
    expect(db.rows('conversations')[0]).toMatchObject({ customer_id: c!.id })
  })

  it('an invalid email / phone is ignored (the chat still works)', async () => {
    const r = await liveChatSend(db, { anonymousId: ANON_A, text: 'hi', email: 'not-an-email', phone: '123' }, NOW)
    expect(r).toMatchObject({ ok: true, identified: false })
    expect(db.rows('customers')).toHaveLength(1)
  })

  it('a visitor who is already a known customer is not re-pointed by a later claim', async () => {
    const id = await realCustomer()
    await db.insert('visitors', { anonymous_id: ANON_A, customer_id: id })
    const other = await realCustomer({ name: 'Victim', phone_e164: '+923009999999', email: 'victim@example.com' })
    await liveChatSend(db, { anonymousId: ANON_A, text: 'hello', phone: '+923009999999' }, NOW)
    expect(db.rows('conversations')[0]).toMatchObject({ customer_id: id })
    expect(db.rows('conversations')[0]!.customer_id).not.toBe(other)
    expect(db.rpcCalls.some((c) => c.fn === 'merge_customers')).toBe(false)
  })
})

describe('what the browser may read', () => {
  it('only that visitor\'s conversation, as plain text without customer or agent data; `since` returns the newer ones', async () => {
    await liveChatSend(db, { anonymousId: ANON_A, text: 'question A', clientId: 'x1' }, NOW)
    await liveChatSend(db, { anonymousId: ANON_B, text: 'secret of B', clientId: 'y1' }, at(1))
    const convA = db.rows('conversations').find((c) => c.external_id === ANON_A)!
    await db.insert('conversation_messages', { conversation_id: convA.id, direction: 'out', sender: 'agent', user_id: AGENT, body: 'answer for A', created_at: at(10).toISOString() })

    const all = await liveChatMessages(db, ANON_A)
    expect(all.messages.map((m) => [m.from, m.text, m.cid])).toEqual([['visitor', 'question A', 'x1'], ['agent', 'answer for A', null]])
    expect(JSON.stringify(all)).not.toContain('secret of B')
    expect(JSON.stringify(all)).not.toContain(AGENT)
    expect(Object.keys(all.messages[0]!).sort()).toEqual(['at', 'cid', 'from', 'id', 'text'])
    expect((await liveChatMessages(db, ANON_B)).messages.map((m) => m.text)).toEqual(['secret of B'])
    expect((await liveChatMessages(db, 'nobody-has-this-id')).messages).toEqual([])

    const since = await liveChatMessages(db, ANON_A, at(5).toISOString())
    expect(since.messages.map((m) => m.text)).toEqual(['answer for A'])
    expect((await liveChatMessages(db, ANON_A, 'not a date')).messages).toHaveLength(2) // a bad cursor is ignored
  })
})

describe('agent reply on live chat', () => {
  it('is stored as an outbound message for the widget to poll: no provider, no queue, no marketing checks, sanitised', async () => {
    await liveChatSend(db, { anonymousId: ANON_A, text: 'help', clientId: '1' }, NOW)
    const customerId = db.rows('customers')[0]!.id as string
    const r = await sendReply(env, db, { customerId, channel: 'livechat', userId: AGENT, body: replyBody.parse({ text: 'Sure <b>thing</b><script>x()</script>', clientMessageId: 'reply-0001' }), now: at(60) })
    expect(r).toMatchObject({ channel: 'livechat', status: 'sent' })
    expect(db.rows('messages')).toHaveLength(0) // nothing was queued
    expect(db.rows('conversation_messages').at(-1)).toMatchObject({ direction: 'out', sender: 'agent', user_id: AGENT, body: 'Sure thing' })
    expect(db.rows('conversations')[0]).toMatchObject({ unread: 0, assigned_to: AGENT })
    expect((await liveChatMessages(db, ANON_A)).messages.map((m) => [m.from, m.text])).toEqual([['visitor', 'help'], ['agent', 'Sure thing']])
    const thread = await getCustomerThread(db, customerId, AGENT, at(120))
    expect(thread.timeline.at(-1)).toMatchObject({ direction: 'out', status: 'sent', channel: 'livechat', text: 'Sure thing' })
    // a double click is one reply
    await expect(sendReply(env, db, { customerId, channel: 'livechat', userId: AGENT, body: replyBody.parse({ text: 'Sure thing', clientMessageId: 'reply-0001' }), now: at(61) })).rejects.toMatchObject({ status: 409 })
  })

  it('cannot start a live-chat thread the visitor never opened, nor reply to a closed one', async () => {
    const id = await realCustomer()
    await expect(sendReply(env, db, { customerId: id, channel: 'livechat', userId: AGENT, body: replyBody.parse({ text: 'hello?' }), now: NOW })).rejects.toMatchObject({ status: 422 })
    await liveChatSend(db, { anonymousId: ANON_A, text: 'hi' }, NOW)
    const stub = db.rows('customers').find((c) => c.id !== id)!.id as string
    db.rows('conversations')[0]!.status = 'closed'
    await expect(sendReply(env, db, { customerId: stub, channel: 'livechat', userId: AGENT, body: replyBody.parse({ text: 'hello?' }), now: at(5) })).rejects.toMatchObject({ code: 'conversation_closed' })
  })

  it('a message after the chat was closed opens a NEW conversation for the same visitor, and the widget reads the newest', async () => {
    await liveChatSend(db, { anonymousId: ANON_A, text: 'first chat' }, NOW)
    db.rows('conversations')[0]!.status = 'closed'
    await liveChatSend(db, { anonymousId: ANON_A, text: 'second chat' }, at(3600))
    expect(db.rows('conversations')).toHaveLength(2)
    expect((await liveChatMessages(db, ANON_A)).messages.map((m) => m.text)).toEqual(['second chat'])
  })
})

describe('Link to existing customer', () => {
  async function stubThread(channel: 'messenger' | 'livechat' = 'messenger') {
    if (channel === 'messenger') await handleMetaSocialPayload(env, db, { object: 'page', entry: [{ id: 'PAGE1', messaging: [{ sender: { id: 'PSID9' }, timestamp: NOW.getTime(), message: { mid: 'm9', text: 'is this Ayesha\'s order?' } }] }] }, { fetch: async () => new Response('{}', { status: 400 }) })
    else await liveChatSend(db, { anonymousId: ANON_A, text: 'hello' }, NOW)
    return db.rows('customers').find((c) => !c.phone_e164)!.id as string
  }

  it('searches by name, phone and email (2+ characters, merged profiles excluded)', async () => {
    const id = await realCustomer()
    await realCustomer({ name: 'Gone', phone_e164: '+923001111111', email: 'gone@example.com', merged_into: id })
    expect((await searchCustomers(db, 'ayesha')).map((c) => c.id)).toEqual([id])
    expect((await searchCustomers(db, '0300 1234567')).map((c) => c.id)).toEqual([id])
    expect((await searchCustomers(db, 'example.com')).map((c) => c.id)).toEqual([id])
    expect(await searchCustomers(db, 'a')).toEqual([])
    expect((await searchCustomers(db, '%')).length).toBe(0)
  })

  it('merges an automatically created (stub) profile into the chosen customer without a second confirmation: one timeline', async () => {
    const target = await realCustomer()
    const stub = await stubThread()
    const r = await linkThreadToCustomer(db, { key: stub, targetCustomerId: target, userId: AGENT })
    expect(r).toMatchObject({ customerId: target, merged: true, sourceCustomerId: stub })
    expect(db.rpcCalls.find((c) => c.fn === 'merge_customers')!.args).toMatchObject({ p_primary: target, p_secondary: stub, p_by: AGENT })
    expect(db.rows('customer_identities').find((i) => i.type === 'messenger_id')).toMatchObject({ customer_id: target })
    expect(db.rows('conversations')[0]).toMatchObject({ customer_id: target, channel: 'messenger', external_id: 'PSID9' })
    expect((await getCustomerThread(db, stub, null, NOW).catch((e) => e)).status).toBe(404) // the stub profile is gone
    const thread = await getCustomerThread(db, target, null, at(60))
    expect(thread.timeline.map((m) => m.text)).toEqual(["is this Ayesha's order?"])
    expect(thread.customer).toMatchObject({ id: target, unlinked: false })
    // the next message from that sender lands in the same customer's thread
    await handleMetaSocialPayload(env, db, { object: 'page', entry: [{ id: 'PAGE1', messaging: [{ sender: { id: 'PSID9' }, timestamp: at(120).getTime(), message: { mid: 'm10', text: 'follow-up' } }] }] }, { fetch: async () => new Response('{}', { status: 400 }) })
    expect(db.rows('conversations')).toHaveLength(1)
    expect(db.rows('conversations')[0]).toMatchObject({ customer_id: target, unread: 2 })
  })

  it('works for live chat threads too', async () => {
    const target = await realCustomer()
    const stub = await stubThread('livechat')
    expect(await linkThreadToCustomer(db, { key: stub, targetCustomerId: target, userId: AGENT })).toMatchObject({ merged: true })
    expect(db.rows('conversations')[0]).toMatchObject({ customer_id: target, channel: 'livechat' })
  })

  it('refuses a source profile that has its own phone / email / orders unless the agent confirms', async () => {
    const target = await realCustomer()
    const source = await stubThread()
    db.rows('customers').find((c) => c.id === source)!.email = 'someone@else.com' // it has been enriched since
    const err = await linkThreadToCustomer(db, { key: source, targetCustomerId: target, userId: AGENT }).catch((e) => e)
    expect(err).toBeInstanceOf(InboxError)
    expect(err).toMatchObject({ status: 409, code: 'identity_owned' })
    expect(db.rpcCalls.some((c) => c.fn === 'merge_customers')).toBe(false)
    expect(await linkThreadToCustomer(db, { key: source, targetCustomerId: target, userId: AGENT, confirm: true })).toMatchObject({ merged: true })
    expect(db.rpcCalls.filter((c) => c.fn === 'merge_customers')).toHaveLength(1)
  })

  it('an orphan thread (no customer yet) is attached: identity + conversation, no merge; an identity owned by someone else needs the same checks', async () => {
    const target = await realCustomer()
    const [orphan] = await db.insert<{ id: string }>('conversations', { customer_id: null, channel: 'instagram', external_id: 'IGSID7', status: 'open', unread: 1, tags: [], last_message_at: NOW.toISOString(), last_inbound_at: NOW.toISOString() })
    const r = await linkThreadToCustomer(db, { key: `conversation:${orphan!.id}`, targetCustomerId: target, userId: AGENT })
    expect(r).toMatchObject({ customerId: target, merged: false, sourceCustomerId: null })
    expect(db.rows('customer_identities').find((i) => i.type === 'instagram_id')).toMatchObject({ customer_id: target, value: 'IGSID7' })
    expect(db.rows('conversations')[0]).toMatchObject({ customer_id: target })
    expect(db.rpcCalls.some((c) => c.fn === 'merge_customers')).toBe(false)
  })

  it('rejects linking a thread to its own customer, to a missing / merged customer, and non-social threads', async () => {
    const target = await realCustomer()
    const stub = await stubThread()
    await expect(linkThreadToCustomer(db, { key: stub, targetCustomerId: stub, userId: AGENT })).rejects.toMatchObject({ status: 422 })
    await expect(linkThreadToCustomer(db, { key: stub, targetCustomerId: '00000000-0000-4000-8000-000000000000', userId: AGENT })).rejects.toMatchObject({ status: 404 })
    await db.insert('conversations', { customer_id: target, channel: 'whatsapp', external_id: '+923001234567', status: 'open', unread: 0, tags: [], last_message_at: NOW.toISOString(), last_inbound_at: NOW.toISOString() })
    await expect(linkThreadToCustomer(db, { key: target, targetCustomerId: stub, userId: AGENT })).rejects.toMatchObject({ status: 422 })
  })
})
