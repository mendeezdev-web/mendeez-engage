// Website live chat -> the shared inbox. The visitor writes in the on-site widget (public endpoints under /api/v1/livechat); an agent answers in
// the dashboard. No provider is involved: an agent reply is stored as an outbound conversation message and the widget polls for it.
//
// The thread is keyed by the visitor's anonymous id (the same id the tracking script sends: visitors.anonymous_id), conversations.external_id.
// That id is the visitor's only credential for reading the thread back, so the read endpoint returns nothing but that one conversation's
// messages (no customer data, no agent names). Everything the visitor types is untrusted: tags are stripped, control characters removed,
// length limited. A phone or email typed in the pre-chat form is a CLAIM: it is matched through the same untrusted identify path as the
// tracking script (never edits an existing profile), and the visitor's earlier anonymous browsing is stitched to the customer.
import type { Db } from '../db/rest'
import { one } from '../db/rest'
import { mergeCustomers, resolveCustomer } from '../core/identity'
import { getSetting } from '../lib/settings'
import type { Env } from '../types'
import { CHANNELS } from './inbox-channels'
import { findIdentityCustomer, isStubCustomer, loadActiveCustomer, resolveIdentityCustomer } from './inbox-identity'
import { findOrCreateConversation, storeInbound, type ConversationRow } from './inbox-inbound'

export const LIVECHAT_MAX_CHARS: number = CHANNELS.livechat.composer.maxChars
export const LIVECHAT_MAX_NAME: number = 100
export const POLL_LIMIT = 100

const ON = ['true', '1', 'yes', 'on']
const OFF = ['false', '0', 'no', 'off']
/** What the server environment says: 'on' / 'off' forces the answer, null leaves it to the dashboard switch (Settings > Channels). */
export const liveChatEnvOverride = (env: Pick<Env, 'LIVECHAT_ENABLED'>): 'on' | 'off' | null => {
  const v = (env.LIVECHAT_ENABLED ?? '').trim().toLowerCase()
  return ON.includes(v) ? 'on' : OFF.includes(v) ? 'off' : null
}

/**
 * Is live chat on? LIVECHAT_ENABLED in the environment wins when it is set to true or false; otherwise the switch in
 * Settings > Channels decides (stored in settings.livechat). Off by default: no widget, and the public endpoints answer 404.
 */
export async function liveChatEnabled(env: Pick<Env, 'LIVECHAT_ENABLED'>, db: Db): Promise<boolean> {
  const o = liveChatEnvOverride(env)
  if (o) return o === 'on'
  return (await getSetting<{ enabled?: boolean }>(db, 'livechat', { enabled: false })).enabled === true
}

/**
 * Plain text from untrusted input: HTML tags and script / style blocks removed (repeatedly, so "<<b>script>" cannot reassemble), control and
 * bidi-override characters dropped, line breaks normalised, length limited. Entities are NOT decoded: the text is only ever shown as text.
 */
