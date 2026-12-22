// Instagram + Messenger: webhook authentication, payload parsing, identity creation, idempotency, the 24-hour reply window and the sender.
// Meta is never called: every Graph request goes to an injected fake fetch (or the stubbed global fetch of the send-pipeline test).
import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { processSendJob } from '../core/send'
import { REPLY_ONLY_SENDERS, classifyMetaError, fetchMetaProfileName, sendMetaText, sendUrl } from '../providers/meta-social'
import { testEnv } from '../testing/env'
import { CHANNELS, INBOX_CHANNELS, REPLY_ONLY_CHANNELS, channelDef } from './inbox-channels'
import { InboxError, channelStates, getCustomerThread, replyBody, sendReply } from './inbox'
import { handleMetaSocialPayload, metaAppSecret, parseMetaSocial, verifyMetaHandshake, verifyMetaSocialSignature, type MetaSocialPayload } from './inbox-social'
import { InboxTestDb } from './inbox-testdb'
import type { ConversationRow } from './inbox-inbound'

const NOW = new Date('2026-12-21T10:00:00Z')
const env = testEnv()
const sign = (secret: string, raw: string) => 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex')
const AGENT = '8f14e45f-ceea-467f-a0e6-1f2a3b4c5d6f'

const messenger = (m: Record<string, unknown>, ts = NOW.getTime()): MetaSocialPayload => ({ object: 'page', entry: [{ id: 'PAGE1', time: ts, messaging: [{ sender: { id: 'PSID1' }, recipient: { id: 'PAGE1' }, timestamp: ts, ...m }] }] })
const instagram = (m: Record<string, unknown>, ts = NOW.getTime()): MetaSocialPayload => ({ object: 'instagram', entry: [{ id: 'IGACC', time: ts, messaging: [{ sender: { id: 'IGSID1' }, recipient: { id: 'IGACC' }, timestamp: ts, ...m }] }] })

let db: InboxTestDb
beforeEach(() => { db = new InboxTestDb() })

describe('webhook authentication', () => {
  const raw = JSON.stringify(messenger({ message: { mid: 'm1', text: 'hi' } }))
  it('accepts X-Hub-Signature-256 computed with the app secret over the raw body', async () => {
    expect(await verifyMetaSocialSignature({ META_APP_SECRET: 'throwaway', WA_APP_SECRET: '' }, raw, sign('throwaway', raw))).toBe(true)
  })
  it('rejects a wrong secret, a tampered body, a missing header, a malformed header and an empty secret', async () => {
    const e = { META_APP_SECRET: 'throwaway', WA_APP_SECRET: '' }
    expect(await verifyMetaSocialSignature(e, raw, sign('other', raw))).toBe(false)
    expect(await verifyMetaSocialSignature(e, raw + ' ', sign('throwaway', raw))).toBe(false)
    expect(await verifyMetaSocialSignature(e, raw, null)).toBe(false)
    expect(await verifyMetaSocialSignature(e, raw, sign('throwaway', raw).slice(7))).toBe(false) // no "sha256=" prefix
    expect(await verifyMetaSocialSignature({ META_APP_SECRET: '', WA_APP_SECRET: '' }, raw, sign('', raw))).toBe(false)
  })
  it('falls back to WA_APP_SECRET when META_APP_SECRET is not set', async () => {
    const e = { META_APP_SECRET: undefined, WA_APP_SECRET: 'whatsapp-app' }
    expect(metaAppSecret(e)).toBe('whatsapp-app')
    expect(await verifyMetaSocialSignature(e, raw, sign('whatsapp-app', raw))).toBe(true)
    expect(await verifyMetaSocialSignature({ META_APP_SECRET: 'meta', WA_APP_SECRET: 'whatsapp-app' }, raw, sign('whatsapp-app', raw))).toBe(false) // META wins when set
  })
  it('GET handshake: right token echoes the challenge, wrong / unset token or mode does not', () => {
    const q = (o: Record<string, string>) => new URLSearchParams(o)
    expect(verifyMetaHandshake({ META_SOCIAL_VERIFY_TOKEN: 'tok' }, q({ 'hub.mode': 'subscribe', 'hub.verify_token': 'tok', 'hub.challenge': '12345' }))).toBe('12345')
    expect(verifyMetaHandshake({ META_SOCIAL_VERIFY_TOKEN: 'tok' }, q({ 'hub.mode': 'subscribe', 'hub.verify_token': 'nope', 'hub.challenge': '1' }))).toBeNull()
    expect(verifyMetaHandshake({ META_SOCIAL_VERIFY_TOKEN: 'tok' }, q({ 'hub.mode': 'unsubscribe', 'hub.verify_token': 'tok', 'hub.challenge': '1' }))).toBeNull()
    expect(verifyMetaHandshake({ META_SOCIAL_VERIFY_TOKEN: undefined }, q({ 'hub.mode': 'subscribe', 'hub.verify_token': '', 'hub.challenge': '1' }))).toBeNull()
  })
})

