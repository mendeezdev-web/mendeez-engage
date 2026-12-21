// Types and reference lists for the shared WhatsApp inbox. Conversations arrive from the database. Imports read-only from @/data.
export const WINDOW_HOURS = 24

/** Support team: the real login accounts (names only, no credentials). */
export const teamMembers = [
  { id: 'admin', name: 'Sameer', initials: 'S' },
  { id: 'manager', name: 'Hira', initials: 'H' },
  { id: 'executive', name: 'Ali', initials: 'A' },
  { id: 'support', name: 'Zainab', initials: 'Z' },
] as const

export const ME = 'support' // placeholder for the signed-in agent until session identity is wired in

export const allTags = ['Order status', 'COD', 'Complaint', 'Return', 'Sizing', 'Campaign reply', 'VIP', 'Address change']

export type MsgFrom = 'customer' | 'agent' | 'bot' | 'system'
export type ConvStatus = 'open' | 'closed'
export type Handler = 'bot' | 'human'

export interface Msg {
  id: string
  from: MsgFrom
  text: string
  at: string // YYYY-MM-DDTHH:mm
  author?: string
  kind?: 'text' | 'template' | 'button'
  status?: 'sent' | 'delivered' | 'read' | 'failed'
}

export interface OrderRow { id: string; date: string; total: number; payment: 'COD' | 'Prepaid'; status: string; items: string }

export interface Conversation {
  id: string
  customerId?: string // links to @/data/collections customers; undefined = unknown number
  name: string
  phone: string
  assignee?: string // team member id
  tags: string[]
  status: ConvStatus
  handler: Handler
  unread: number
  campaign?: { id: string; name: string; kind: 'reply' | 'button' }
  messages: Msg[]
  orders: OrderRow[]
}

/** Real conversations arrive from the WhatsApp webhook. Nothing is seeded. */
export const conversations: Conversation[] = []

export const quickReplies = [
  { label: 'Checking with courier', text: 'Thanks for your patience. I am checking this with the courier and will update you shortly.' },
  { label: 'Closing', text: 'Is there anything else I can help you with?' },
]