export function sanitizeChatText(raw: unknown, max = LIVECHAT_MAX_CHARS, multiline = true): string {
  let s = typeof raw === 'string' ? raw : ''
  for (let i = 0; i < 4; i++) {
    const next = s.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '').replace(/<\/?[a-z!][^>]*>/gi, '')
    if (next === s) break
    s = next
  }
  s = s
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, '')
  s = multiline ? s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n') : s.replace(/\s+/g, ' ')
  return s.trim().slice(0, max)
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const safeHttpUrl = (u: string | undefined): string | null => (u && /^https?:\/\//i.test(u) ? u.replace(/[\u0000-\u001F\u007F]/g, '').slice(0, 500) : null)

export interface LiveChatInput {
  anonymousId: string
  text: string
  /** Widget-generated id of this message: a retried request is stored once. */
  clientId?: string
  name?: string
  phone?: string
  email?: string
  pageUrl?: string
  userAgent?: string
}
export type LiveChatResult = { ok: true; at: string; duplicate: boolean; identified: boolean } | { ok: false; error: string }

export async function liveChatSend(db: Db, i: LiveChatInput, now = new Date()): Promise<LiveChatResult> {
  const text = sanitizeChatText(i.text)
  if (!text) return { ok: false, error: 'message is empty' }
  const anon = i.anonymousId
  const name = sanitizeChatText(i.name, LIVECHAT_MAX_NAME, false) || null
  const email = i.email && EMAIL.test(i.email.trim()) ? i.email.trim().slice(0, 320) : null
  const phone = i.phone?.trim().slice(0, 40) || null

  await db.insert('visitors', { anonymous_id: anon, user_agent: (i.userAgent ?? '').slice(0, 300), first_source: { referrer: null } }, { onConflict: 'anonymous_id', ignoreDuplicates: true }).catch(() => undefined)
  const visitor = await one<{ customer_id: string | null }>(db, 'visitors', { anonymous_id: anon })
  const byIdentity = await findIdentityCustomer(db, 'livechat_id', anon)
  let customer = byIdentity ?? (visitor?.customer_id ? await loadActiveCustomer(db, visitor.customer_id) : null)
  let identified = !!customer && !isStubCustomer(customer)

  // the pre-chat form: a phone / email links this chat to the customer's one profile (a profile that is already known is never re-pointed by a claim)
  if ((phone || email) && !(customer && !isStubCustomer(customer))) {
    const claimed = await resolveCustomer(db, { phone, email, name, anonymousId: anon, source: 'livechat' }, { untrusted: true })
    if (claimed) {
      if (claimed.created) await db.insert('activity_log', { user_id: null, action: 'create', entity_type: 'customer', entity_id: claimed.customer.id, detail: { source: 'livechat', reason: 'first inbound live chat message', actor: 'system' }, ai_generated: false, ai_prompt: null })
      if (customer && customer.id !== claimed.customer.id) await mergeCustomers(db, claimed.customer.id, customer.id, null, 'live chat visitor identified by phone / email')
      customer = claimed.customer
      identified = true
      await db.insert('customer_identities', { customer_id: customer.id, type: 'livechat_id', value: anon, source: 'livechat' }, { onConflict: 'type,value', ignoreDuplicates: true })
    }
  }
  if (!customer) customer = (await resolveIdentityCustomer(db, 'livechat_id', anon, { name, source: 'livechat', channelLabel: CHANNELS.livechat.label }))!.customer
  else if (!customer.name && name) customer = (await db.update<typeof customer>('customers', { id: customer.id }, { name }))[0] ?? customer
  if (visitor?.customer_id !== customer.id) await db.rpc('stitch_visitor', { p_anonymous: anon, p_customer: customer.id }).catch(() => undefined)

  const convo = await findOrCreateConversation(db, customer.id, 'livechat', now, { inbound: true, externalId: anon, strictThread: true })
  const page = safeHttpUrl(i.pageUrl)
  const stored = await storeInbound(db, convo, {
    customerId: customer.id, text, at: now, providerMessageId: i.clientId ? `livechat:${anon}:${i.clientId.slice(0, 60)}` : null,
    media: page ? { type: 'text', page_url: page } : null,
  })
  return { ok: true, at: now.toISOString(), duplicate: stored === 'duplicate', identified }
}

export interface PublicChatMessage { id: string; from: 'visitor' | 'agent'; text: string; at: string; cid: string | null }

/**
 * What the widget may see: the messages of THIS visitor's newest conversation, as plain text. `since` = the `at` of the last message it has
 * (inclusive, and the widget de-duplicates by id: Postgres timestamps have microseconds, JavaScript milliseconds, so an exclusive bound could miss a message).
 */
export async function liveChatMessages(db: Db, anonymousId: string, since?: string | null): Promise<{ messages: PublicChatMessage[]; open: boolean }> {
  const conv = (await db.select<Pick<ConversationRow, 'id' | 'status'>>('conversations', { where: { channel: 'livechat', external_id: anonymousId }, columns: 'id,status', order: ['last_message_at', 'desc'], limit: 1 }))[0]
  if (!conv) return { messages: [], open: true }
  const sinceIso = since && !Number.isNaN(new Date(since).getTime()) ? new Date(since).toISOString() : null
  const rows = await db.select<{ id: string; direction: 'in' | 'out'; body: string | null; created_at: string; provider_message_id: string | null }>('conversation_messages', {
    where: { conversation_id: conv.id, ...(sinceIso ? { created_at: { gte: sinceIso } } : {}) },
    columns: 'id,direction,body,created_at,provider_message_id', order: ['created_at', sinceIso ? 'asc' : 'desc'], limit: POLL_LIMIT,
  })
  if (!sinceIso) rows.reverse()
  const prefix = `livechat:${anonymousId}:`
  return {
    open: conv.status !== 'closed',
    messages: rows.filter((r) => r.body).map((r) => ({
      id: r.id, from: r.direction === 'in' ? 'visitor' : 'agent', text: r.body!, at: r.created_at,
      cid: r.direction === 'in' && r.provider_message_id?.startsWith(prefix) ? r.provider_message_id.slice(prefix.length) : null,
    })),
  }
}

/** Agent reply on a live-chat conversation (called by sendReply): stored as an outbound message that the widget polls. */
export async function deliverLiveChatReply(db: Db, convo: ConversationRow, a: { text: string; userId: string | null; clientMessageId?: string; now: Date }): Promise<{ id: string } | null> {
  const body = sanitizeChatText(a.text)
  if (!body) return null
  const providerId = a.clientMessageId ? `livechat-out:${convo.id}:${a.clientMessageId}` : null
  if (providerId && (await db.select('conversation_messages', { where: { provider_message_id: providerId }, columns: 'id', limit: 1 })).length) return null
  const [row] = await db.insert<{ id: string }>('conversation_messages', { conversation_id: convo.id, direction: 'out', sender: 'agent', user_id: a.userId, body, provider_message_id: providerId, created_at: a.now.toISOString() })
  await db.update('conversations', { id: convo.id }, { last_message_at: a.now.toISOString(), unread: 0, ...(a.userId && !convo.assigned_to ? { assigned_to: a.userId } : {}) })
  return row!
}
