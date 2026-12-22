// Shared inbox, omnichannel and customer-centric: every conversation of one customer (WhatsApp, SMS, email, ...) is shown as ONE thread.
//
// Reads: customer list (one row per customer), merged timeline (conversation messages in/out PLUS the campaign / journey / COD / automated
// messages we sent), flat conversation list. Writes: reply, assign, status, tags, read, handover.
// Every reply goes through enqueueMessage -> the one send gate (suppression, WhatsApp validity, ...) -> provider; this module never calls a provider.
// Channel behaviour (labels, 24-hour window, composer fields, payload shape) comes from the registry in ./inbox-channels.ts.
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Db } from '../db/rest'
import { one } from '../db/rest'
import type { Channel, Env, CustomerRow } from '../types'
import { enqueueMessage } from '../core/send'
import { serviceWindowOpen } from '../core/gate'
import { getConsent, isSuppressed, type ConsentStatus } from '../core/consent'
import { smsInfo } from '../lib/sms'
import { CHANNELS, INBOX_CHANNELS, InboxError, channelDef, isInboxChannel, type InboxChannel } from './inbox-channels'
import { findOrCreateConversation, type ConversationRow } from './inbox-inbound'
import { deliverLiveChatReply } from './inbox-livechat'

export { InboxError, INBOX_CHANNELS }
export type { InboxChannel }

const MAX_CONVERSATIONS = 2000
const PAGE_MAX = 100
const TIMELINE_MAX = 400
export const SMS_MAX_PARTS = 10
const channelSchema = z.custom<InboxChannel>(isInboxChannel, 'unknown channel')

// ---------------------------------------------------------------- schemas
const bool = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1')
const statusList = z.string().transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean)).pipe(z.array(z.enum(['open', 'bot', 'closed'])).min(1).max(3))
export const listQuery = z.object({
  channel: channelSchema.optional(),
  /** comma separated: open,bot,closed */
  status: statusList.optional(),
  /** 'me' | 'none' | a user uuid */
  assignee: z.union([z.enum(['me', 'none']), z.guid()]).optional(),
  unread: bool.optional(),
  tag: z.string().trim().min(1).max(40).optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(PAGE_MAX).default(30),
})
export type ListQuery = z.infer<typeof listQuery>

const tagsSchema = z.array(z.string().trim().min(1).max(40)).max(20).transform((t) => [...new Set(t)])
export const patchBody = z.object({
  assignedTo: z.guid().nullable().optional(),
  status: z.enum(['open', 'closed']).optional(),
  tags: tagsSchema.optional(),
}).refine((b) => b.assignedTo !== undefined || b.status !== undefined || b.tags !== undefined, { message: 'nothing to change' })
export type PatchBody = z.infer<typeof patchBody>

export const replyBody = z.object({
  /** Needed on /customers/[id]/reply; /conversations/[id]/reply uses the conversation's channel. */
  channel: channelSchema.optional(),
  text: z.string().max(10_000).optional(),
  /** Channels whose composer has a subject (email). */
  subject: z.string().trim().max(200).optional(),
  /** Channels with a service window (WhatsApp), outside it: an approved template and its body variables in order. */
  template: z.object({ id: z.guid(), params: z.array(z.string().max(1000)).max(20).default([]) }).optional(),
  /** Client-generated id: a double click or a retried request does not send twice. */
  clientMessageId: z.string().trim().min(8).max(80).optional(),
})
export type ReplyBody = z.infer<typeof replyBody>

// ---------------------------------------------------------------- shapes
export type Delivery = 'queued' | 'sent' | 'delivered' | 'read' | 'failed' | 'blocked'
export interface TimelineItem {
  id: string
  at: string
  channel: string
  direction: 'in' | 'out'
  source: { type: 'customer' | 'agent' | 'bot' | 'campaign' | 'journey' | 'cod' | 'automated'; label: string }
  text: string
  subject: string | null
  /** Outbound only. */
  status: Delivery | null
  statusReason: string | null
  conversationId: string | null
  kind: 'text' | 'template' | 'button' | 'email' | 'push'
  /** Files the customer sent (Instagram / Messenger): type and the platform's link (expires after a while). */
  attachments: Array<{ type: string; url: string | null }>
}

export interface ChannelState {
  channel: InboxChannel
  label: string
  address: string | null
  consent: ConsentStatus
  conversationId: string | null
  conversationStatus: ConversationRow['status'] | null
  unread: number
  lastInboundAt: string | null
  canReply: boolean
  /** text: free-form; template: outside the channel's service window (approved template only); blocked: cannot send. */
  mode: 'text' | 'template' | 'blocked'
  /** null = the channel has no service window. */
  windowOpen: boolean | null
  windowClosesAt: string | null
  reason: 'no_address' | 'suppressed' | 'unreachable' | 'no_consent' | 'window_closed' | null
  /** The customer writes first (Instagram, Messenger, live chat): no marketing consent exists or is needed. */
  replyOnly: boolean
  composer: { subject: boolean; maxChars: number; counter: 'sms' | null; templates: boolean }
}

const statusOf = (rows: Array<{ status: ConversationRow['status'] }>): ConversationRow['status'] =>
  rows.some((r) => r.status === 'open') ? 'open' : rows.some((r) => r.status === 'bot') ? 'bot' : 'closed'

