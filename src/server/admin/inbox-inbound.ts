// Inbound messages on SMS and email -> the shared inbox. WhatsApp has its own handler (src/app/api/_lib/handlers/whatsapp.ts).
//
// Identity: the sender is matched to ONE customer profile with the same resolver every other source uses (src/server/core/identity.ts):
// phone first (normalised to +92 3xx xxxxxxx), then email. A sender nobody knows gets a minimal profile (no consent rows = consent
// unknown = no marketing) and the creation is written to activity_log. There is one conversation per customer per channel, so a customer
// who writes on WhatsApp, SMS and email has three conversations that the inbox shows as one customer thread.
//
// Conversations carry external_id = the platform thread id (phone for SMS, lower-case address for email); since migration 0013 it is unique
// per channel while the conversation is open. Idempotency of inbound messages: conversation_messages.provider_message_id (partial unique
// index, so it is checked with a select + catching the unique violation: PostgREST cannot ON CONFLICT a partial index).
import { isUniqueViolation, type Db } from '../db/rest'
import { resolveCustomer } from '../core/identity'
import { CHANNELS, type InboxChannel } from './inbox-channels'

export type { InboxChannel }

export interface ConversationRow {
  id: string
  customer_id: string | null
  channel: InboxChannel | 'push' | 'popup'
  wa_phone: string | null
  /** Platform thread id (phone, lower-case email, ...): unique per channel while the conversation is not closed (migration 0013). */
  external_id: string | null
  status: 'open' | 'bot' | 'closed'
  assigned_to: string | null
  tags: string[]
  campaign_id: string | null
  last_message_at: string
  last_inbound_at: string | null
  unread: number
  created_at: string
}

/** The customer's current (not closed) conversation on a channel. */
export async function findOpenConversation(db: Db, customerId: string, channel: InboxChannel): Promise<ConversationRow | null> {
  const rows = await db.select<ConversationRow>('conversations', { where: { customer_id: customerId, channel, status: { neq: 'closed' } }, order: ['last_message_at', 'desc'], limit: 1 })
  return rows[0] ?? null
}

/**
 * Find the open conversation of this customer on this channel or start one. A conversation of that thread (channel + external id)
 * that has no customer yet is adopted. `externalId` defaults to the thread key of the customer's address on the channel.
 */
export async function findOrCreateConversation(db: Db, customerId: string, channel: InboxChannel, at: Date, opts: { inbound?: boolean; externalId?: string | null; strictThread?: boolean } = {}): Promise<ConversationRow> {
  // strictThread (Instagram, Messenger, live chat): the thread IS (channel, external id), so a customer with two browsers or two accounts gets two conversations
  const open = opts.strictThread && opts.externalId
    ? (await db.select<ConversationRow>('conversations', { where: { channel, external_id: opts.externalId, status: { neq: 'closed' } }, limit: 1 }))[0] ?? null
    : await findOpenConversation(db, customerId, channel)
  if (open) return open
  const row = {
    customer_id: customerId, channel, external_id: opts.externalId ?? null, status: 'open', last_message_at: at.toISOString(),
    last_inbound_at: opts.inbound ? at.toISOString() : null, unread: 0,
  }
  try {
    return (await db.insert<ConversationRow>('conversations', row))[0]!
  } catch (e) {
    // a concurrent webhook created the thread first (unique open conversation per channel + external id)
    if (!isUniqueViolation(e) || !opts.externalId) throw e
    const rows = await db.select<ConversationRow>('conversations', { where: { channel, external_id: opts.externalId, status: { neq: 'closed' } }, limit: 1 })
    if (rows[0]) return rows[0]
    throw e
  }
}

export interface InboundInput {
  channel: 'sms' | 'email'
  phone?: string | null
  email?: string | null
  name?: string | null
  text: string | null
  subject?: string | null
  /** Provider id of the inbound message: ignores redeliveries (conversation_messages.provider_message_id, unique when set). */
  externalId: string | null
  at: Date
  /** false for STOP / START keywords: they are shown in the thread but do not count as unread work. */
  countUnread?: boolean
  /** false: only attach to a customer we already know (a STOP from a stranger must not create a profile). */
  allowCreate?: boolean
  source: string
}

export interface InboundResult { customerId: string; conversationId: string; createdCustomer: boolean; duplicate: boolean }

export async function recordInboundMessage(db: Db, i: InboundInput): Promise<InboundResult | null> {
  const res = await resolveCustomer(db, { phone: i.phone ?? null, email: i.email ?? null, name: i.name ?? null, source: i.source }, { create: i.allowCreate ?? true })
  if (!res) return null
  if (res.created) {
    await db.insert('activity_log', { user_id: null, action: 'create', entity_type: 'customer', entity_id: res.customer.id, detail: { source: i.source, reason: `first inbound ${i.channel} message`, actor: 'system' }, ai_generated: false, ai_prompt: null })
  }
  const address = CHANNELS[i.channel].addressOf(res.customer)
  const convo = await findOrCreateConversation(db, res.customer.id, i.channel, i.at, { inbound: true, externalId: address ? CHANNELS[i.channel].threadKey(address) : null })
  const stored = await storeInbound(db, convo, {
    customerId: res.customer.id, text: i.text, providerMessageId: i.externalId, at: i.at, countUnread: i.countUnread,
    media: i.channel === 'email' ? { type: 'email', subject: i.subject ?? null } : null,
  })
  return { customerId: res.customer.id, conversationId: convo.id, createdCustomer: res.created, duplicate: stored === 'duplicate' }
}

