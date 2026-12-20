// Deterministic mock analytics data for the Reports area. "Today" in the app is 2026-12-20.
import { MESSAGE_COST } from '@/data/rates'
import type { Channel, Lifecycle } from '@/data/types'
import { TODAY } from '@/lib/dates'
import { channelMeta } from '@/components/app/channel'

const DAY = 86_400_000
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function fmtDay(ms: number) {
  const d = new Date(ms)
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`
}

/** Pseudo-random in [0,1) that is stable between server and client renders. */
export function noise(k: number, seed = 1) {
  const x = Math.sin(k * 12.9898 + seed * 78.233) * 43758.5453
  return x - Math.floor(x)
}

export function hashStr(s: string) {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) % 100003
  return h
}

export interface Bucket {
  i: number
  label: string
  k: number // approximate day index in the year
  width: number // days covered by this bucket
}

/** Daily buckets for ranges up to a month, weekly after that. */
/** `endAgo` shifts the window back from today (custom date ranges). */
export function buckets(days: number, endAgo = 0): Bucket[] {
  const step = days > 31 ? 7 : 1
  const n = Math.ceil(days / step)
  return Array.from({ length: n }, (_, i) => {
    const endOff = (n - 1 - i) * step + endAgo
    return { i, label: fmtDay(TODAY - endOff * DAY), k: 354 - endOff - (step - 1) / 2, width: step }
  })
}

export const channelList: Channel[] = ['whatsapp', 'sms', 'email', 'push', 'popup']

// ---------- Channel stats (30 day base) ----------
interface ChannelBase {
  sent: number
  delivered: number // % of sent
  opened: number // % of delivered (read / open)
  clicked: number // % of delivered
  convRate: number // % of clicked
  aov: number
  costPerMsg: number
}
const channelBase: Record<Channel, ChannelBase> = {
  whatsapp: { sent: 168_000, delivered: 96.2, opened: 74.5, clicked: 23.4, convRate: 8.1, aov: 7_400, costPerMsg: MESSAGE_COST.whatsappMarketing },
  sms: { sent: 212_000, delivered: 97.1, opened: 0, clicked: 10.2, convRate: 6.4, aov: 6_900, costPerMsg: MESSAGE_COST.smsPart },
  email: { sent: 301_000, delivered: 98.4, opened: 31.2, clicked: 3.9, convRate: 7.3, aov: 8_100, costPerMsg: MESSAGE_COST.email },
  push: { sent: 41_000, delivered: 88.0, opened: 11.6, clicked: 5.2, convRate: 6.0, aov: 5_900, costPerMsg: 0 },
  popup: { sent: 520_000, delivered: 100, opened: 100, clicked: 11.7, convRate: 24.3, aov: 6_100, costPerMsg: 0 },
}

export interface ChannelRow {
  channel: Channel
  sent: number
  delivered: number
  opened: number
  clicked: number
  converted: number
  revenue: number
  cost: number
  roas: number
}

export function channelStats(days: number): ChannelRow[] {
  const f = days / 30
  return channelList.map((c) => {
    const b = channelBase[c]
    const sent = Math.round(b.sent * f)
    const delivered = Math.round((sent * b.delivered) / 100)
    const opened = Math.round((delivered * b.opened) / 100)
    const clicked = Math.round((delivered * b.clicked) / 100)
    const converted = Math.round((clicked * b.convRate) / 100)
    const revenue = converted * b.aov
    const cost = Math.round(sent * b.costPerMsg)
    return { channel: c, sent, delivered, opened, clicked, converted, revenue, cost, roas: cost > 0 ? revenue / cost : 0 }
  })
}

export interface DailyChannelPoint {
  label: string
  whatsapp: number
  sms: number
  email: number
  push: number
  popup: number
}
export type ChannelMetric = 'sent' | 'delivered' | 'opened' | 'clicked' | 'converted' | 'revenue'

export function channelTrend(days: number, metric: ChannelMetric, endAgo = 0): DailyChannelPoint[] {
  const per30 = channelStats(30)
  const bs = buckets(days, endAgo)
  return bs.map((b) => {
    const p: DailyChannelPoint = { label: b.label, whatsapp: 0, sms: 0, email: 0, push: 0, popup: 0 }
    per30.forEach((row, idx) => {
      const wave = 1 + 0.18 * Math.sin(b.k / 3 + idx) + 0.12 * (noise(b.k, idx + 3) - 0.5)
      p[row.channel] = Math.round((row[metric] / 30) * b.width * wave)
    })
    return p
  })
}

// ---------- Dashboard ----------
export interface RevenuePoint {
  label: string
  platform: number
  other: number
  share: number
  conversions: number
}

function platformRevenueAt(k: number) {
  return 390_000 + 55_000 * Math.sin(k / 3.1) + 1_200 * (k - 300) + 40_000 * (noise(k, 1) - 0.5)
}

export function revenueSeries(days: number, endAgo = 0): RevenuePoint[] {
  return buckets(days, endAgo).map((b) => {
    const platform = Math.round(platformRevenueAt(b.k) * b.width)
    const shareP = 0.31 + 0.04 * Math.sin(b.k / 21) + 0.02 * (noise(b.k, 5) - 0.5)
    const total = Math.round(platform / shareP)
    return {
      label: b.label,
      platform,
      other: total - platform,
      share: Math.round(shareP * 1000) / 10,
      conversions: Math.round((platform / 3_250) * (0.95 + 0.1 * noise(b.k, 9))),
    }
  })
}

export function monthlyRevenueShare() {
  const months = ['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  return months.map((m, i) => {
    const platform = Math.round(10_400_000 + i * 780_000 + 600_000 * noise(i, 4) + (m === 'Nov' ? 3_200_000 : 0))
    const share = 27 + i * 1.3 + (m === 'Nov' ? 3 : 0)
    return { label: m, platform, other: Math.round(platform / (share / 100)) - platform, share: Math.round(share * 10) / 10 }
  })
}

export const lifecycleKeys: { key: Lifecycle; label: string }[] = [
  { key: 'new', label: 'New' },
  { key: 'active', label: 'Active' },
  { key: 'at-risk', label: 'At risk' },
  { key: 'lapsed', label: 'Lapsed' },
]

export function lifecycleSeries(days: number, endAgo = 0) {
  const bs = buckets(days, endAgo)
  return bs.map((b) => {
    const g = b.k - 300
    return {
      label: b.label,
      new: Math.round(1_900 + g * 8 + 160 * Math.sin(b.k / 4) + 80 * noise(b.k, 11)),
      active: Math.round(21_000 + g * 55 + 300 * Math.sin(b.k / 6)),
      'at-risk': Math.round(6_000 + g * 7 + 90 * noise(b.k, 12)),
      lapsed: Math.round(13_000 + g * 22 + 110 * noise(b.k, 13)),
    }
  })
}

export function audienceGrowth(days: number, endAgo = 0) {
  let total = 61_200 - (days / 30) * 1_900
  return buckets(days, endAgo).map((b) => {
    const added = Math.round((60 + 12 * Math.sin(b.k / 5) + 14 * noise(b.k, 21)) * b.width)
    total += added
    return { label: b.label, added, total: Math.round(total) }
  })
}

export function optStats(days: number) {
  const f = days / 30
  const base: Record<Exclude<Channel, 'popup'>, { base: number; ins: number; outs: number; total: number }> = {
    whatsapp: { base: 58_400, ins: 3_120, outs: 210, total: 71_500 },
    sms: { base: 61_200, ins: 2_870, outs: 540, total: 71_500 },
    email: { base: 29_800, ins: 4_210, outs: 690, total: 71_500 },
    push: { base: 3_900, ins: 610, outs: 140, total: 71_500 },
  }
  return (Object.keys(base) as (keyof typeof base)[]).map((c) => {
    const x = base[c]
    return {
      channel: c,
      label: channelMeta[c].label,
      optedIn: x.base,
      optIns: Math.round(x.ins * f),
      optOuts: Math.round(x.outs * f),
      optInRate: Math.round((x.base / x.total) * 1000) / 10,
    }
  })
}

export function codStats(days: number) {
  const orders = Math.round(6_200 * (days / 30))
  const parts = [
    { key: 'confirmed', label: 'Confirmed', pct: 0.612 },
    { key: 'cancelled', label: 'Cancelled', pct: 0.088 },
    { key: 'changed', label: 'Changed', pct: 0.057 },
    { key: 'unconfirmed', label: 'Unconfirmed', pct: 0.243 },
  ]
  return {
    orders,
    parts: parts.map((p) => ({ ...p, count: Math.round(orders * p.pct), pct: p.pct * 100 })),
    returnConfirmed: 6.8,
    returnUnconfirmed: 27.4,
    prepaidSkipped: Math.round(2_900 * (days / 30)),
  }
}

// ---------- Events ----------
export const propertyValues: Record<string, [string, number][]> = {
  url: [['/collections/winter', 31], ['/products/winter-embroidered-kurta', 22], ['/', 19], ['/collections/essentials', 16], ['/cart', 12]],
  page_type: [['Product', 34], ['Collection', 26], ['Home', 19], ['Cart', 12], ['Blog', 9]],
  traffic_source: [['Direct', 29], ['Instagram', 24], ['WhatsApp campaign', 17], ['Google', 16], ['Email', 9], ['Facebook', 5]],
  device: [['Mobile', 74], ['Desktop', 21], ['Tablet', 5]],
  product: [['Winter Embroidered Kurta', 31], ['Wool Blend Shawl', 24], ['Slim Fit Trousers', 22], ['Classic Oxford Shirt', 14], ['Cotton Dupatta', 9]],
  variant: [['M', 34], ['L', 29], ['S', 18], ['XL', 12], ['XS', 7]],
  category: [['Kurta', 36], ['Shawls', 21], ['Trousers', 19], ['Shirts', 16], ['Accessories', 8]],
  collection: [['Winter 2026', 52], ['Essentials', 31], ['White Friday', 17]],
  price: [['Under Rs 3,000', 18], ['Rs 3,000 - 5,000', 47], ['Rs 5,000 - 8,000', 26], ['Over Rs 8,000', 9]],
  search_term: [['kurta', 26], ['shawl', 17], ['winter', 15], ['trouser', 12], ['gift', 8]],
  results: [['0 results', 7], ['1 - 10', 41], ['11 - 50', 52]],
  quantity: [['1', 71], ['2', 21], ['3+', 8]],
  cart_total: [['Under Rs 5,000', 38], ['Rs 5,000 - 10,000', 44], ['Over Rs 10,000', 18]],
  items: [['1 item', 52], ['2 items', 31], ['3+ items', 17]],
  order_id: [['Web orders', 61], ['App/Chat orders', 25], ['Outlet orders', 14]],
  categories: [['Kurta', 38], ['Shawls', 22], ['Trousers', 22], ['Shirts', 18]],
  total: [['Under Rs 5,000', 31], ['Rs 5,000 - 10,000', 46], ['Over Rs 10,000', 23]],
  discount: [['No discount', 54], ['Sale price', 31], ['Voucher code', 15]],
  payment_method: [['COD', 68], ['Card', 21], ['Wallet', 11]],
  city: [['Lahore', 29], ['Karachi', 27], ['Islamabad', 14], ['Faisalabad', 9], ['Other', 21]],
  stage: [['Approved', 24], ['Booked', 22], ['Dispatched', 21], ['Delivered', 26], ['Returned', 7]],
  source: [['Pop-up', 41], ['Checkout', 33], ['Footer form', 17], ['WhatsApp', 9]],
  channel: [['WhatsApp', 40], ['SMS', 30], ['Email', 24], ['Push', 6]],
  campaign_id: [['Winter Kurta Launch', 44], ['Weekly Bestsellers', 33], ['New Customer Pop-up', 23]],
}

export function eventSeries(base30: number, days: number, factor: number, seed: number, endAgo = 0) {
  return buckets(days, endAgo).map((b) => {
    const wave = 1 + 0.16 * Math.sin(b.k / 3 + seed) + 0.1 * (noise(b.k, seed) - 0.5) + (b.k - 340) * 0.0035
    return { label: b.label, count: Math.round((base30 / 30) * b.width * factor * wave) }
  })
}

// ---------- Funnels ----------
export const segmentFactors: { id: string; name: string; factor: number }[] = [
  { id: 'all', name: 'All customers', factor: 1 },
  { id: 's1', name: 'New customers', factor: 0.14 },
  { id: 's2', name: 'Repeat buyers', factor: 0.31 },
  { id: 's3', name: 'VIP', factor: 0.12 },
  { id: 's4', name: 'At risk', factor: 0.1 },
  { id: 's5', name: 'Lapsed', factor: 0.16 },
  { id: 's6', name: 'Cart abandoners', factor: 0.06 },
  { id: 's7', name: 'High COD risk', factor: 0.04 },
  { id: 's9', name: 'Never bought', factor: 0.19 },
  { id: 's10', name: '60+ days no order', factor: 0.3 },
]

export function formatDuration(mins: number) {
  if (mins < 1) return '< 1 min'
  if (mins < 60) return `${Math.round(mins)} min`
  if (mins < 1440) return `${Math.floor(mins / 60)} h ${Math.round(mins % 60)} min`
  return `${(mins / 1440).toFixed(1)} days`
}

export interface FunnelStep {
  event: string
  count: number
  pctOfFirst: number
  pctOfPrev: number
  dropped: number
  dropPct: number
  medianMins: number
}

export function computeFunnel(steps: string[], counts30: Record<string, number>, segFactor: number, segKey: string, days: number, seed = 0): FunnelStep[] {
  const f = (days / 30) * segFactor
  const out: FunnelStep[] = []
  let prev = 0
  steps.forEach((e, i) => {
    let count: number
    if (i === 0) {
      count = Math.round((counts30[e] ?? 10_000) * f * 0.31) // unique users
    } else {
      const ratio = (counts30[e] ?? 5_000) / (counts30[steps[i - 1]] ?? 5_000)
      let rate = ratio < 1 ? Math.min(0.9, ratio * 1.1) : 0.32 + 0.2 * noise(hashStr(e + steps[i - 1]), 2)
      const m = segKey === 'all' ? 1 : 0.78 + 0.5 * noise(hashStr(segKey + e), 3)
      rate = Math.min(0.97, Math.max(0.01, rate * m * (1 + seed * 0.03)))
      count = Math.round(prev * rate)
    }
    const first = out[0]?.count ?? count
    out.push({
      event: e,
      count,
      pctOfFirst: first > 0 ? (count / first) * 100 : 0,
      pctOfPrev: i === 0 ? 100 : prev > 0 ? (count / prev) * 100 : 0,
      dropped: i === 0 ? 0 : prev - count,
      dropPct: i === 0 ? 0 : prev > 0 ? ((prev - count) / prev) * 100 : 0,
      medianMins: i === 0 ? 0 : 3 + noise(hashStr(e), 7) * 90 * i,
    })
    prev = count
  })
  return out
}