const chunk = <T,>(a: T[], n = 80): T[][] => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n))
const uniq = <T,>(a: T[]): T[] => [...new Set(a)]
const emptyCounts = (): Record<string, number> => Object.fromEntries(INBOX_CHANNELS.map((c) => [c, 0]))
const threadOf = (c: Pick<ConversationRow, 'external_id' | 'wa_phone'>) => c.external_id ?? c.wa_phone
/** A sender we only know by platform id: "Instagram user …4821", "Website visitor …a1b2". */
const anonName = (c: Pick<ConversationRow, 'channel' | 'external_id' | 'wa_phone'>): string => {
  const t = threadOf(c)
  const label = isInboxChannel(c.channel) ? channelDef(c.channel).anonLabel : undefined
  return label && t ? `${label} …${t.slice(-4)}` : t ?? 'Unknown sender'
}
/** No phone and no email: the thread cannot be matched to the store profile yet ("Unlinked" in the inbox). */
const isUnlinked = (c: Pick<CustomerRow, 'phone_e164' | 'email'> | undefined): boolean => !c || (!c.phone_e164 && !c.email)

async function selectIn<T>(db: Db, table: string, col: string, ids: string[], columns?: string): Promise<T[]> {
  const out: T[] = []
  for (const c of chunk(uniq(ids))) out.push(...(await db.select<T>(table, { where: { [col]: { in: c } }, columns, limit: 1000 })))
  return out
}

// ---------------------------------------------------------------- conversations (flat)
async function searchConversationIds(db: Db, raw: string): Promise<string[]> {
  const term = raw.replace(/[%*_,()]/g, ' ').trim()
  if (!term) return []
  const like = `%${term}%`
  const customerIds = uniq((await Promise.all(['name', 'phone_e164', 'email'].map((col) => db.select<{ id: string }>('customers', { where: { [col]: { like }, merged_into: null }, columns: 'id', limit: 200 })))).flat().map((c) => c.id))
  const [byCustomer, byThread, byBody] = await Promise.all([
    customerIds.length ? selectIn<{ id: string }>(db, 'conversations', 'customer_id', customerIds, 'id') : [],
    db.select<{ id: string }>('conversations', { where: { external_id: { like } }, columns: 'id', limit: 200 }),
    db.select<{ conversation_id: string }>('conversation_messages', { where: { body: { like } }, columns: 'conversation_id', limit: 300 }),
  ])
  return uniq([...byCustomer.map((c) => c.id), ...byThread.map((c) => c.id), ...byBody.map((m) => m.conversation_id)])
}

/** Conversations that match the filters, newest activity first (capped: the inbox is an operational queue, not an archive). */
export async function queryConversations(db: Db, f: Partial<ListQuery>, me: string | null): Promise<ConversationRow[]> {
  const where: Record<string, unknown> = { channel: f.channel ?? { in: [...INBOX_CHANNELS] } }
  if (f.status?.length) where.status = { in: f.status }
  if (f.unread) where.unread = { gt: 0 }
  if (f.assignee === 'none') where.assigned_to = null
  else if (f.assignee === 'me') { if (!me) return []; where.assigned_to = me } else if (f.assignee) where.assigned_to = f.assignee
  let rows: ConversationRow[]
  if (f.q) {
    const ids = await searchConversationIds(db, f.q)
    if (!ids.length) return []
    rows = []
    for (const c of chunk(ids)) rows.push(...(await db.select<ConversationRow>('conversations', { where: { ...where, id: { in: c } } as never, limit: 500 })))
  } else {
    rows = await db.select<ConversationRow>('conversations', { where: where as never, order: ['last_message_at', 'desc'], limit: MAX_CONVERSATIONS })
  }
  return rows.filter((r) => !f.tag || (r.tags ?? []).includes(f.tag)).sort((a, b) => b.last_message_at.localeCompare(a.last_message_at))
}

interface LastMsg { conversation_id: string; direction: 'in' | 'out'; body: string | null; media: { subject?: string | null; type?: string } | null; created_at: string }

async function lastMessages(db: Db, convIds: string[]): Promise<Map<string, LastMsg>> {
  const out = new Map<string, LastMsg>()
  for (const c of chunk(convIds, 30)) {
    const rows = await db.select<LastMsg>('conversation_messages', { where: { conversation_id: { in: c } }, columns: 'conversation_id,direction,body,media,created_at', order: ['created_at', 'desc'], limit: Math.min(1000, c.length * 8) })
    for (const r of rows) if (!out.has(r.conversation_id)) out.set(r.conversation_id, r)
  }
  return out
}

const clip = (s: string | null | undefined, n = 120) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

export interface CustomerRowOut {
  key: string
  customerId: string | null
  name: string
  phone: string | null
  email: string | null
  channels: Array<{ channel: string; conversationId: string; status: ConversationRow['status']; unread: number; lastMessageAt: string }>
  lastChannel: string
  lastMessageAt: string
  preview: { text: string; direction: 'in' | 'out' | null }
  unread: number
  unreadByChannel: Record<string, number>
  status: ConversationRow['status']
  assignedTo: string | null
  tags: string[]
  /** WhatsApp service window; null when the customer has no WhatsApp conversation. */
  whatsappWindowOpen: boolean | null
  /** No phone and no email on the profile: an Instagram / Messenger / live-chat contact that is not linked to a store customer yet. */
  unlinked: boolean
}