/**
 * Append one customer message to a conversation (shared by SMS, email, Instagram, Messenger and live chat): ignores a redelivery
 * (conversation_messages.provider_message_id is unique when set), then bumps last message / last inbound / unread and adopts an orphan thread.
 */
export async function storeInbound(db: Db, convo: ConversationRow, a: { customerId: string; text: string | null; providerMessageId: string | null; at: Date; media?: Record<string, unknown> | null; countUnread?: boolean }): Promise<'stored' | 'duplicate'> {
  if (a.providerMessageId && (await db.select('conversation_messages', { where: { provider_message_id: a.providerMessageId }, columns: 'id', limit: 1 })).length) return 'duplicate'
  try {
    await db.insert('conversation_messages', {
      conversation_id: convo.id, direction: 'in', sender: 'customer', body: a.text, provider_message_id: a.providerMessageId,
      media: a.media ?? null, created_at: a.at.toISOString(),
    })
  } catch (e) {
    if (isUniqueViolation(e)) return 'duplicate' // redelivery raced us
    throw e
  }
  await db.update('conversations', { id: convo.id }, {
    last_message_at: a.at.toISOString(), last_inbound_at: a.at.toISOString(), unread: convo.unread + (a.countUnread === false ? 0 : 1),
    ...(convo.customer_id ? {} : { customer_id: a.customerId }),
  })
  return 'stored'
}

// ---------------------------------------------------------------- email helpers

/** `"Name" <a@b.com>` | `a@b.com` -> { name, email }. */
export function parseAddress(raw: string | null | undefined): { name: string | null; email: string | null } {
  const s = (raw ?? '').trim()
  const m = /^(.*?)<([^<>]+)>\s*$/.exec(s)
  const email = (m ? m[2]! : s).trim().toLowerCase()
  const name = m ? m[1]!.trim().replace(/^"|"$/g, '').trim() : ''
  return { name: name || null, email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null }
}

export function stripHtml(html: string): string {
  return html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>|<\/p>|<\/div>|<\/tr>|<\/li>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

/** Keep the new text of an email reply: cut at the quoted history ("On ... wrote:", "-----Original Message-----", "> ..."). */
export function stripQuotedReply(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const cut = lines.findIndex((l, i) => /^On .{5,}wrote:\s*$/i.test(l.trim()) || /^-{2,}\s*Original Message\s*-{2,}$/i.test(l.trim()) || (/^>/.test(l) && i > 0 && lines.slice(i).every((x) => !x.trim() || x.startsWith('>'))))
  return (cut >= 0 ? lines.slice(0, cut) : lines).join('\n').trim()
}

function decodeBody(body: string, encoding: string): string {
  const e = encoding.toLowerCase()
  if (e === 'base64') return Buffer.from(body.replace(/\s+/g, ''), 'base64').toString('utf8')
  if (e === 'quoted-printable') {
    const unfolded = body.replace(/=\r?\n/g, '')
    const bytes: number[] = []
    for (let i = 0; i < unfolded.length; i++) {
      if (unfolded[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(unfolded.slice(i + 1, i + 3))) { bytes.push(parseInt(unfolded.slice(i + 1, i + 3), 16)); i += 2 } else bytes.push(...Buffer.from(unfolded[i]!, 'utf8'))
    }
    return Buffer.from(bytes).toString('utf8')
  }
  return body
}

function splitHeaders(part: string): { headers: Record<string, string>; body: string } {
  const m = /\r?\n\r?\n/.exec(part)
  const head = m ? part.slice(0, m.index) : part
  const body = m ? part.slice(m.index + m[0].length) : ''
  const headers: Record<string, string> = {}
  for (const line of head.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const i = line.indexOf(':')
    if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim()
  }
  return { headers, body }
}

/** Best-effort plain text of a raw MIME message (what SES delivers through SNS). Prefers text/plain, falls back to stripped text/html. */
export function textFromMime(raw: string, depth = 0): string | null {
  if (depth > 4) return null
  const { headers, body } = splitHeaders(raw)
  const type = (headers['content-type'] ?? 'text/plain').toLowerCase()
  if (type.startsWith('multipart/')) {
    const boundary = /boundary="?([^";]+)"?/i.exec(headers['content-type'] ?? '')?.[1]
    if (!boundary) return null
    const parts = body.split(`--${boundary}`).slice(1).filter((p) => !p.startsWith('--')).map((p) => p.replace(/^\r?\n/, ''))
    const texts = parts.map((p) => ({ type: (splitHeaders(p).headers['content-type'] ?? 'text/plain').toLowerCase(), text: textFromMime(p, depth + 1) }))
    return texts.find((t) => t.type.startsWith('text/plain') && t.text)?.text ?? texts.find((t) => t.text)?.text ?? null
  }
  if (!type.startsWith('text/')) return null
  const decoded = decodeBody(body, headers['content-transfer-encoding'] ?? '7bit')
  return (type.startsWith('text/html') ? stripHtml(decoded) : decoded).trim() || null
}

/** The most inbox text we keep for one message. */
export const MAX_INBOUND_TEXT = 20_000
export const clipInbound = (s: string | null | undefined): string | null => {
  const t = (s ?? '').trim()
  return t ? t.slice(0, MAX_INBOUND_TEXT) : null
}
