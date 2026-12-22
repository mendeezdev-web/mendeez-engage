// Types of the /api/admin/inbox responses and a few UI constants. Conversations come from the database; nothing is seeded.
// Channel behaviour (window, composer fields) arrives from the server's channel registry (GET /api/admin/inbox/meta).
export const POLL_MS = 15_000

export type ConvStatus = 'open' | 'bot' | 'closed'
export type Delivery = 'queued' | 'sent' | 'delivered' | 'read' | 'failed' | 'blocked'

export interface ComposerRules { subject: boolean; maxChars: number; counter: 'sms' | null; templates: boolean }
export interface ChannelInfo { id: string; label: string; windowHours: number | null; composer: ComposerRules; /** the customer writes first: Instagram, Messenger, live chat */ replyOnly: boolean; /** reply is stored, not queued (live chat) */ instantDelivery: boolean }
export interface TeamMember { id: string; name: string; role: string }
export interface WaTemplate { id: string; name: string; language: string; body: string | null; category: string | null; variableKeys: string[] }
export interface InboxMeta { me: { id: string | null; email: string }; channels: ChannelInfo[]; team: TeamMember[]; tags: string[]; templates: WaTemplate[] }

export interface Counts { open: number; unassigned: number; mine: number; bot: number; closed: number; unread: number }
export interface ListRow {
  key: string
  customerId: string | null
  name: string
  phone: string | null
  email: string | null
  channels: Array<{ channel: string; conversationId: string; status: ConvStatus; unread: number; lastMessageAt: string }>
  lastChannel: string
  lastMessageAt: string
  preview: { text: string; direction: 'in' | 'out' | null }
  unread: number
  unreadByChannel: Record<string, number>
  status: ConvStatus
  assignedTo: string | null
  tags: string[]
  whatsappWindowOpen: boolean | null
  /** no phone and no email on the profile: not linked to a store customer yet */
  unlinked: boolean
}
export interface ListResponse { rows: ListRow[]; total: number; page: number; pageSize: number; counts: Counts }

export interface TimelineItem {
  id: string
  at: string
  channel: string
  direction: 'in' | 'out'
  source: { type: 'customer' | 'agent' | 'bot' | 'campaign' | 'journey' | 'cod' | 'automated'; label: string }
  text: string
  subject: string | null
  status: Delivery | null
  statusReason: string | null
  conversationId: string | null
  kind: 'text' | 'template' | 'button' | 'email' | 'push'
  attachments: Array<{ type: string; url: string | null }>
}

export type Consent = 'opted_in' | 'opted_out' | 'unknown'
export interface ChannelState {
  channel: string
  label: string
  address: string | null
  consent: Consent
  conversationId: string | null
  conversationStatus: ConvStatus | null
  unread: number
  lastInboundAt: string | null
  canReply: boolean
  mode: 'text' | 'template' | 'blocked'
  windowOpen: boolean | null
  windowClosesAt: string | null
  reason: 'no_address' | 'suppressed' | 'unreachable' | 'no_consent' | 'window_closed' | null
  replyOnly: boolean
  composer: ComposerRules
}

export interface ThreadResponse {
  key: string
  customerId: string | null
  customer: {
    id: string | null; name: string | null; displayName: string; unlinked: boolean; phone: string | null; email: string | null
    city?: string | null; language?: string; totalOrders?: number; totalSpent?: number; aov?: number; codReturnRate?: number; lifecycle?: string | null
  }
  conversations: Array<{ id: string; channel: string; status: ConvStatus; assignedTo: string | null; tags: string[]; unread: number; lastInboundAt: string | null; lastMessageAt: string }>
  status: ConvStatus
  assignedTo: string | null
  tags: string[]
  unread: number
  timeline: TimelineItem[]
  truncated: boolean
  channels: ChannelState[]
  defaultChannel: string | null
  consents: Record<string, Consent>
  orders: Array<{ id: string; number: string | null; date: string; total: number; payment: 'COD' | 'Prepaid'; status: string }>
  campaign: { id: string; name: string } | null
}

export const quickReplies = [
  { label: 'Checking with courier', text: 'Thanks for your patience. I am checking this with the courier and will update you shortly.' },
  { label: 'Closing', text: 'Is there anything else I can help you with?' },
]

/** Tag suggestions offered next to the tags already in use. */
export const suggestedTags = ['Order status', 'COD', 'Complaint', 'Return', 'Sizing', 'Campaign reply', 'VIP', 'Address change']