export async function listCustomers(db: Db, f: Partial<ListQuery>, me: string | null, now = new Date()) {
  const page = f.page ?? 1
  const pageSize = f.pageSize ?? 30
  const convs = await queryConversations(db, f, me)
  const groups = new Map<string, ConversationRow[]>()
  for (const c of convs) {
    const key = c.customer_id ?? `conversation:${c.id}`
    groups.set(key, [...(groups.get(key) ?? []), c])
  }
  const keys = [...groups.keys()]
  const slice = keys.slice((page - 1) * pageSize, page * pageSize)
  const customers = await selectIn<CustomerRow>(db, 'customers', 'id', slice.filter((k) => !k.startsWith('conversation:')), 'id,name,phone_e164,email')
  const byId = new Map(customers.map((c) => [c.id, c]))
  const last = await lastMessages(db, slice.flatMap((k) => groups.get(k)!.map((c) => c.id)))

  const rows: CustomerRowOut[] = slice.map((key) => {
    const cs = groups.get(key)!
    const newest = cs[0]!
    const cust = newest.customer_id ? byId.get(newest.customer_id) : undefined
    const lm = last.get(newest.id)
    const unreadByChannel = emptyCounts()
    for (const c of cs) unreadByChannel[c.channel] = (unreadByChannel[c.channel] ?? 0) + c.unread
    const wa = cs.find((c) => c.channel === 'whatsapp')
    return {
      key, customerId: newest.customer_id,
      name: cust?.name || cust?.phone_e164 || cust?.email || anonName(newest),
      phone: cust?.phone_e164 ?? null, email: cust?.email ?? null,
      channels: cs.map((c) => ({ channel: c.channel, conversationId: c.id, status: c.status, unread: c.unread, lastMessageAt: c.last_message_at })),
      lastChannel: newest.channel, lastMessageAt: newest.last_message_at,
      preview: { text: clip(lm?.media?.subject ? `${lm.media.subject}: ${lm.body ?? ''}` : lm?.body) || (lm?.media?.type ? `(${lm.media.type})` : '(no text)'), direction: lm?.direction ?? null },
      unread: cs.reduce((s, c) => s + c.unread, 0), unreadByChannel,
      status: statusOf(cs), assignedTo: cs.find((c) => c.assigned_to)?.assigned_to ?? null, tags: uniq(cs.flatMap((c) => c.tags ?? [])),
      whatsappWindowOpen: wa ? serviceWindowOpen(wa.last_inbound_at, now, CHANNELS.whatsapp.windowHours) : null,
      unlinked: isUnlinked(cust),
    }
  })
  return { rows, total: keys.length, page, pageSize, counts: await inboxCounts(db, me) }
}

/** Customer counts for the filter tabs (unaffected by the search box, so the tabs stay stable while typing). */
export async function inboxCounts(db: Db, me: string | null) {
  const rows = await db.select<Pick<ConversationRow, 'id' | 'customer_id' | 'status' | 'assigned_to' | 'unread'>>('conversations', { where: { channel: { in: [...INBOX_CHANNELS] } }, columns: 'id,customer_id,status,assigned_to,unread', limit: 5000 })
  const by = new Map<string, typeof rows>()
  for (const r of rows) { const k = r.customer_id ?? `conversation:${r.id}`; by.set(k, [...(by.get(k) ?? []), r]) }
  const c = { open: 0, unassigned: 0, mine: 0, bot: 0, closed: 0, unread: 0 }
  for (const cs of by.values()) {
    const active = cs.filter((x) => x.status !== 'closed')
    if (active.length) {
      c.open++
      if (active.some((x) => !x.assigned_to)) c.unassigned++
      if (me && active.some((x) => x.assigned_to === me)) c.mine++
      if (active.some((x) => x.status === 'bot')) c.bot++
    } else c.closed++
    if (cs.some((x) => x.unread > 0)) c.unread++
  }
  return c
}

// ---------------------------------------------------------------- one customer: merged timeline
interface MsgRow {
  id: string; customer_id: string | null; channel: string; purpose: 'marketing' | 'transactional'; status: string; status_reason: string | null
  campaign_id: string | null; journey_id: string | null; purpose_tag: string | null; template_id: string | null; payload: Record<string, unknown>
  created_at: string; queued_at: string | null; sent_at: string | null
}
interface ConvMsgRow { id: string; conversation_id: string; direction: 'in' | 'out'; sender: 'customer' | 'agent' | 'bot' | 'campaign'; body: string | null; media: { subject?: string | null; type?: string; url?: string | null; attachments?: Array<{ type: string; url: string | null }> } | null; button_payload: string | null; message_id: string | null; user_id: string | null; created_at: string }

export function deliveryOf(status: string): Delivery {
  if (status === 'queued' || status === 'sending' || status === 'scheduled') return 'queued'
  if (status === 'sent' || status === 'delivered' || status === 'read' || status === 'failed') return status
  return 'blocked' // suppressed / skipped / cancelled: the send gate or a pause stopped it
}

function sourceOf(m: MsgRow, names: { campaigns: Map<string, string>; journeys: Map<string, string> }): TimelineItem['source'] {
  if (m.purpose_tag === 'service_reply') return { type: 'agent', label: 'Support reply' }
  if (m.purpose_tag?.startsWith('cod_')) return { type: 'cod', label: 'COD confirmation' }
  if (m.campaign_id) return { type: 'campaign', label: names.campaigns.get(m.campaign_id) ?? 'Campaign' }
  if (m.journey_id) return { type: 'journey', label: names.journeys.get(m.journey_id) ?? 'Journey' }
  return { type: 'automated', label: m.purpose_tag ? m.purpose_tag.replace(/_/g, ' ') : 'Automated message' }
}

const renderBody = (tpl: string | null | undefined, params: string[]) => (tpl ?? '').replace(/\{\{\s*(\d+)\s*\}\}/g, (_, n: string) => params[Number(n) - 1] ?? '')
const stripTags = (html: string) => html.replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 600)