describe('payload parsing', () => {
  it('Messenger text -> a message event on messenger', () => {
    const [e] = parseMetaSocial(messenger({ message: { mid: 'm_1', text: ' Hello ' } }))
    expect(e).toMatchObject({ kind: 'message', channel: 'messenger', senderId: 'PSID1', mid: 'm_1', text: 'Hello', media: [] })
    expect((e as { at: Date }).at.getTime()).toBe(NOW.getTime())
  })
  it('Instagram text and a story reply', () => {
    const [e] = parseMetaSocial(instagram({ message: { mid: 'ig_1', text: 'Price?', reply_to: { story: { url: 'https://cdn.test/story.jpg' } } } }))
    expect(e).toMatchObject({ kind: 'message', channel: 'instagram', senderId: 'IGSID1', text: 'Price?', media: [{ type: 'story_reply', url: 'https://cdn.test/story.jpg' }] })
  })
  it('attachments keep type and URL (only http(s) links)', () => {
    const [e] = parseMetaSocial(messenger({ message: { mid: 'm_2', attachments: [{ type: 'image', payload: { url: 'https://cdn.test/a.jpg' } }, { type: 'file', payload: { url: 'javascript:alert(1)' } }] } }))
    expect(e).toMatchObject({ kind: 'message', text: null, media: [{ type: 'image', url: 'https://cdn.test/a.jpg' }, { type: 'file', url: null }] })
  })
  it('postbacks and quick replies become text', () => {
    expect(parseMetaSocial(messenger({ postback: { mid: 'pb_1', title: 'Track order', payload: 'TRACK' } }))[0]).toMatchObject({ text: 'Track order', mid: 'pb_1' })
    expect(parseMetaSocial(messenger({ message: { mid: 'qr_1', text: 'Yes', quick_reply: { payload: 'YES' } } }))[0]).toMatchObject({ text: 'Yes' })
    expect(parseMetaSocial(messenger({ message: { mid: 'qr_2', quick_reply: { payload: 'SIZE_M' } } }))[0]).toMatchObject({ text: 'SIZE_M' })
  })
  it('ignores echoes (our own sends), deletions, reactions, the page talking to itself, unknown objects and empty messages', () => {
    expect(parseMetaSocial(messenger({ message: { mid: 'e1', text: 'we sent this', is_echo: true } }))).toEqual([])
    expect(parseMetaSocial(messenger({ message: { mid: 'd1', is_deleted: true } }))).toEqual([])
    expect(parseMetaSocial(messenger({ reaction: { action: 'react', emoji: 'x' } }))).toEqual([])
    expect(parseMetaSocial({ object: 'page', entry: [{ id: 'PAGE1', messaging: [{ sender: { id: 'PAGE1' }, message: { mid: 'x', text: 'self' } }] }] })).toEqual([])
    expect(parseMetaSocial({ object: 'whatsapp_business_account', entry: [] })).toEqual([])
    expect(parseMetaSocial(messenger({ message: { mid: 'e2' } }))).toEqual([])
  })
  it('delivery and read receipts', () => {
    expect(parseMetaSocial(messenger({ delivery: { mids: ['m_out'], watermark: 1 } }))[0]).toMatchObject({ kind: 'delivery', userId: 'PSID1', mids: ['m_out'] })
    expect(parseMetaSocial(messenger({ read: { watermark: 1766311200000 } }))[0]).toMatchObject({ kind: 'read', mid: null, watermark: 1766311200000 })
    expect(parseMetaSocial(instagram({ read: { mid: 'ig_out' } }))[0]).toMatchObject({ kind: 'read', channel: 'instagram', mid: 'ig_out' })
  })
})

