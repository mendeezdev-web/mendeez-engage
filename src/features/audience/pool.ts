// Deterministic synthetic customer base used by the audience area so that segment rules
// can be evaluated for real (counts react to rule changes). Generated lazily, once.
import { campaigns, customers as mockCustomers, journeys, timeline as mockTimeline } from '@/data/mock'
import type { Channel, Customer, Lifecycle, TimelineItem } from '@/data/types'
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
const CITY_WEIGHTS = [22, 26, 12, 8, 8, 6, 6, 4, 4, 4]
export const CATEGORIES = ['Kurta', 'Shawls', 'Shirts', 'Trousers', 'Winter', 'Footwear', 'Accessories']
export const COLLECTIONS = ['Winter 2026', 'Essentials', 'Eid Edit', 'Sale']
export const PRODUCTS: { title: string; category: string; collection: string; price: number }[] = [
  { title: 'Winter Embroidered Kurta', category: 'Kurta', collection: 'Winter 2026', price: 5900 },
  { title: 'Cotton Lawn Kurta', category: 'Kurta', collection: 'Eid Edit', price: 4200 },
  { title: 'Wool Blend Shawl', category: 'Shawls', collection: 'Winter 2026', price: 3800 },
  { title: 'Pashmina Shawl', category: 'Shawls', collection: 'Winter 2026', price: 7400 },
  { title: 'Classic Oxford Shirt', category: 'Shirts', collection: 'Essentials', price: 3500 },
  { title: 'Linen Casual Shirt', category: 'Shirts', collection: 'Essentials', price: 3900 },
  { title: 'Slim Fit Trousers', category: 'Trousers', collection: 'Essentials', price: 3200 },
  { title: 'Chino Trousers', category: 'Trousers', collection: 'Sale', price: 2900 },
  { title: 'Quilted Winter Jacket', category: 'Winter', collection: 'Winter 2026', price: 9800 },
  { title: 'Fleece Hoodie', category: 'Winter', collection: 'Winter 2026', price: 4600 },
  { title: 'Peshawari Chappal', category: 'Footwear', collection: 'Eid Edit', price: 5200 },
  { title: 'Leather Belt', category: 'Accessories', collection: 'Essentials', price: 1800 },
]
export const EVENT_NAMES = ['Page Viewed', 'Product Viewed', 'Collection Viewed', 'Searched', 'Added to Cart', 'Removed from Cart', 'Checkout Started', 'Complete Order', 'Order Stage Changed', 'Signed Up', 'Message Sent', 'Message Delivered', 'Message Opened', 'Message Clicked', 'Message Replied', 'Message Unsubscribed']

const FIRST_F = ['Ayesha', 'Fatima', 'Sana', 'Hina', 'Zainab', 'Maryam', 'Nida', 'Sadia', 'Iqra', 'Mahnoor', 'Areeba', 'Rabia', 'Komal', 'Anum', 'Laiba', 'Saima']
const FIRST_M = ['Bilal', 'Usman', 'Ali', 'Hamza', 'Hassan', 'Zain', 'Omar', 'Farhan', 'Kamran', 'Imran', 'Saad', 'Taimur', 'Asad', 'Junaid', 'Waqas', 'Danish']
const LAST = ['Khan', 'Ahmed', 'Malik', 'Raza', 'Noor', 'Sheikh', 'Butt', 'Chaudhry', 'Qureshi', 'Siddiqui', 'Mirza', 'Hussain', 'Iqbal', 'Javed', 'Baig', 'Rana', 'Ansari', 'Farooq']
const PREFIXES = ['300', '301', '302', '303', '304', '305', '306', '307', '308', '309', '310', '311', '312', '313', '314', '315', '316', '321', '322', '323', '324', '330', '331', '332', '333', '334', '335', '336', '337', '340', '341', '342', '343', '344', '345', '346', '347']
const SIZES = ['S', 'M', 'L', 'XL']
const COLOURS = ['Black', 'White', 'Navy', 'Maroon', 'Olive', 'Beige', 'Grey']
const SOURCES = ['Checkout checkbox', 'Website pop-up', 'Outlet sign-up', 'CSV upload', 'WhatsApp chatbot']
export const REFERRALS = ['Instagram', 'Friend', 'Google', 'Outlet', 'Facebook']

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
  { ref: 'cm1', channel: 'whatsapp', name: campaigns.find((c) => c.id === 'cm1')!.name, kind: 'campaign' },
  { ref: 'cm4', channel: 'sms', name: campaigns.find((c) => c.id === 'cm4')!.name, kind: 'campaign' },
  { ref: 'j1', channel: 'whatsapp', name: journeys.find((j) => j.id === 'j1')!.name, kind: 'journey' },
  { ref: 'j2', channel: 'email', name: journeys.find((j) => j.id === 'j2')!.name, kind: 'journey' },
  { ref: 'j3', channel: 'sms', name: journeys.find((j) => j.id === 'j3')!.name, kind: 'journey' },
  { ref: 'j4', channel: 'email', name: journeys.find((j) => j.id === 'j4')!.name, kind: 'journey' },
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