function messageText(m: MsgRow, tplBody: string | null): { text: string; subject: string | null; kind: TimelineItem['kind'] } {
  const p = m.payload ?? {}
  if (m.channel === 'email') return { text: String(p.text ?? '') || stripTags(String(p.html ?? '')), subject: p.subject ? String(p.subject) : null, kind: 'email' }
  if (m.channel === 'push') return { text: [p.title, p.body].filter(Boolean).join(': '), subject: null, kind: 'push' }
  if (p.kind === 'template') {
    const t = p.template as { name?: string; bodyParams?: string[] } | undefined
    return { text: tplBody ? renderBody(tplBody, t?.bodyParams ?? []) : `Template "${t?.name ?? ''}"`, subject: null, kind: 'template' }
  }
  return { text: String(p.text ?? ''), subject: null, kind: 'text' }
}

/**
 * Which channels the agent can answer on, and how. Customer-service replies are transactional: they ignore marketing consent but never
 * suppression. Starting a thread on a channel the customer never wrote on needs their opt-in.
 */
export async function channelStates(db: Db, customer: CustomerRow, convs: ConversationRow[], now = new Date()): Promise<ChannelState[]> {
  const out: ChannelState[] = []
  for (const channel of INBOX_CHANNELS) {
    const def = channelDef(channel)
    const mine = convs.filter((c) => c.channel === channel).sort((a, b) => b.last_message_at.localeCompare(a.last_message_at))
    const current = mine.find((c) => c.status !== 'closed') ?? mine[0]
    // reply-only channels (Instagram, Messenger, live chat): listed only once the customer has written there; the address is the thread's platform id; no marketing consent exists
    if (def.identityType && !mine.length) continue
    const address = def.identityType ? current?.external_id ?? null : def.addressOf(customer)
    const consent = def.identityType ? 'unknown' : await getConsent(db, customer.id, channel as Channel)
    const suppressed = address && def.suppressionType ? await isSuppressed(db, def.suppressionType === 'phone' ? address : null, def.suppressionType === 'email' ? address : null) : false
    const lastInbound = mine.map((c) => c.last_inbound_at).filter((x): x is string => !!x).sort().at(-1) ?? null
    // a service window must be open on the conversation AND on the profile timestamp the send dispatcher checks
    const profileInbound = def.profileInboundAt?.(customer) ?? null
    const windowOpen = def.windowHours === null ? null : serviceWindowOpen(lastInbound, now, def.windowHours) && (profileInbound ? serviceWindowOpen(profileInbound, now, def.windowHours) : true)
    const windowStart = [lastInbound, profileInbound].filter((x): x is string => !!x).sort().at(0) ?? null
    let reason: ChannelState['reason'] = null
    if (!address) reason = 'no_address'
    else if (suppressed) reason = 'suppressed'
    else if (def.isUnreachable?.(customer)) reason = 'unreachable'
    else if (!lastInbound && (!def.canStart || consent !== 'opted_in')) reason = 'no_consent'
    else if (windowOpen === false && !def.composer.templates) reason = 'window_closed' // no template can re-open it: the customer has to write again
    out.push({
      channel, label: def.label, address, consent, conversationId: current?.id ?? null, conversationStatus: current?.status ?? null,
      unread: mine.reduce((s, c) => s + c.unread, 0), lastInboundAt: lastInbound, canReply: !reason,
      mode: reason ? 'blocked' : windowOpen === false ? 'template' : 'text', windowOpen,
      windowClosesAt: windowOpen && windowStart && def.windowHours ? new Date(new Date(windowStart).getTime() + def.windowHours * 3_600_000).toISOString() : null,
      reason, replyOnly: !!def.identityType, composer: def.composer,
    })
  }
  return out
}

