// The customer pool the audience area evaluates segment rules against. It is the customers
// collection (empty until real data arrives), enriched with derived fields. Built lazily, once.
import { campaigns, customers, journeys, products } from '@/data/collections'
import type { Channel, Customer, TimelineItem } from '@/data/types'
import { TODAY } from '@/lib/dates'

const DAY = 86_400_000

export const daysAgoToISO = (d: number) => new Date(TODAY - d * DAY).toISOString().slice(0, 10)
export const isoToDaysAgo = (iso: string) => Math.round((TODAY - Date.parse(iso.slice(0, 10))) / DAY)
export const fmtDate = (iso?: string) => {
  if (!iso) return '—'
  const d = new Date(iso.slice(0, 10) + 'T00:00:00Z')
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

export const CITIES = ['Lahore', 'Karachi', 'Islamabad', 'Rawalpindi', 'Faisalabad', 'Multan', 'Peshawar', 'Sialkot', 'Gujranwala', 'Quetta']
// Option lists for rule builders come from real product data (empty until products arrive).
export const PRODUCTS: { title: string; category: string; collection: string; price: number }[] = products.map((p) => ({ title: p.title, category: p.category, collection: p.collection, price: p.price }))
export const CATEGORIES: string[] = [...new Set(products.map((p) => p.category))]
export const COLLECTIONS: string[] = [...new Set(products.map((p) => p.collection))]
export const EVENT_NAMES = ['Page Viewed', 'Product Viewed', 'Collection Viewed', 'Searched', 'Added to Cart', 'Removed from Cart', 'Checkout Started', 'Complete Order', 'Order Stage Changed', 'Signed Up', 'Message Sent', 'Message Delivered', 'Message Opened', 'Message Clicked', 'Message Replied', 'Message Unsubscribed']

export const REFERRALS: string[] = []

export type EvVal = string | number | string[]
export interface Order {
  id: string
  d: number // days ago
  total: number
  cod: boolean
  store: 'online' | 'in-store'
  cats: string[]
  items: string[]
  refused?: boolean
  returned?: boolean
}
export interface EvInst { n: string; d: number; h: number; p: Record<string, EvVal> }
export interface MsgSource { ref: string; channel: Channel; name: string; kind: 'campaign' | 'journey' }

export const MSG_SOURCES: MsgSource[] = [
  ...campaigns.map((c): MsgSource => ({ ref: c.id, channel: c.channel, name: c.name, kind: 'campaign' })),
  // journeys carry no single channel, so any channel may reference them
  ...journeys.flatMap((j) => (['whatsapp', 'sms', 'email', 'push'] as Channel[]).map((channel): MsgSource => ({ ref: j.id, channel, name: j.name, kind: 'journey' }))),
]

export interface Profile extends Customer {
  idx: number
  orders: Order[]
  ev: EvInst[]
  sizes: string[]
  colours: string[]
  custom: Record<string, string>
  spendPct: number // 1 = top 1%
  signupD: number
  firstD: number | null
  lastD: number | null
  onlineOrders: number
  instoreOrders: number
  codRefusedReturned: number
  duplicateOf?: string
  mergedInto?: string
}

const toProfile = (c: Customer, idx: number): Profile => {
  const orders: Order[] = []
  const firstD = c.firstOrder ? isoToDaysAgo(c.firstOrder) : null
  const lastD = c.lastOrder ? isoToDaysAgo(c.lastOrder) : null
  const online = c.channelMix === 'in-store' ? 0 : c.totalOrders
  return {
    ...c,
    idx, orders, ev: [], sizes: [], colours: [], custom: {},
    spendPct: 100,
    signupD: isoToDaysAgo(c.signupDate),
    firstD, lastD,
    onlineOrders: online,
    instoreOrders: c.totalOrders - online,
    codRefusedReturned: Math.round((c.codReturnRate / 100) * c.codOrders),
  }
}

export const POOL_SIZE = customers.length

let POOL: Profile[] | null = null
let BY_ID: Map<string, Profile> | null = null

export function getPool(): Profile[] {
  if (!POOL) build()
  return POOL!
}
export function getProfile(id: string): Profile | undefined {
  if (!BY_ID) build()
  return BY_ID!.get(id)
}

export const phoneDigits = (p: string) => p.replace(/\D/g, '')

function build() {
  const profiles = customers.map(toProfile)
  const order = [...profiles].sort((x, y) => y.totalSpent - x.totalSpent)
  order.forEach((p, i) => {
    p.spendPct = Math.max(1, Math.ceil(((i + 1) / profiles.length) * 100))
    p.rfm = { ...p.rfm, m: p.totalSpent === 0 ? 1 : p.spendPct <= 10 ? 5 : p.spendPct <= 30 ? 4 : p.spendPct <= 55 ? 3 : 2 }
  })
  POOL = profiles
  BY_ID = new Map(profiles.map((p) => [p.id, p]))
}

// ---------------------------------------------------------------------------------------------
// Timeline / message history derived from a profile

export interface ReceivedMessage { ref: string; name: string; kind: 'campaign' | 'journey'; channel: Channel; sentOn: string; status: 'Sent' | 'Delivered' | 'Opened' | 'Clicked' | 'Replied'; d: number }

export function receivedMessages(p: Profile): ReceivedMessage[] {
  const map = new Map<string, ReceivedMessage>()
  const rank = { Sent: 0, Delivered: 1, Opened: 2, Clicked: 3, Replied: 4 } as const
  for (const e of p.ev) {
    if (!e.n.startsWith('Message ')) continue
    const status = e.n.replace('Message ', '') as ReceivedMessage['status']
    if (!(status in rank)) continue
    const ref = String(e.p.ref)
    const channel = e.p.channel as Channel
    const key = ref + channel
    const src = MSG_SOURCES.find((s) => s.ref === ref && s.channel === channel)
    if (!src) continue
    const cur = map.get(key)
    if (!cur) map.set(key, { ref, name: src.name, kind: src.kind, channel, sentOn: daysAgoToISO(e.d), status, d: e.d })
    else {
      if (rank[status] > rank[cur.status]) cur.status = status
      if (e.n === 'Message Sent') { cur.sentOn = daysAgoToISO(e.d); cur.d = e.d }
    }
  }
  return [...map.values()].sort((a, b) => a.d - b.d)
}

export function buildTimeline(p: Profile): TimelineItem[] {
  const items: (TimelineItem & { sort: number })[] = []
  const stamp = (d: number, h: number) => `${daysAgoToISO(d)} ${String(h).padStart(2, '0')}:${String((d * 7 + h * 13) % 60).padStart(2, '0')}`
  const sortKey = (d: number, h: number) => d * 100 - h
  for (const o of p.orders) {
    items.push({ id: `o-${o.id}`, at: stamp(o.d, 20), kind: 'order', title: `Order #${o.id} placed`, detail: `${o.items.length} item${o.items.length > 1 ? 's' : ''} · Rs ${o.total.toLocaleString('en-PK')} · ${o.cod ? 'COD' : 'Prepaid'} · ${o.store === 'online' ? 'Online' : 'Outlet'}`, sort: sortKey(o.d, 20) })
    const stage = o.refused ? 'refused' : o.returned ? 'returned' : 'delivered'
    if (o.d >= 4) items.push({ id: `os-${o.id}`, at: stamp(o.d - 4, 15), kind: 'order', title: `Order #${o.id} ${stage}`, detail: o.items.join(', '), sort: sortKey(o.d - 4, 15) })
  }
  p.ev.forEach((e, i) => {
    if (e.n === 'Complete Order' || e.n === 'Order Stage Changed') return
    if (e.n.startsWith('Message ')) {
      const src = MSG_SOURCES.find((s) => s.ref === e.p.ref && s.channel === e.p.channel)
      items.push({ id: `m${i}`, at: stamp(e.d, e.h), kind: 'message', title: `${src?.name ?? 'Message'} · ${e.n.replace('Message ', '')}`, detail: src?.kind === 'journey' ? 'Journey' : 'Campaign', channel: e.p.channel as Channel, sort: sortKey(e.d, e.h) })
      return
    }
    const detail = e.p.product ? `${e.p.product}` : e.p.collection ? `${e.p.collection}` : e.p.search_term ? `“${e.p.search_term}” · ${e.p.results} results` : e.p.page_type ? `${e.p.page_type} page · ${e.p.device}` : e.p.source ? `Source: ${e.p.source}` : undefined
    items.push({ id: `e${i}`, at: stamp(e.d, e.h), kind: 'event', title: e.n, detail, sort: sortKey(e.d, e.h) })
  })
  items.sort((a, b) => a.sort - b.sort)
  return items.map(({ sort: _s, ...rest }) => { void _s; return rest })
}