function mulberry32(a: number) {
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const POOL_SIZE = 12000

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

export function fmtPhone(prefix: string, num7: number) {
  const s = String(num7).padStart(7, '0')
  return `+92 ${prefix} ${s}`
}
export const phoneDigits = (p: string) => p.replace(/\D/g, '')

function build() {
  const rng = mulberry32(20261220)
  const int = (a: number, b: number) => a + Math.floor(rng() * (b - a + 1))
  const pick = <T,>(arr: T[]) => arr[Math.floor(rng() * arr.length)]
  const weighted = <T,>(arr: T[], w: number[]) => {
    const tot = w.reduce((s, x) => s + x, 0)
    let r = rng() * tot
    for (let i = 0; i < arr.length; i++) { r -= w[i]; if (r <= 0) return arr[i] }
    return arr[arr.length - 1]
  }
  const profiles: Profile[] = []

  const makeOrders = (i: number, buyer: boolean, mode: 'online' | 'in-store' | 'both', risky: boolean): Order[] => {
    if (!buyer) return []
    const r = rng()
    const n = r < 0.45 ? 1 : r < 0.7 ? 2 : r < 0.84 ? 3 : int(4, 12)
    const u = rng()
    const lastD = u < 0.2 ? int(0, 30) : u < 0.35 ? int(31, 59) : u < 0.5 ? int(60, 120) : int(121, 800)
    const out: Order[] = []
    let d = lastD
    for (let k = 0; k < n; k++) {
      const store = mode === 'online' ? 'online' : mode === 'in-store' ? 'in-store' : rng() < 0.5 ? 'online' : 'in-store'
      const cod = store === 'online' && rng() < 0.62
      const refused = cod && rng() < (risky ? 0.45 : 0.05)
      const returned = cod && !refused && rng() < (risky ? 0.25 : 0.03)
      const prods = [pick(PRODUCTS)]
      if (rng() < 0.35) prods.push(pick(PRODUCTS))
      out.push({
        id: `MD-${10000 + i * 3 + k}`,
        d: Math.min(d, 1400),
        total: prods.reduce((s, p) => s + p.price, 0) - (rng() < 0.3 ? 400 : 0),
        cod, store, refused, returned,
        cats: [...new Set(prods.map((p) => p.category))],
        items: prods.map((p) => p.title),
      })
      d += int(10, 150)
    }
    return out // newest first
  }

  const genEvents = (c: { orders: Order[]; signupD: number; city: string; consent: Customer['consent'] }, buyer: boolean, active: boolean): EvInst[] => {
    const ev: EvInst[] = []
    const h = () => int(8, 23)
    for (const o of c.orders) {
      ev.push({
        n: 'Complete Order', d: o.d, h: h(),
        p: { order_id: o.id, payment_method: o.cod ? 'COD' : 'Prepaid', city: c.city, total: o.total, category: o.cats, product: o.items, collection: o.items.map((t) => PRODUCTS.find((p) => p.title === t)!.collection), store: o.store === 'online' ? 'Online' : 'In-store', discount: o.total % 3 === 0 ? 10 : 0 },
      })
      const stage = o.refused ? 'refused' : o.returned ? 'returned' : 'delivered'
      ev.push({ n: 'Order Stage Changed', d: Math.max(0, o.d - 4), h: h(), p: { order_id: o.id, stage } })
    }
    if (!buyer || rng() < 0.5) ev.push({ n: 'Signed Up', d: c.signupD, h: h(), p: { source: weighted(['Website pop-up', 'Checkout', 'Outlet'], [60, 25, 15]) } })
    if (active) {
      const pv = int(0, 6)
      for (let k = 0; k < pv; k++) {
        ev.push({ n: 'Page Viewed', d: rng() < 0.6 ? int(0, 14) : int(0, 90), h: h(), p: { page_type: pick(['Home', 'Collection', 'Product', 'Cart', 'Blog']), device: weighted(['Mobile', 'Desktop', 'Tablet'], [72, 24, 4]), traffic_source: pick(['Instagram', 'Google', 'Direct', 'WhatsApp', 'Facebook']), url: '/' } })
      }
      const prv = int(0, 4)
      for (let k = 0; k < prv; k++) {
        const pr = pick(PRODUCTS)
        ev.push({ n: 'Product Viewed', d: rng() < 0.6 ? int(0, 14) : int(0, 90), h: h(), p: { product: pr.title, category: pr.category, collection: pr.collection, price: pr.price } })
      }
      if (rng() < 0.2) ev.push({ n: 'Collection Viewed', d: int(0, 60), h: h(), p: { collection: pick(COLLECTIONS) } })
      if (rng() < 0.1) ev.push({ n: 'Searched', d: int(0, 60), h: h(), p: { search_term: pick(['kurta', 'shawl', 'winter', 'trousers', 'eid']), results: int(0, 40) } })
      if (rng() < 0.2) {
        const pr = pick(PRODUCTS)
        const d = rng() < 0.6 ? int(0, 7) : int(8, 30)
        ev.push({ n: 'Added to Cart', d, h: h(), p: { product: pr.title, category: pr.category, collection: pr.collection, quantity: 1, price: pr.price, cart_total: pr.price } })
        if (rng() < 0.3) ev.push({ n: 'Checkout Started', d, h: h(), p: { cart_total: pr.price } })
      }
    }
    const touches = int(0, 4)
    for (let k = 0; k < touches; k++) {
      const src = pick(MSG_SOURCES)
      if (!c.consent[src.channel].optedIn) continue
      const d = int(1, 90)
      const base = { channel: src.channel, ref: src.ref }
      ev.push({ n: 'Message Sent', d, h: 10, p: base })
      if (rng() < 0.92) {
        ev.push({ n: 'Message Delivered', d, h: 10, p: base })
        if (src.channel !== 'sms' && rng() < 0.55) {
          ev.push({ n: 'Message Opened', d: Math.max(0, d - int(0, 2)), h: h(), p: base })
          if (rng() < 0.22) ev.push({ n: 'Message Clicked', d: Math.max(0, d - int(0, 2)), h: h(), p: base })
          if (src.channel === 'whatsapp' && rng() < 0.12) ev.push({ n: 'Message Replied', d: Math.max(0, d - int(0, 2)), h: h(), p: base })
        } else if (src.channel === 'sms' && rng() < 0.12) {
          ev.push({ n: 'Message Clicked', d: Math.max(0, d - int(0, 1)), h: h(), p: base })
        }
      }
    }
    return ev
  }

  const finish = (base: Omit<Customer, 'totalOrders' | 'totalSpent' | 'aov' | 'firstOrder' | 'lastOrder' | 'codOrders' | 'codRefused' | 'codReturnRate' | 'lifecycle' | 'rfm' | 'segments' | 'channelMix' | 'topCategories'> & Partial<Customer>, idx: number, orders: Order[], ev?: EvInst[]): Profile => {
    const delivered = orders.filter((o) => !o.refused && !o.returned)
    const totalSpent = delivered.reduce((s, o) => s + o.total, 0)
    const cod = orders.filter((o) => o.cod)
    const refused = cod.filter((o) => o.refused).length
    const returned = cod.filter((o) => o.returned).length
    const online = orders.filter((o) => o.store === 'online').length
    const instore = orders.length - online
    const firstD = orders.length ? orders[orders.length - 1].d : null
    const lastD = orders.length ? orders[0].d : null
    const lifecycle: Lifecycle = lastD === null ? 'new' : firstD! <= 30 ? 'new' : lastD <= 60 ? 'active' : lastD <= 120 ? 'at-risk' : 'lapsed'
    const catCount = new Map<string, number>()
    for (const o of orders) for (const c of o.cats) catCount.set(c, (catCount.get(c) ?? 0) + 1)
    const topCategories = [...catCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map((e) => e[0])
    const n = orders.length
    const p: Profile = {
      ...(base as Customer),
      idx,
      totalOrders: n,
      totalSpent,
      aov: delivered.length ? Math.round(totalSpent / delivered.length) : 0,
      firstOrder: firstD === null ? undefined : daysAgoToISO(firstD),
      lastOrder: lastD === null ? undefined : daysAgoToISO(lastD),
      channelMix: instore === 0 ? 'online' : online === 0 ? 'in-store' : 'both',
      codOrders: cod.length,
      codRefused: refused,
      codReturnRate: cod.length ? Math.round(((refused + returned) / cod.length) * 100) : 0,
      topCategories,
      rfm: { r: lastD === null ? 1 : lastD <= 30 ? 5 : lastD <= 60 ? 4 : lastD <= 120 ? 3 : lastD <= 240 ? 2 : 1, f: n >= 8 ? 5 : n >= 5 ? 4 : n >= 3 ? 3 : n >= 2 ? 2 : 1, m: 1 },
      lifecycle,
      segments: [],
      orders,
      ev: ev ?? [],
      sizes: [],
      colours: [],
      custom: {},
      spendPct: 100,
      signupD: isoToDaysAgo(base.signupDate),
      firstD, lastD,
      onlineOrders: online,
      instoreOrders: instore,
      codRefusedReturned: refused + returned,
    }
    return p
  }

  for (let i = 0; i < POOL_SIZE; i++) {
    if (i < mockCustomers.length) {
      const mc = mockCustomers[i]
      const orders = ordersFromAggregates(mc)
      const p = finish({ ...mc }, i, orders)
      // keep the hand-written aggregates of the five showcase customers
      Object.assign(p, { totalOrders: mc.totalOrders, totalSpent: mc.totalSpent, aov: mc.aov, firstOrder: mc.firstOrder, lastOrder: mc.lastOrder, codOrders: mc.codOrders, codRefused: mc.codRefused, codReturnRate: mc.codReturnRate, channelMix: mc.channelMix, topCategories: mc.topCategories, rfm: mc.rfm, lifecycle: mc.lifecycle, segments: mc.segments })
      p.codRefusedReturned = Math.round((mc.codReturnRate / 100) * mc.codOrders)
      p.ev = genEvents({ orders, signupD: p.signupD, city: mc.city, consent: mc.consent }, orders.length > 0, true)
      profiles.push(p)
      continue
    }
    const female = rng() < 0.5
    const first = pick(female ? FIRST_F : FIRST_M)
    const last = pick(LAST)
    const city = weighted(CITIES, CITY_WEIGHTS)
    const buyer = rng() < 0.82
    const mr = rng()
    const mode = mr < 0.13 ? 'in-store' : mr < 0.33 ? 'both' : 'online'
    const risky = rng() < 0.06
    const orders = makeOrders(i, buyer, mode, risky)
    const signupD = orders.length ? Math.min(orders[orders.length - 1].d + int(0, 60), 1500) : int(1, 700)
    const hasEmail = rng() < 0.72
    const consentDate = daysAgoToISO(Math.max(0, signupD - int(0, 3)))
    const opt = (p: number, ok = true) => ({ optedIn: ok && rng() < p, date: consentDate, source: pick(SOURCES) })
    const consent = { whatsapp: opt(0.85), sms: opt(0.9), email: opt(0.78, hasEmail), push: opt(0.06), popup: opt(0.3) }
    const email = hasEmail ? `${first.toLowerCase()}.${last.toLowerCase()}${i}@example.com` : undefined
    const base = {
      id: `c${i + 1}`,
      name: `${first} ${last}`,
      phone: fmtPhone(PREFIXES[i % PREFIXES.length], (i * 7919 + 1234567) % 10_000_000),
      email, city,
      gender: female ? 'female' as const : 'male' as const,
      language: rng() < 0.22 ? 'Urdu' as const : 'English' as const,
      birthday: rng() < 0.6 ? `${int(1985, 2004)}-${String(int(1, 12)).padStart(2, '0')}-${String(int(1, 28)).padStart(2, '0')}` : undefined,
      signupDate: daysAgoToISO(signupD),
      consent,
    }
    const active = rng() < 0.75 && mode !== 'in-store'
    const p = finish(base, i, orders)
    p.ev = genEvents({ orders, signupD, city, consent }, buyer, active)
    profiles.push(p)
  }

  // Seed a few duplicate profiles (same person via a different source) for the merge flow.
  const dupSources = [0, 1, 7, 42, 311, 1204, 2750, 6001]
  dupSources.forEach((srcIdx, k) => {
    const s = profiles[srcIdx]
    const idx = profiles.length
    const orders: Order[] = [{ id: `MD-9${k}00${k}`, d: 40 + k * 9, total: 2900 + k * 300, cod: true, store: 'online', cats: ['Shirts'], items: ['Classic Oxford Shirt'] }]
    const email = k % 2 === 0 ? undefined : s.email
    const p = finish({
      id: `c${idx + 1}`,
      name: s.name,
      phone: fmtPhone('34' + (k % 8), 7_000_000 + k * 1111),
      email, city: s.city, gender: s.gender, language: s.language,
      signupDate: daysAgoToISO(60 + k * 9),
      consent: { whatsapp: { optedIn: true, date: daysAgoToISO(60), source: 'WhatsApp chatbot' }, sms: { optedIn: false }, email: { optedIn: !!email, date: daysAgoToISO(60), source: 'Website pop-up' }, push: { optedIn: false }, popup: { optedIn: false } },
    }, idx, orders)
    p.ev = genEvents({ orders, signupD: p.signupD, city: s.city, consent: p.consent }, true, true)
    p.duplicateOf = s.id
    profiles.push(p)
  })

  // Spend ranking + monetary score + custom fields.
  const order = profiles.map((p) => p).sort((a, b) => b.totalSpent - a.totalSpent)
  order.forEach((p, i) => {
    p.spendPct = Math.max(1, Math.ceil(((i + 1) / profiles.length) * 100))
    p.rfm.m = p.totalSpent === 0 ? 1 : p.spendPct <= 10 ? 5 : p.spendPct <= 30 ? 4 : p.spendPct <= 55 ? 3 : 2
  })
  for (const p of profiles) {
    const r = mulberry32(p.idx + 99)
    p.sizes = p.orders.length || p.ev.length ? [SIZES[Math.floor(r() * SIZES.length)]] : []
    p.colours = p.orders.length ? [COLOURS[Math.floor(r() * COLOURS.length)], COLOURS[Math.floor(r() * COLOURS.length)]].filter((c, i, a) => a.indexOf(c) === i) : []
    p.custom = { 'Preferred size': p.sizes[0] ?? '', 'Referral source': REFERRALS[Math.floor(r() * REFERRALS.length)] }
    if (!p.sizes.length) delete p.custom['Preferred size']
  }

  POOL = profiles
  BY_ID = new Map(profiles.map((p) => [p.id, p]))
}

function ordersFromAggregates(c: Customer): Order[] {
  const n = c.totalOrders
  if (!n || !c.firstOrder || !c.lastOrder) return []
  const first = isoToDaysAgo(c.firstOrder)
  const last = isoToDaysAgo(c.lastOrder)
  const out: Order[] = []
  for (let k = 0; k < n; k++) {
    const d = n === 1 ? last : Math.round(last + ((first - last) * k) / (n - 1))
    const store: 'online' | 'in-store' = c.channelMix === 'in-store' ? 'in-store' : c.channelMix === 'both' ? (k % 2 ? 'in-store' : 'online') : 'online'
    const cod = k < c.codOrders
    const cat = c.topCategories[k % c.topCategories.length]
    const pr = PRODUCTS.find((p) => p.category === cat) ?? PRODUCTS[0]
    out.push({ id: `MD-${10400 + parseInt(c.id.slice(1), 10) * 7 + k}`, d, total: Math.round(c.totalSpent / n), cod, store, refused: cod && k < c.codRefused, cats: [cat], items: [pr.title] })
  }
  return out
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
    const src = MSG_SOURCES.find((s) => s.ref === ref && s.channel === channel)!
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
  if (p.id === 'c1') return mockTimeline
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