export async function getCustomerThread(db: Db, key: string, me: string | null, now = new Date()) {
  const orphanId = key.startsWith('conversation:') ? key.slice('conversation:'.length) : null
  let convs: ConversationRow[]
  let customer: CustomerRow | null = null
  if (orphanId) {
    const c = await one<ConversationRow>(db, 'conversations', { id: orphanId })
    if (!c || c.customer_id) throw new InboxError(404, 'conversation not found', 'not_found')
    convs = [c]
  } else {
    customer = await one<CustomerRow>(db, 'customers', { id: key })
    if (!customer || customer.merged_into) throw new InboxError(404, 'customer not found', 'not_found')
    convs = await db.select<ConversationRow>('conversations', { where: { customer_id: key, channel: { in: [...INBOX_CHANNELS] } }, order: ['last_message_at', 'desc'], limit: 50 })
  }
  const convIds = convs.map((c) => c.id)
  const convMsgs = convIds.length ? (await Promise.all(chunk(convIds, 30).map((c) => db.select<ConvMsgRow>('conversation_messages', { where: { conversation_id: { in: c } }, order: ['created_at', 'desc'], limit: TIMELINE_MAX })))).flat() : []
  const sentMsgs = customer
    ? await db.select<MsgRow>('messages', { where: { customer_id: customer.id, is_test: false, status: { in: ['queued', 'sending', 'sent', 'delivered', 'read', 'failed', 'suppressed'] } }, order: ['created_at', 'desc'], limit: TIMELINE_MAX })
    : []
  // an outbound conversation message and the messages row it created are the same thing: show it once, with the message's delivery status
  const linkedOut = new Set(convMsgs.filter((m) => m.direction === 'out' && m.message_id).map((m) => m.message_id!))
  const msgById = new Map(sentMsgs.map((m) => [m.id, m]))
  const missing = [...linkedOut].filter((id) => !msgById.has(id))
  for (const m of missing.length ? await selectIn<MsgRow>(db, 'messages', 'id', missing) : []) msgById.set(m.id, m)

  const named = async (table: string, ids: Array<string | null>) => new Map((await selectIn<{ id: string; name: string }>(db, table, 'id', ids.filter((x): x is string => !!x), 'id,name')).map((r) => [r.id, r.name]))
  const [campaigns, journeys] = await Promise.all([named('campaigns', sentMsgs.map((m) => m.campaign_id)), named('journeys', sentMsgs.map((m) => m.journey_id))])
  const tplIds = uniq([...msgById.values()].map((m) => m.template_id).filter((x): x is string => !!x))
  const templates = new Map((await selectIn<{ id: string; body: string | null }>(db, 'templates', 'id', tplIds, 'id,body')).map((t) => [t.id, t.body]))
  const convChannel = new Map(convs.map((c) => [c.id, c.channel as string]))
  const agents = await agentNames(db, convMsgs.map((m) => m.user_id).filter((x): x is string => !!x))

  const items: TimelineItem[] = []
  for (const m of convMsgs) {
    const linked = m.direction === 'out' && m.message_id ? msgById.get(m.message_id) : undefined
    const channel = convChannel.get(m.conversation_id) ?? 'whatsapp'
    items.push({
      id: `c:${m.id}`, at: m.created_at, channel, direction: m.direction, conversationId: m.conversation_id,
      source: m.direction === 'in' ? { type: 'customer', label: 'Customer' }
        : m.sender === 'bot' ? { type: 'bot', label: 'Chatbot' }
        : m.sender === 'campaign' ? { type: 'campaign', label: linked ? sourceOf(linked, { campaigns, journeys }).label : 'Campaign' }
        : { type: 'agent', label: (m.user_id && agents.get(m.user_id)) || 'Support' },
      text: m.body ?? (m.button_payload ? '(button tap)' : `(${m.media?.type ?? 'media'})`), subject: m.media?.subject ?? null,
      attachments: (m.media?.attachments ?? []).filter((a) => a && typeof a.type === 'string').slice(0, 10).map((a) => ({ type: a.type, url: typeof a.url === 'string' && /^https?:\/\//i.test(a.url) ? a.url : null })),
      kind: m.button_payload ? 'button' : channel === 'email' ? 'email' : 'text',
      status: m.direction === 'out' ? (linked ? deliveryOf(linked.status) : 'sent') : null, statusReason: linked?.status_reason ?? null,
    })
  }
  for (const m of sentMsgs) {
    if (linkedOut.has(m.id) || m.purpose_tag === 'service_reply') continue // agent replies are shown through their conversation message
    const t = messageText(m, m.template_id ? templates.get(m.template_id) ?? null : null)
    items.push({
      id: `m:${m.id}`, at: m.sent_at ?? m.queued_at ?? m.created_at, channel: m.channel, direction: 'out', conversationId: null, source: sourceOf(m, { campaigns, journeys }),
      text: t.text, subject: t.subject, kind: t.kind, attachments: [], status: deliveryOf(m.status), statusReason: m.status_reason,
    })
  }
  items.sort((a, b) => a.at.localeCompare(b.at))

  const base = {
    key, customerId: customer?.id ?? null,
    conversations: convs.map((c) => ({ id: c.id, channel: c.channel as string, status: c.status, assignedTo: c.assigned_to, tags: c.tags ?? [], unread: c.unread, lastInboundAt: c.last_inbound_at, lastMessageAt: c.last_message_at })),
    status: statusOf(convs), assignedTo: convs.find((c) => c.assigned_to)?.assigned_to ?? null, tags: uniq(convs.flatMap((c) => c.tags ?? [])), unread: convs.reduce((s, c) => s + c.unread, 0),
    timeline: items.slice(-TIMELINE_MAX), truncated: items.length > TIMELINE_MAX, me,
  }
  if (!customer) {
    return { ...base, customer: { id: null, name: anonName(convs[0]!), displayName: anonName(convs[0]!), unlinked: true, phone: convs[0]!.wa_phone, email: null }, channels: [] as ChannelState[], defaultChannel: null as InboxChannel | null, consents: {} as Record<string, ConsentStatus>, orders: [] as Array<unknown>, campaign: null as { id: string; name: string } | null }
  }

  const channels = await channelStates(db, customer, convs, now)
  const lastIn = convMsgs.filter((m) => m.direction === 'in').sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
  const lastInChannel = lastIn ? convChannel.get(lastIn.conversation_id) : undefined
  // the channel they wrote on last, even when its 24-hour window is closed: the composer then says why a reply is blocked
  const defaultChannel = (channels.find((c) => c.channel === lastInChannel && (c.canReply || c.reason === 'window_closed')) ?? channels.find((c) => c.canReply))?.channel ?? null
  const orders = await db.select<{ id: string; order_number: string | null; placed_at: string; total: number; payment_method: string; oms_stage: string }>('orders', { where: { customer_id: customer.id }, columns: 'id,order_number,placed_at,total,payment_method,oms_stage', order: ['placed_at', 'desc'], limit: 10 })
  const campaignId = convs.find((c) => c.campaign_id)?.campaign_id
  const campaign = campaignId ? await one<{ id: string; name: string }>(db, 'campaigns', { id: campaignId }) : null
  const extra = customer as CustomerRow & { aov?: number; cod_return_rate?: number; lifecycle?: string }
  return {
    ...base,
    customer: {
      id: customer.id, name: customer.name, displayName: customer.name || customer.phone_e164 || customer.email || anonName(convs[0] ?? { channel: 'whatsapp', external_id: null, wa_phone: null }), unlinked: isUnlinked(customer),
      phone: customer.phone_e164, email: customer.email, city: customer.city, language: customer.language,
      totalOrders: customer.total_orders, totalSpent: Number(customer.total_spent), aov: Number(extra.aov ?? 0), codReturnRate: Number(extra.cod_return_rate ?? 0), lifecycle: extra.lifecycle ?? null,
    },
    channels, defaultChannel,
    consents: Object.fromEntries(channels.map((c) => [c.channel, c.consent])) as Record<string, ConsentStatus>,
    orders: orders.map((o) => ({ id: o.id, number: o.order_number, date: o.placed_at, total: Number(o.total), payment: o.payment_method === 'cod' ? 'COD' : 'Prepaid', status: o.oms_stage })),
    campaign,
  }
}

async function agentNames(db: Db, ids: string[]): Promise<Map<string, string>> {
  const rows = await selectIn<{ id: string; name: string | null; email: string }>(db, 'app_users', 'id', ids, 'id,name,email')
  return new Map(rows.map((r) => [r.id, r.name || r.email]))
}

/** One conversation with its messages (flat view; the customer thread is the main screen). */
export async function getConversation(db: Db, id: string, now = new Date()) {
  const conv = await one<ConversationRow>(db, 'conversations', { id })
  if (!conv) throw new InboxError(404, 'conversation not found', 'not_found')
  const msgs = (await db.select<ConvMsgRow>('conversation_messages', { where: { conversation_id: id }, order: ['created_at', 'desc'], limit: TIMELINE_MAX })).reverse()
  const statuses = new Map((await selectIn<{ id: string; status: string }>(db, 'messages', 'id', msgs.map((m) => m.message_id).filter((x): x is string => !!x), 'id,status')).map((m) => [m.id, m.status]))
  const hours = isInboxChannel(conv.channel) ? channelDef(conv.channel).windowHours : null
  return {
    conversation: { id: conv.id, customerId: conv.customer_id, channel: conv.channel, status: conv.status, assignedTo: conv.assigned_to, tags: conv.tags ?? [], unread: conv.unread, lastInboundAt: conv.last_inbound_at, lastMessageAt: conv.last_message_at, windowOpen: hours ? serviceWindowOpen(conv.last_inbound_at, now, hours) : null },
    messages: msgs.map((m) => ({ id: m.id, direction: m.direction, sender: m.sender, text: m.body, subject: m.media?.subject ?? null, at: m.created_at, status: m.direction === 'out' ? (m.message_id && statuses.has(m.message_id) ? deliveryOf(statuses.get(m.message_id)!) : 'sent') : null })),
  }
}

// ---------------------------------------------------------------- meta (channels, team, tags, approved WhatsApp templates)
export async function inboxMeta(db: Db, me: { id: string | null; email: string }) {
  const [team, tpls, convTags] = await Promise.all([
    db.select<{ id: string; name: string | null; email: string; role: string }>('app_users', { where: { active: true, role: { in: ['admin', 'marketing_manager', 'support_agent'] } }, columns: 'id,name,email,role', limit: 200 }),
    db.select<{ id: string; name: string; language: string; body: string | null; wa_category: string | null; variables: Array<{ key: string }>; header: { type?: string } | null; buttons: unknown }>('templates', { where: { channel: 'whatsapp', wa_status: 'approved' }, columns: 'id,name,language,body,wa_category,variables,header,buttons', order: ['name', 'asc'], limit: 200 }),
    db.select<{ tags: string[] }>('conversations', { columns: 'tags', limit: 2000 }),
  ])
  // a template with a media header or a dynamic button link needs values the inbox cannot collect
  const usable = tpls.filter((t) => (!t.header || t.header.type === 'text') && !JSON.stringify(t.buttons ?? []).includes('{{'))
  return {
    me: { id: me.id, email: me.email },
    channels: INBOX_CHANNELS.map((id) => ({ id, label: channelDef(id).label, windowHours: channelDef(id).windowHours, composer: channelDef(id).composer, replyOnly: !!channelDef(id).identityType, instantDelivery: !!channelDef(id).deliversWithoutQueue })),
    team: team.map((u) => ({ id: u.id, name: u.name || u.email, role: u.role })),
    tags: uniq(convTags.flatMap((c) => c.tags ?? [])).sort(),
    templates: usable.map((t) => ({ id: t.id, name: t.name, language: t.language, body: t.body, category: t.wa_category, variableKeys: [...(t.variables ?? [])].sort((a, b) => Number(a.key) - Number(b.key)).map((v) => v.key) })),
  }
}

// ---------------------------------------------------------------- writes
export async function assertAssignable(db: Db, userId: string): Promise<void> {
  const u = await one<{ id: string; active: boolean; role: string }>(db, 'app_users', { id: userId })
  if (!u || !u.active || !['admin', 'marketing_manager', 'support_agent'].includes(u.role)) throw new InboxError(422, 'that user cannot be assigned conversations', 'validation_failed')
}

/** The conversations of a customer thread key (all the customer's; or the one conversation that has no customer yet). */
export async function conversationsOfKey(db: Db, key: string): Promise<ConversationRow[]> {
  if (key.startsWith('conversation:')) {
    const c = await one<ConversationRow>(db, 'conversations', { id: key.slice('conversation:'.length) })
    return c && !c.customer_id ? [c] : []
  }
  return db.select<ConversationRow>('conversations', { where: { customer_id: key, channel: { in: [...INBOX_CHANNELS] } }, order: ['last_message_at', 'desc'], limit: 50 })
}

export async function patchConversations(db: Db, convs: ConversationRow[], p: PatchBody): Promise<{ updated: string[] }> {
  if (!convs.length) throw new InboxError(404, 'conversation not found', 'not_found')
  if (p.assignedTo) await assertAssignable(db, p.assignedTo)
  const updated: string[] = []
  const anyActive = convs.some((x) => x.status !== 'closed')
  for (const c of convs) {
    const own: Record<string, unknown> = {}
    // assignment and tags apply to the conversations still being worked on (to all of them when the whole thread is closed)
    if (!(c.status === 'closed' && anyActive && p.status === undefined)) {
      if (p.assignedTo !== undefined) own.assigned_to = p.assignedTo
      if (p.tags !== undefined) own.tags = p.tags
    }
    if (p.status === 'closed' && c.status !== 'closed') own.status = 'closed'
    if (p.status === 'open' && c.status === 'closed') {
      // re-open only the newest closed conversation of a channel, and only where none is open there (one open conversation per channel)
      const sameChannel = convs.filter((x) => x.channel === c.channel)
      const newestClosed = sameChannel.filter((x) => x.status === 'closed').sort((a, b) => b.last_message_at.localeCompare(a.last_message_at))[0]
      if (newestClosed?.id === c.id && !sameChannel.some((x) => x.status !== 'closed')) own.status = 'open'
    }
    if (!Object.keys(own).length) continue
    try {
      await db.update('conversations', { id: c.id }, own)
      updated.push(c.id)
    } catch (e) {
      if ((e as { status?: number }).status === 409) throw new InboxError(409, 'another conversation with this contact is already open', 'conflict')
      throw e
    }
  }
  return { updated }
}

export async function markRead(db: Db, convs: ConversationRow[]): Promise<void> {
  for (const c of convs) if (c.unread > 0) await db.update('conversations', { id: c.id }, { unread: 0 })
}

/** A person takes over from the chatbot: same transition as POST /api/v1/conversations/[id]/handover (status open, 'handover' tag), keeping other tags. */
export async function handoverConversations(db: Db, convs: ConversationRow[], userId: string | null): Promise<string[]> {
  const done: string[] = []
  for (const c of convs) {
    if (c.status === 'closed') continue
    await db.update('conversations', { id: c.id }, { status: 'open', tags: uniq([...(c.tags ?? []), 'handover']), ...(userId && !c.assigned_to ? { assigned_to: userId } : {}) })
    done.push(c.id)
  }
  return done
}

// ---------------------------------------------------------------- reply
export interface ReplyResult { messageId: string; conversationId: string; channel: InboxChannel; status: 'queued' | 'sent' }

const BLOCKED_WHY: Record<NonNullable<ChannelState['reason']>, (label: string) => string> = {
  no_address: (l) => `this customer has no contact detail for ${l}`,
  suppressed: () => 'this address is on the suppression list',
  unreachable: (l) => `this customer is known to be unreachable on ${l}`,
  no_consent: (l) => `the customer has not opted in to ${l} and has not written on it`,
  window_closed: (l) => `the customer last wrote on ${l} more than 24 hours ago, so ${l} no longer allows a reply. Reply on another channel, or wait until they write again`,
}

interface TemplateRow { id: string; name: string; channel: string; language: 'English' | 'Urdu'; body: string | null; wa_template_name: string | null; wa_status: string | null; wa_category: string | null; variables: Array<{ key: string }>; buttons: Array<{ type: string; text: string }> | null; header: { type?: string } | null }

/**
 * Send one agent reply. Preconditions are checked here so the agent gets a clear message; the send gate then re-checks consent,
 * suppression and the 24-hour window at send time. A free-form reply is a transactional customer-service message (not marketing).
 */
export async function sendReply(env: Env, db: Db, a: { customerId: string; conversationId?: string; channel?: InboxChannel; userId: string | null; body: ReplyBody; now?: Date }): Promise<ReplyResult> {
  const now = a.now ?? new Date()
  const customer = await one<CustomerRow>(db, 'customers', { id: a.customerId })
  if (!customer || customer.merged_into) throw new InboxError(404, 'customer not found', 'not_found')
  let existing: ConversationRow | null = null
  if (a.conversationId) {
    existing = await one<ConversationRow>(db, 'conversations', { id: a.conversationId })
    if (!existing || existing.customer_id !== customer.id) throw new InboxError(404, 'conversation not found', 'not_found')
  }
  const channel = existing?.channel ?? a.channel
  if (!channel || !isInboxChannel(channel)) throw new InboxError(422, `channel is required (${INBOX_CHANNELS.join(', ')})`, 'validation_failed')
  if (a.channel && a.channel !== channel) throw new InboxError(422, 'channel does not match the conversation', 'validation_failed')
  const def = channelDef(channel)

  const convs = await db.select<ConversationRow>('conversations', { where: { customer_id: customer.id, channel: { in: [...INBOX_CHANNELS] } }, limit: 50 })
  const state = (await channelStates(db, customer, convs, now)).find((c) => c.channel === channel)
  // reply-only channels are listed only once the customer wrote there
  if (!state) throw new InboxError(422, `cannot reply on ${def.label}: ${BLOCKED_WHY.no_consent(def.label)}`, 'channel_blocked', { reason: 'no_consent' })
  if (!state.canReply) throw new InboxError(422, `cannot reply on ${def.label}: ${BLOCKED_WHY[state.reason!](def.label)}`, 'channel_blocked', { reason: state.reason })

  let payload: Record<string, unknown>
  let purpose: 'transactional' | 'marketing' = 'transactional'
  let templateId: string | null = null
  let preview: string
  const text = (a.body.text ?? '').trim()
  if (def.composer.templates && a.body.template) {
    const tpl = await one<TemplateRow>(db, 'templates', { id: a.body.template.id })
    if (!tpl || tpl.channel !== channel || !tpl.wa_template_name) throw new InboxError(422, 'template not found', 'validation_failed')
    if (tpl.wa_status !== 'approved') throw new InboxError(422, `template "${tpl.name}" is not approved by Meta (${tpl.wa_status ?? 'not submitted'})`, 'template_not_approved')
    if (tpl.header && tpl.header.type !== 'text') throw new InboxError(422, 'templates with a media header cannot be sent from the inbox', 'validation_failed')
    const params = a.body.template.params
    const needed = (tpl.variables ?? []).length
    if (params.length !== needed || params.some((p) => !p.trim())) throw new InboxError(422, `this template needs ${needed} value(s)`, 'validation_failed', { expected: needed })
    // a marketing-category template is marketing: it needs the customer's opt-in and obeys the caps, whoever sends it
    purpose = tpl.wa_category === 'utility' ? 'transactional' : 'marketing'
    templateId = tpl.id
    preview = renderBody(tpl.body, params) || `Template "${tpl.name}"`
    const qr = (tpl.buttons ?? []).filter((b) => b.type === 'quick_reply')
    payload = {
      kind: 'template', waCategory: tpl.wa_category ?? 'marketing',
      template: { name: tpl.wa_template_name, language: tpl.language === 'Urdu' ? 'ur' : 'en', bodyParams: params, ...(qr.length ? { quickReplyPayloads: qr.map((b) => `qr:${tpl.id}:${b.text}`) } : {}) },
    }
  } else {
    if (!text) throw new InboxError(422, 'message is empty', 'validation_failed')
    if (text.length > def.composer.maxChars) throw new InboxError(422, `message is too long (limit ${def.composer.maxChars} characters)`, 'validation_failed')
    if (state.mode !== 'text') throw new InboxError(422, `The ${def.windowHours}-hour window is closed. Send an approved template instead.`, 'window_closed', { requiresTemplate: true })
    if (def.composer.subject && !a.body.subject) throw new InboxError(422, 'a subject is required', 'validation_failed')
    if (def.composer.counter === 'sms') {
      const info = smsInfo(text)
      if (info.parts > SMS_MAX_PARTS) throw new InboxError(422, `SMS is too long (${info.parts} parts, the limit is ${SMS_MAX_PARTS})`, 'validation_failed', { parts: info.parts })
    }
    payload = def.textPayload({ text, subject: a.body.subject })
    preview = text
  }

  // reply-only channels: the platform thread id the customer wrote from; the others: the customer's phone / email
  const address = def.identityType ? existing?.external_id ?? state.address : def.addressOf(customer)
  // a reply-only thread is the customer's: an agent never opens one (closed = re-open it first)
  const convo = existing ?? (def.identityType
    ? (await db.select<ConversationRow>('conversations', { where: { channel, external_id: address, status: { neq: 'closed' } }, limit: 1 }))[0]
    : await findOrCreateConversation(db, customer.id, channel, now, { externalId: address ? def.threadKey(address) : null }))
  if (!convo) throw new InboxError(422, 'this conversation is closed: re-open it to reply', 'conversation_closed')
  if (convo.status === 'closed') throw new InboxError(422, 'this conversation is closed: re-open it to reply', 'conversation_closed')

  // live chat: no provider and no send queue. The reply is a stored message the visitor's widget polls for (text sanitised, length limited)
  if (def.deliversWithoutQueue) {
    const sent = await deliverLiveChatReply(db, convo, { text, userId: a.userId, clientMessageId: a.body.clientMessageId, now })
    if (!sent) throw new InboxError(409, 'this reply was already sent', 'duplicate')
    return { messageId: sent.id, conversationId: convo.id, channel, status: 'sent' }
  }

  const enq = await enqueueMessage(env, db, {
    idempotencyKey: `inbox-reply:${convo.id}:${a.body.clientMessageId ?? randomUUID()}`, customerId: customer.id,
    // instagram / messenger are not marketing channels: the queue, gate and worker only see them as customer-service replies
    channel: channel as unknown as Channel, toAddress: def.identityType ? address : undefined,
    purpose, purposeTag: 'service_reply', payload, templateId, applyFrequencyCap: false, applyQuietHours: false,
  })
  if (!enq.id) throw new InboxError(409, 'this reply was already sent', 'duplicate')
  await db.insert('conversation_messages', {
    conversation_id: convo.id, direction: 'out', sender: 'agent', user_id: a.userId, body: preview, message_id: enq.id, created_at: now.toISOString(),
    media: def.composer.subject ? { type: 'email', subject: a.body.subject } : null,
  })
  await db.update('conversations', { id: convo.id }, { last_message_at: now.toISOString(), unread: 0, ...(a.userId && !convo.assigned_to ? { assigned_to: a.userId } : {}) })
  return { messageId: enq.id, conversationId: convo.id, channel, status: 'queued' }
}
