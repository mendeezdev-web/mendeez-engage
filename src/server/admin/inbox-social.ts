// Instagram DMs and Facebook Messenger -> the shared inbox (Meta Messenger Platform webhook: /api/webhooks/meta-social).
//
// object 'page' = Messenger, object 'instagram' = Instagram. Text, attachments, postbacks and quick replies become inbound messages; our own
// echoes, reactions and deletions are ignored; delivery / read receipts move the status of the replies we sent (forward only).
// The sender is a customer known by customer_identities (instagram_id / messenger_id = the sender id). One conversation per sender per channel
// (external_id = sender id). Idempotent: conversation_messages.provider_message_id = "<channel>:<mid>" is unique, so Meta's redeliveries do nothing.
import { one, type Db } from '../db/rest'
import { STATUS_RANK } from '../core/send'
import { safeEqual, verifyMetaSignature } from '../lib/crypto'
import { fetchMetaProfileName, type MetaDeps, type MetaSocialChannel } from '../providers/meta-social'
import type { Env, MessageRow } from '../types'
import { CHANNELS } from './inbox-channels'
import { resolveIdentityCustomer } from './inbox-identity'
import { clipInbound, findOrCreateConversation, storeInbound } from './inbox-inbound'

// ---------------------------------------------------------------- authentication (pure, unit tested)
/** META_APP_SECRET, else WA_APP_SECRET (the WhatsApp and Messenger products are often in the same Meta app). */
export const metaAppSecret = (env: Pick<Env, 'META_APP_SECRET' | 'WA_APP_SECRET'>): string => env.META_APP_SECRET || env.WA_APP_SECRET || ''

/** X-Hub-Signature-256 = "sha256=" + hex(HMAC-SHA256(app secret, raw body)), compared in constant time. No secret configured = nothing is accepted. */
export const verifyMetaSocialSignature = (env: Pick<Env, 'META_APP_SECRET' | 'WA_APP_SECRET'>, raw: string, header: string | null | undefined): Promise<boolean> =>
  verifyMetaSignature(metaAppSecret(env), raw, header)

/** GET handshake: hub.mode=subscribe and hub.verify_token = META_SOCIAL_VERIFY_TOKEN (constant time; an unset token never verifies). */
export function verifyMetaHandshake(env: Pick<Env, 'META_SOCIAL_VERIFY_TOKEN'>, q: URLSearchParams): string | null {
  const token = env.META_SOCIAL_VERIFY_TOKEN
  return q.get('hub.mode') === 'subscribe' && !!token && safeEqual(q.get('hub.verify_token') ?? '', token) ? q.get('hub.challenge') ?? '' : null
}

// ---------------------------------------------------------------- payload parsing (pure, unit tested)
interface MetaAttachment { type?: string; payload?: { url?: string; sticker_id?: number | string }; url?: string }
interface MetaMessaging {
  sender?: { id?: string }
  recipient?: { id?: string }
  timestamp?: number
  message?: { mid?: string; text?: string; is_echo?: boolean; is_deleted?: boolean; is_unsupported?: boolean; attachments?: MetaAttachment[]; quick_reply?: { payload?: string }; reply_to?: { story?: { url?: string } } }
  postback?: { mid?: string; title?: string; payload?: string }
  delivery?: { mids?: string[]; watermark?: number }
  read?: { mid?: string; watermark?: number }
  reaction?: unknown
}
export interface MetaSocialPayload { object?: string; entry?: Array<{ id?: string; time?: number; messaging?: MetaMessaging[] }> }

export interface SocialMedia { type: string; url: string | null }
export type SocialEvent =
  | { kind: 'message'; channel: MetaSocialChannel; senderId: string; mid: string; text: string | null; media: SocialMedia[]; at: Date }
  | { kind: 'delivery'; channel: MetaSocialChannel; userId: string; mids: string[]; at: Date }
  | { kind: 'read'; channel: MetaSocialChannel; userId: string; mid: string | null; watermark: number | null; at: Date }