describe('inbound -> customer, identity, conversation', () => {
  it('a new Messenger sender gets a minimal profile, an identity, an activity_log row, a conversation and an unread message', async () => {
    const res = await handleMetaSocialPayload(env, db, messenger({ message: { mid: 'm_1', text: 'Salam, is this in stock?' } }))
    expect(res).toEqual({ messages: 1, duplicates: 0, receipts: 0 })
    const [c] = db.rows('customers')
    expect(c!.name).toBeNull()
    expect(c!.phone_e164).toBeUndefined()
    expect(c!.email).toBeUndefined()
    expect(db.rows('customer_identities')).toEqual([expect.objectContaining({ customer_id: c!.id, type: 'messenger_id', value: 'PSID1', source: 'messenger' })])
    expect(db.rows('consents')).toHaveLength(0)
    expect(db.rows('activity_log')).toEqual([expect.objectContaining({ action: 'create', entity_type: 'customer', entity_id: c!.id })])
    expect(db.rows('conversations')).toEqual([expect.objectContaining({ channel: 'messenger', external_id: 'PSID1', customer_id: c!.id, status: 'open', unread: 1, last_inbound_at: NOW.toISOString() })])
    expect(db.rows('conversation_messages')).toEqual([expect.objectContaining({ direction: 'in', sender: 'customer', body: 'Salam, is this in stock?', provider_message_id: 'messenger:m_1' })])
  })

  it('Instagram uses instagram_id; the same sender id on two channels is two identities, never mixed up', async () => {
    await handleMetaSocialPayload(env, db, instagram({ message: { mid: 'a', text: 'ig' } }))
    await handleMetaSocialPayload(env, db, messenger({ message: { mid: 'b', text: 'fb' } }))
    expect(db.rows('customer_identities').map((i) => i.type).sort()).toEqual(['instagram_id', 'messenger_id'])
    expect(db.rows('conversations').map((c) => c.channel).sort()).toEqual(['instagram', 'messenger'])
  })

  it('stores attachments with type and URL in media', async () => {
    await handleMetaSocialPayload(env, db, messenger({ message: { mid: 'm_img', attachments: [{ type: 'image', payload: { url: 'https://cdn.test/a.jpg' } }] } }))
    expect(db.rows('conversation_messages')[0]).toMatchObject({ body: null, media: { type: 'image', url: 'https://cdn.test/a.jpg', attachments: [{ type: 'image', url: 'https://cdn.test/a.jpg' }] } })
  })

  it('a redelivery is ignored: no second message, no second customer, unread stays 1', async () => {
    const p = messenger({ message: { mid: 'dup', text: 'hello' } })
    await handleMetaSocialPayload(env, db, p)
    const again = await handleMetaSocialPayload(env, db, p)
    expect(again).toEqual({ messages: 0, duplicates: 1, receipts: 0 })
    expect(db.rows('conversation_messages')).toHaveLength(1)
    expect(db.rows('customers')).toHaveLength(1)
    expect(db.rows('conversations')[0]).toMatchObject({ unread: 1 })
  })

  it('echoes never create customers or messages', async () => {
    await handleMetaSocialPayload(env, db, messenger({ message: { mid: 'echo', text: 'our reply', is_echo: true } }))
    expect(db.rows('customers')).toHaveLength(0)
    expect(db.rows('conversation_messages')).toHaveLength(0)
  })

  it('a second message joins the same conversation and customer', async () => {
    await handleMetaSocialPayload(env, db, messenger({ message: { mid: '1', text: 'a' } }))
    await handleMetaSocialPayload(env, db, messenger({ message: { mid: '2', text: 'b' } }, NOW.getTime() + 60_000))
    expect(db.rows('customers')).toHaveLength(1)
    expect(db.rows('conversations')).toHaveLength(1)
    expect(db.rows('conversations')[0]).toMatchObject({ unread: 2, last_inbound_at: new Date(NOW.getTime() + 60_000).toISOString() })
  })

  it('reads the display name from Graph only when META_PAGE_ACCESS_TOKEN is set, once, and ignores errors', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ name: 'Ayesha Khan' }), { status: 200 }))
    await handleMetaSocialPayload(env, db, messenger({ message: { mid: '1', text: 'a' } }), { fetch })
    await handleMetaSocialPayload(env, db, messenger({ message: { mid: '2', text: 'b' } }), { fetch })
    expect(fetch).toHaveBeenCalledTimes(1) // only for the new profile
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toMatch(/^https:\/\/graph\.facebook\.com\/v[\d.]+\/PSID1\?fields=/)
    expect(url).not.toContain('meta-page-token') // the token travels in the header, not the URL
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer meta-page-token')
    expect(db.rows('customers')[0]).toMatchObject({ name: 'Ayesha Khan' })

    const db2 = new InboxTestDb()
    const failing = vi.fn(async () => { throw new Error('graph down') })
    await handleMetaSocialPayload(env, db2, instagram({ message: { mid: 'x', text: 'hi' } }), { fetch: failing })
    expect(db2.rows('conversation_messages')).toHaveLength(1) // the message survives a failed name lookup
    expect(db2.rows('customers')[0]).toMatchObject({ name: null })

    const none = vi.fn()
    const noToken = testEnv({ META_PAGE_ACCESS_TOKEN: '' })
    await handleMetaSocialPayload(noToken, new InboxTestDb(), messenger({ message: { mid: 'y', text: 'hi' } }), { fetch: none })
    expect(none).not.toHaveBeenCalled()
    expect(await fetchMetaProfileName(noToken, 'messenger', 'PSID1', { fetch: none })).toBeNull()
  })

  it('delivery and read receipts move the status of our replies forward only', async () => {
    const [m] = await db.insert<{ id: string }>('messages', { idempotency_key: 'k', channel: 'messenger', status: 'sent', to_address: 'PSID1', provider_message_id: 'm_out', sent_at: new Date(NOW.getTime() - 60_000).toISOString() })
    await handleMetaSocialPayload(env, db, messenger({ delivery: { mids: ['m_out'], watermark: NOW.getTime() } }))
    expect(db.rows('messages')[0]).toMatchObject({ id: m!.id, status: 'delivered' })
    await handleMetaSocialPayload(env, db, messenger({ read: { watermark: NOW.getTime() } }))
    expect(db.rows('messages')[0]).toMatchObject({ status: 'read' })
    await handleMetaSocialPayload(env, db, messenger({ delivery: { mids: ['m_out'], watermark: NOW.getTime() } }))
    expect(db.rows('messages')[0]).toMatchObject({ status: 'read' }) // a late "delivered" does not undo "read"
  })
})

