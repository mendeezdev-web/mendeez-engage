// Channel registry of the shared inbox. THE ONE PLACE that knows which conversation channels exist and how each behaves.
// The inbox server code (inbox.ts, inbox-inbound.ts) and the UI (via GET /api/admin/inbox/meta) read this table; they never branch on a
// channel name. To add a channel: add an entry here (and its icon in src/features/inbox/channels.tsx), plus an inbound webhook or
// endpoint that stores the customer's message, and a sender (src/server/providers/social.ts) or a `deliver` hook if replies skip the queue.
//
// ConversationChannel (= InboxChannel) is what conversations.channel may hold. It is NOT the marketing `Channel` of the send gate:
// instagram, messenger and livechat are reply-only (the customer writes first), never in campaigns or journeys.
import type { CustomerRow } from '../types'

export class InboxError extends Error {
  constructor(public status: 404 | 409 | 422, message: string, public code: string, public details?: Record<string, unknown>) { super(message) }
}

export interface ChannelDef {
  id: string
  label: string
  /** Where we reach this customer on the channel (null = no contact detail, so no reply). */
  addressOf(c: Pick<CustomerRow, 'phone_e164' | 'email'>): string | null
  /** conversations.external_id for an address: the platform thread id (phone, lower-case email, IGSID ...). */
  threadKey(address: string): string
  /** Hours the customer-service window stays open after the customer's last message; null = no window. After it only a template may be sent. */
  windowHours: number | null
  /** suppression_list type that blocks this channel, if any. */
  suppressionType: 'phone' | 'email' | null
  /** May an agent start a thread the customer never wrote on? (needs the customer's opt-in). Reply-only channels say false. */
  canStart: boolean
  /** Profile-level facts that decide reachability (WhatsApp: the number is known not to be on WhatsApp; the profile keeps its own last-inbound time). */
  isUnreachable?(c: CustomerRow): boolean
  profileInboundAt?(c: CustomerRow): string | null
  /** Payload of a free-form reply as the send queue expects it (messages.payload). Throws nothing: the caller validates the text. */
  textPayload(i: { text: string; subject?: string }): Record<string, unknown>
  /** Reply-only: the customer writes first; there is no marketing and no consent. Identity of the customer is a platform id, not phone / email. */
  identityType?: 'instagram_id' | 'messenger_id' | 'livechat_id'
  /** Name shown for a customer we only know by platform id (no name, phone or email yet). */
  anonLabel?: string
  /** Replies that skip the send queue and provider (live chat: the visitor's browser polls for them). */
  deliversWithoutQueue?: boolean
  /** What the composer shows. `counter: 'sms'` = SMS parts counter. `templates` = approved-template picker outside the window. */
  composer: { subject: boolean; maxChars: number; counter: 'sms' | null; templates: boolean }
}

export const CHANNELS = {
  whatsapp: {
    id: 'whatsapp', label: 'WhatsApp',
    addressOf: (c) => c.phone_e164, threadKey: (a) => a,
    windowHours: 24, suppressionType: 'phone', canStart: true,
    isUnreachable: (c) => c.whatsapp_valid === false, profileInboundAt: (c) => c.whatsapp_last_inbound_at,
    textPayload: ({ text }) => ({ kind: 'text', text }),
    composer: { subject: false, maxChars: 4096, counter: null, templates: true },
  },
  sms: {
    id: 'sms', label: 'SMS',
    addressOf: (c) => c.phone_e164, threadKey: (a) => a,
    windowHours: null, suppressionType: 'phone', canStart: true,
    textPayload: ({ text }) => ({ text }),
    composer: { subject: false, maxChars: 1000, counter: 'sms', templates: false },
  },
  email: {
    id: 'email', label: 'Email',
    addressOf: (c) => c.email, threadKey: (a) => a.trim().toLowerCase(),
    windowHours: null, suppressionType: 'email', canStart: true,
    textPayload: ({ text, subject }) => ({ subject: subject ?? '', text, html: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5;white-space:pre-wrap">${text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')}</div>` }),
    composer: { subject: true, maxChars: 10_000, counter: null, templates: false },
  },
  instagram: {
    id: 'instagram', label: 'Instagram',
    addressOf: () => null, threadKey: (a) => a,
    windowHours: 24, suppressionType: null, canStart: false, identityType: 'instagram_id', anonLabel: 'Instagram user',
    textPayload: ({ text }) => ({ text }),
    composer: { subject: false, maxChars: 1000, counter: null, templates: false },
  },
  messenger: {
    id: 'messenger', label: 'Messenger',
    addressOf: () => null, threadKey: (a) => a,
    windowHours: 24, suppressionType: null, canStart: false, identityType: 'messenger_id', anonLabel: 'Messenger user',
    textPayload: ({ text }) => ({ text }),
    composer: { subject: false, maxChars: 1000, counter: null, templates: false },
  },
  livechat: {
    id: 'livechat', label: 'Live chat',
    addressOf: () => null, threadKey: (a) => a,
    windowHours: null, suppressionType: null, canStart: false, identityType: 'livechat_id', anonLabel: 'Website visitor', deliversWithoutQueue: true,
    textPayload: ({ text }) => ({ text }),
    composer: { subject: false, maxChars: 1000, counter: null, templates: false },
  },
} as const satisfies Record<string, ChannelDef>

export type InboxChannel = keyof typeof CHANNELS
/** Alias used by the social / live-chat code: the channels a conversation can be on. */
export type ConversationChannel = InboxChannel
/** The reply-only channels (customer writes first; never marketing). */
export const REPLY_ONLY_CHANNELS = ['instagram', 'messenger', 'livechat'] as const
export type ReplyOnlyChannel = (typeof REPLY_ONLY_CHANNELS)[number]
export const isReplyOnlyChannel = (v: unknown): v is ReplyOnlyChannel => typeof v === 'string' && (REPLY_ONLY_CHANNELS as readonly string[]).includes(v)
export const INBOX_CHANNELS = Object.keys(CHANNELS) as InboxChannel[]
export const isInboxChannel = (v: unknown): v is InboxChannel => typeof v === 'string' && Object.hasOwn(CHANNELS, v)
export const channelDef = (id: InboxChannel): ChannelDef => CHANNELS[id]