const CHANNEL_OF_OBJECT: Record<string, MetaSocialChannel> = { page: 'messenger', instagram: 'instagram' }
const safeUrl = (u: unknown): string | null => (typeof u === 'string' && /^https?:\/\//i.test(u) ? u.slice(0, 2000) : null)

export function parseMetaSocial(body: MetaSocialPayload): SocialEvent[] {
  const channel = body.object ? CHANNEL_OF_OBJECT[body.object] : undefined
  if (!channel) return []
  const out: SocialEvent[] = []
  for (const entry of body.entry ?? []) {
    for (const m of entry.messaging ?? []) {
      const sender = m.sender?.id ? String(m.sender.id) : null
      if (!sender || sender === String(entry.id ?? '')) continue // the page / account talking to itself
      const at = new Date(Number.isFinite(m.timestamp) && m.timestamp ? m.timestamp : entry.time ?? Date.now())
      if (m.delivery) { out.push({ kind: 'delivery', channel, userId: sender, mids: (m.delivery.mids ?? []).map(String), at }); continue }
      if (m.read) { out.push({ kind: 'read', channel, userId: sender, mid: m.read.mid ? String(m.read.mid) : null, watermark: typeof m.read.watermark === 'number' ? m.read.watermark : null, at }); continue }
      if (m.reaction) continue
      if (m.postback) {
        const text = (m.postback.title || m.postback.payload || '').trim()
        if (!text) continue
        out.push({ kind: 'message', channel, senderId: sender, mid: m.postback.mid ? String(m.postback.mid) : `postback:${sender}:${m.timestamp ?? ''}:${m.postback.payload ?? ''}`, text, media: [], at })
        continue
      }
      const msg = m.message
      if (!msg || msg.is_echo || msg.is_deleted) continue // our own sends come back as echoes
      const media: SocialMedia[] = (msg.attachments ?? []).map((a) => ({ type: String(a.type ?? 'file').slice(0, 30), url: safeUrl(a.payload?.url ?? a.url) }))
      const story = safeUrl(msg.reply_to?.story?.url)
      if (story) media.push({ type: 'story_reply', url: story })
      const text = (msg.text ?? msg.quick_reply?.payload ?? '').trim() || null
      if (!text && !media.length && !msg.is_unsupported) continue
      if (!text && !media.length) media.push({ type: 'unsupported', url: null })
      out.push({ kind: 'message', channel, senderId: sender, mid: msg.mid ? String(msg.mid) : `nomid:${sender}:${m.timestamp ?? ''}`, text, media, at })
    }
  }
  return out
}

// ---------------------------------------------------------------- processing
export interface SocialResult { messages: number; duplicates: number; receipts: number }

export async function handleMetaSocialPayload(env: Env, db: Db, body: MetaSocialPayload, deps?: MetaDeps): Promise<SocialResult> {
  const result: SocialResult = { messages: 0, duplicates: 0, receipts: 0 }
  for (const ev of parseMetaSocial(body)) {
    if (ev.kind === 'message') {
      if (await recordSocialMessage(env, db, ev, deps)) result.messages++
      else result.duplicates++
    } else result.receipts += await applyReceipts(db, ev)
  }
  return result
}

/** true = stored, false = a redelivery. */
export async function recordSocialMessage(env: Env, db: Db, ev: Extract<SocialEvent, { kind: 'message' }>, deps?: MetaDeps): Promise<boolean> {
  const def = CHANNELS[ev.channel]
  const providerMessageId = `${ev.channel}:${ev.mid}`
  // a redelivery must not create a customer, a conversation or a Graph call
  if ((await db.select('conversation_messages', { where: { provider_message_id: providerMessageId }, columns: 'id', limit: 1 })).length) return false
  const res = await resolveIdentityCustomer(db, def.identityType, ev.senderId, { source: ev.channel, channelLabel: def.label, lookupName: () => fetchMetaProfileName(env, ev.channel, ev.senderId, deps) })
  const customer = res!.customer
  const convo = await findOrCreateConversation(db, customer.id, ev.channel, ev.at, { inbound: true, externalId: def.threadKey(ev.senderId), strictThread: true })
  const media = ev.media.length ? { type: ev.media[0]!.type, url: ev.media[0]!.url, attachments: ev.media } : null
  return (await storeInbound(db, convo, { customerId: customer.id, text: clipInbound(ev.text), providerMessageId, at: ev.at, media })) === 'stored'
}

/** Status only moves forward (a late "delivered" must not undo "read"). No triggers or journeys: these are customer-service replies. */
async function markStatus(db: Db, msg: Pick<MessageRow, 'id' | 'status'>, status: 'delivered' | 'read', at: Date): Promise<boolean> {
  if ((STATUS_RANK[status] ?? 0) <= (STATUS_RANK[msg.status] ?? 0)) return false
  await db.update('messages', { id: msg.id }, { status, [status === 'read' ? 'read_at' : 'delivered_at']: at.toISOString() })
  return true
}

async function applyReceipts(db: Db, ev: Exclude<SocialEvent, { kind: 'message' }>): Promise<number> {
  let n = 0
  const status = ev.kind === 'read' ? 'read' : 'delivered'
  const mids = ev.kind === 'delivery' ? ev.mids : ev.mid ? [ev.mid] : []
  for (const mid of mids) {
    const msg = await one<MessageRow>(db, 'messages', { channel: ev.channel as never, provider_message_id: mid })
    if (msg && (await markStatus(db, msg, status, ev.at))) n++
  }
  // Messenger read receipts carry a watermark: everything sent to this person up to then is read
  if (ev.kind === 'read' && ev.watermark) {
    const sent = await db.select<MessageRow>('messages', { where: { channel: ev.channel as never, to_address: ev.userId, status: { in: ['sent', 'delivered'] }, sent_at: { lte: new Date(ev.watermark).toISOString() } }, limit: 200 })
    for (const msg of sent) if (await markStatus(db, msg, 'read', ev.at)) n++
  }
  return n
}