// ---------------------------------------------------------------- the 24-hour window
async function threadWithInbound(channel: 'instagram' | 'messenger', hoursAgo: number, sender = 'PSID1', base = NOW) {
  const at = new Date(base.getTime() - hoursAgo * 3_600_000)
  await handleMetaSocialPayload(env, db, channel === 'messenger' ? messenger({ message: { mid: `m${hoursAgo}`, text: 'hello' } }, at.getTime()) : instagram({ message: { mid: `m${hoursAgo}`, text: 'hello' } }, at.getTime()))
  const customerId = db.rows('customers')[0]!.id as string
  return { customerId, sender }
}

describe('24-hour reply window', () => {
  it('inside the window the channel is replyable (mode text, window open, closes 24h after the last inbound)', async () => {
    const { customerId } = await threadWithInbound('messenger', 2)
    const thread = await getCustomerThread(db, customerId, null, NOW)
    const st = thread.channels.find((c) => c.channel === 'messenger')!
    expect(st).toMatchObject({ canReply: true, mode: 'text', windowOpen: true, reason: null, replyOnly: true, address: 'PSID1', consent: 'unknown' })
    expect(st.windowClosesAt).toBe(new Date(NOW.getTime() + 22 * 3_600_000).toISOString())
    expect(thread.channels.filter((c) => c.replyOnly).map((c) => c.channel)).toEqual(['messenger']) // reply-only channels the customer never used are not listed
    expect(thread.defaultChannel).toBe('messenger')
    expect(thread.customer).toMatchObject({ unlinked: true, displayName: 'Messenger user …SID1' })
  })

  it('outside the window the reply is blocked with a reason, in the state and in sendReply (nothing is queued)', async () => {
    const { customerId } = await threadWithInbound('instagram', 30, 'IGSID1')
    const thread = await getCustomerThread(db, customerId, null, NOW)
    const st = thread.channels.find((c) => c.channel === 'instagram')!
    expect(st).toMatchObject({ canReply: false, mode: 'blocked', windowOpen: false, reason: 'window_closed' })
    expect(thread.defaultChannel).toBe('instagram') // the composer shows the notice instead of hiding the thread
    const err = await sendReply(env, db, { customerId, channel: 'instagram', userId: AGENT, body: replyBody.parse({ text: 'Sorry for the delay' }), now: NOW }).catch((e) => e)
    expect(err).toBeInstanceOf(InboxError)
    expect(err).toMatchObject({ status: 422, code: 'channel_blocked', details: { reason: 'window_closed' } })
    expect(String(err.message)).toMatch(/more than 24 hours ago/)
    expect(db.rows('messages')).toHaveLength(0)
  })

  it('a customer who never wrote on the channel cannot be messaged there (reply-only)', async () => {
    const [c] = await db.insert<{ id: string }>('customers', { name: 'Ayesha', language: 'English', merged_into: null })
    await expect(sendReply(env, db, { customerId: c!.id, channel: 'instagram', userId: AGENT, body: replyBody.parse({ text: 'hi' }), now: NOW })).rejects.toMatchObject({ status: 422 })
    expect(db.rows('messages')).toHaveLength(0)
  })

  it('an open window: the reply goes through enqueueMessage as a transactional service_reply to the sender id, with a linked conversation message', async () => {
    const { customerId } = await threadWithInbound('messenger', 1)
    const r = await sendReply(env, db, { customerId, channel: 'messenger', userId: AGENT, body: replyBody.parse({ text: 'Yes, in stock!', clientMessageId: 'client-1234' }), now: NOW })
    expect(r).toMatchObject({ channel: 'messenger', status: 'queued' })
    expect(db.rows('messages')).toEqual([expect.objectContaining({ channel: 'messenger', purpose: 'transactional', purpose_tag: 'service_reply', to_address: 'PSID1', status: 'queued', payload: { text: 'Yes, in stock!' } })])
    expect(db.rows('conversation_messages').at(-1)).toMatchObject({ direction: 'out', sender: 'agent', body: 'Yes, in stock!', message_id: r.messageId })
    // a double click is one message
    await expect(sendReply(env, db, { customerId, channel: 'messenger', userId: AGENT, body: replyBody.parse({ text: 'Yes, in stock!', clientMessageId: 'client-1234' }), now: NOW })).rejects.toMatchObject({ status: 409 })
  })

  it('the length limit of Instagram / Messenger is 1000 characters', async () => {
    const { customerId } = await threadWithInbound('messenger', 1)
    await expect(sendReply(env, db, { customerId, channel: 'messenger', userId: AGENT, body: replyBody.parse({ text: 'x'.repeat(1001) }), now: NOW })).rejects.toMatchObject({ status: 422 })
  })
})

