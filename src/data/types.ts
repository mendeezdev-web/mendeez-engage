// Shared domain types for Mendeez Engage. All feature areas import from here.
export type Channel = 'whatsapp' | 'sms' | 'email' | 'push' | 'popup'
export type CampaignType = 'one-time' | 'event' | 'periodic'
export type CampaignStatus = 'draft' | 'scheduled' | 'active' | 'paused' | 'completed' | 'pending-approval'
export type Lifecycle = 'new' | 'active' | 'at-risk' | 'lapsed'

export interface Customer {
  id: string
  name: string
  phone: string // +92 3xx xxxxxxx
  email?: string
  city: string
  gender: 'male' | 'female' | 'other'
  language: 'English' | 'Urdu'
  birthday?: string
  signupDate: string
  totalOrders: number
  totalSpent: number
  aov: number
  firstOrder?: string
  lastOrder?: string
  channelMix: 'online' | 'in-store' | 'both'
  codOrders: number
  codRefused: number
  codReturnRate: number // 0-100
  topCategories: string[]
  rfm: { r: number; f: number; m: number }
  lifecycle: Lifecycle
  consent: Record<Channel, { optedIn: boolean; date?: string; source?: string }>
  segments: string[]
}

export interface TimelineItem {
  id: string
  at: string
  kind: 'order' | 'event' | 'message'
  title: string
  detail?: string
  channel?: Channel
}

export interface Segment {
  id: string
  name: string
  description: string
  rules: string[] // human readable chips
  size: number
  reach: { email: number; sms: number; whatsapp: number; push: number }
  trend: number[] // size over time
  updatedAt: string
  prebuilt?: boolean
}

export interface Campaign {
  id: string
  name: string
  channel: Channel
  type: CampaignType
  status: CampaignStatus
  sendAt?: string
  createdBy: string
  createdAt: string
  segmentId: string
  audience: number
  sent: number
  delivered: number
  opened: number
  clicked: number
  conversions: number
  revenue: number
  cost: number
  rejectionReason?: string
}

export interface Journey {
  id: string
  name: string
  type: 'event' | 'one-time' | 'periodic'
  status: 'active' | 'paused' | 'draft'
  unpublishedChanges?: boolean
  trigger: string
  nextRun?: string
  start: string
  end?: string
  createdBy: string
  entered: number
  converted: number
  revenue: number
  ctr: number
  cvr: number
}

export interface Product {
  id: string
  title: string
  price: number
  salePrice?: number
  image: string
  category: string
  collection: string
  inStock: boolean
}

export interface EventDef {
  name: string
  props: string[]
  count30d: number
  source: string
}

export interface Template {
  id: string
  name: string
  channel: Channel
  folder: string
  language: 'English' | 'Urdu'
  status?: 'pending' | 'approved' | 'rejected'
  subject?: string
  preview: string
  updatedAt: string
}