// ---------------------------------------------------------------- sender + worker dispatch
describe('sender', () => {
  const fakeGraph = (status = 200, body: unknown = { recipient_id: 'PSID1', message_id: 'm_out_1' }) => vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status }))

  it('POSTs to /me/messages with the Page token, messaging_type RESPONSE and the recipient id', async () => {
    const fetch = fakeGraph()
    const r = await sendMetaText(env, 'messenger', 'PSID1', 'hello', { fetch })
    expect(r).toEqual({ ok: true, providerMessageId: 'm_out_1' })
    const [url, init] = fetch.mock.calls[0]!
    expect(url).toBe('https://graph.facebook.com/v21.0/me/messages')
    expect(init!.method).toBe('POST')
    expect((init!.headers as Record<string, string>).Authorization).toBe('Bearer meta-page-token')
    expect(JSON.parse(String(init!.body))).toEqual({ recipient: { id: 'PSID1' }, messaging_type: 'RESPONSE', message: { text: 'hello' } })
  })

  it('Instagram uses /<IG_BUSINESS_ACCOUNT_ID>/messages when set, /me/messages otherwise; graph version from WA_GRAPH_VERSION', () => {
    expect(sendUrl(env, 'instagram')).toBe('https://graph.facebook.com/v21.0/me/messages')
    expect(sendUrl(testEnv({ IG_BUSINESS_ACCOUNT_ID: '1784', WA_GRAPH_VERSION: 'v23.0' }), 'instagram')).toBe('https://graph.facebook.com/v23.0/1784/messages')
    expect(sendUrl(testEnv({ IG_BUSINESS_ACCOUNT_ID: '1784' }), 'messenger')).toBe('https://graph.facebook.com/v21.0/me/messages')
  })

  it('classifies Meta errors: outside window / token / permission = permanent, rate limit / 5xx = retriable', async () => {
    expect(classifyMetaError(10, 2018278, 400, 'outside of allowed window')).toMatchObject({ ok: false, retriable: false, permanent: 'policy' })
    expect(classifyMetaError(190, undefined, 400, 'token expired')).toMatchObject({ retriable: false })
    expect(classifyMetaError(613, undefined, 400, 'calls too frequent')).toMatchObject({ retriable: true })
    expect(classifyMetaError(undefined, undefined, 503, 'down')).toMatchObject({ retriable: true })
    const r = await sendMetaText(env, 'messenger', 'PSID1', 'x', { fetch: fakeGraph(400, { error: { code: 10, error_subcode: 2018278, message: 'This message is sent outside of allowed window.' } }) })
    expect(r).toMatchObject({ ok: false, retriable: false, permanent: 'policy' })
  })

  it('the worker dispatch has senders for instagram and messenger only (live chat has no provider)', () => {
    expect(Object.keys(REPLY_ONLY_SENDERS).sort()).toEqual(['instagram', 'messenger'])
  })

  describe('through the send pipeline (processSendJob)', () => {
    const ctl = { requeue: async () => undefined }
    let calls: Array<{ url: string; body: unknown }>
    beforeEach(() => {
      calls = []
      vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => { calls.push({ url: String(url), body: JSON.parse(String(init?.body ?? 'null')) }); return new Response(JSON.stringify({ recipient_id: 'x', message_id: 'm_out_9' }), { status: 200 }) }))
    })
    afterEach(() => vi.unstubAllGlobals())

    it('sends inside the window: gate allows (no consent needed), provider id recorded, status sent', async () => {
      const { customerId } = await threadWithInbound('messenger', 1, 'PSID1', new Date()) // the worker uses the real clock
      calls.length = 0 // (the name lookup of the new profile is not what is under test)
      const r = await sendReply(env, db, { customerId, channel: 'messenger', userId: AGENT, body: replyBody.parse({ text: 'On its way' }), now: new Date() })
      expect(await processSendJob(env, db, { messageId: r.messageId }, ctl)).toBe('sent')
      expect(calls).toHaveLength(1)
      expect(calls[0]).toMatchObject({ url: 'https://graph.facebook.com/v21.0/me/messages', body: { recipient: { id: 'PSID1' }, message: { text: 'On its way' } } })
      expect(db.rows('messages')[0]).toMatchObject({ status: 'sent', provider: 'messenger', provider_message_id: 'm_out_9' })
    })

    it('refuses at send time when the window closed while the message waited in the queue (no provider call)', async () => {
      const { customerId } = await threadWithInbound('instagram', 1, 'IGSID1', new Date())
      calls.length = 0
      const r = await sendReply(env, db, { customerId, channel: 'instagram', userId: AGENT, body: replyBody.parse({ text: 'late' }), now: new Date() })
      for (const c of db.rows('conversations')) c.last_inbound_at = new Date(Date.now() - 25 * 3_600_000).toISOString() // the queue held it for a day
      expect(await processSendJob(env, db, { messageId: r.messageId }, ctl)).toBe('failed')
      expect(calls).toHaveLength(0)
      expect(db.rows('messages')[0]).toMatchObject({ status: 'failed' })
      expect(String(db.rows('messages')[0]!.status_reason)).toMatch(/outside the 24-hour window/)
    })

    it('a marketing message can never go out on these channels (gate: no consent; sender: not a service reply)', async () => {
      const { customerId } = await threadWithInbound('messenger', 1, 'PSID1', new Date())
      calls.length = 0
      const { enqueueMessage } = await import('../core/send')
      const q = await enqueueMessage(env, db, { idempotencyKey: 'promo', customerId, channel: 'messenger' as never, purpose: 'marketing', payload: { text: 'SALE' }, toAddress: 'PSID1' })
      expect(await processSendJob(env, db, { messageId: q.id! }, ctl)).toBe('blocked')
      expect(calls).toHaveLength(0)
      expect(db.rows('messages').find((m) => m.idempotency_key === 'promo')).toMatchObject({ status: 'suppressed', status_reason: 'not_opted_in' })
      // and the sender itself refuses a non-service message even if the gate were bypassed
      const direct = await REPLY_ONLY_SENDERS.messenger!(env, db, { ...(db.rows('messages')[0] as Record<string, unknown>), purpose: 'transactional', purpose_tag: 'cod_confirm' } as never, NOW)
      expect(direct).toMatchObject({ ok: false, permanent: 'policy' })
    })
  })
})

describe('channel registry', () => {
  it('registers the three reply-only channels next to the existing ones; nothing marketing-related changed', () => {
    expect(INBOX_CHANNELS).toEqual(['whatsapp', 'sms', 'email', 'instagram', 'messenger', 'livechat'])
    expect([...REPLY_ONLY_CHANNELS]).toEqual(['instagram', 'messenger', 'livechat'])
    for (const id of REPLY_ONLY_CHANNELS) {
      expect(CHANNELS[id].canStart).toBe(false) // an agent can never start a thread
      expect(channelDef(id).identityType).toBe(`${id}_id`)
      expect(CHANNELS[id].composer.maxChars).toBe(1000)
      expect(CHANNELS[id].composer.templates).toBe(false)
    }
    expect(CHANNELS.instagram.windowHours).toBe(24)
    expect(CHANNELS.messenger.windowHours).toBe(24)
    expect(CHANNELS.livechat.windowHours).toBeNull()
    expect(channelDef('livechat').deliversWithoutQueue).toBe(true)
    expect(channelDef('whatsapp').identityType).toBeUndefined()
  })
  it('channelStates lists a reply-only channel only when the customer wrote on it', async () => {
    const [c] = await db.insert<{ id: string }>('customers', { name: 'A', phone_e164: '+923001234567', email: null, language: 'English', total_orders: 1, whatsapp_valid: true, merged_into: null })
    const states = await channelStates(db, c as never, [] as ConversationRow[], NOW)
    expect(states.map((s) => s.channel)).toEqual(['whatsapp', 'sms', 'email'])
  })
})
