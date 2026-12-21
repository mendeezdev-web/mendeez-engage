// Report computations. Every figure is derived from the data collections (campaigns, journeys, customers,
// the event log). While those are empty, every function returns zeros or empty lists and the pages show
// "No data yet" states. "Today" in the app is 2026-12-20.
import { campaigns, customers, segments } from '@/data/collections'
import type { Channel, Lifecycle } from '@/data/types'
import { TODAY } from '@/lib/dates'
import { channelMeta } from '@/components/app/channel'

const DAY = 86_400_000
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function fmtDay(ms: number) {
  const d = new Date(ms)
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`
}

/** Parses an ISO date or date-time. Returns NaN for anything unparseable. */
export function parseTime(iso: string | undefined) {
  return iso ? Date.parse(iso) : NaN
}

export interface Bucket {
  i: number
  label: string
  from: number // inclusive, ms
  to: number // exclusive, ms
}

/** Daily buckets for ranges up to a month, weekly after that. `endAgo` shifts the window back from today. */
export function buckets(days: number, endAgo = 0): Bucket[] {
  const step = days > 31 ? 7 : 1
  const n = Math.max(1, Math.ceil(days / step))
  return Array.from({ length: n }, (_, i) => {
    const endOff = (n - 1 - i) * step + endAgo
    const to = TODAY - endOff * DAY + DAY
    const from = to - step * DAY
    return { i, label: fmtDay(from + (step - 1) * DAY), from, to }
  })
}

const bucketOf = (bs: Bucket[], t: number) => (Number.isFinite(t) ? bs.find((b) => t >= b.from && t < b.to) : undefined)

export const channelList: Channel[] = ['whatsapp', 'sms', 'email', 'push', 'popup']

/** Start (inclusive) and end (exclusive) of a report range in ms. */
export function rangeWindow(days: number, endAgo = 0) {
  const to = TODAY - endAgo * DAY + DAY
  return { from: to - days * DAY, to }
}

const campaignTime = (c: { sendAt?: string; createdAt: string }) => parseTime(c.sendAt ?? c.createdAt)

/** Campaigns sent or created inside the range. */
export function campaignsInRange(days: number, endAgo = 0) {
  const w = rangeWindow(days, endAgo)
  return campaigns.filter((c) => {
    const t = campaignTime(c)
    return t >= w.from && t < w.to
  })
}

// ---------- Channel stats ----------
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

export function channelStats(days: number, endAgo = 0): ChannelRow[] {
  const inRange = campaignsInRange(days, endAgo)
  return channelList.map((channel) => {
    const rows = inRange.filter((c) => c.channel === channel)
    const sum = (k: 'sent' | 'delivered' | 'opened' | 'clicked' | 'conversions' | 'revenue' | 'cost') => rows.reduce((s, c) => s + (c[k] || 0), 0)
    const revenue = sum('revenue')
    const cost = sum('cost')
    return { channel, sent: sum('sent'), delivered: sum('delivered'), opened: sum('opened'), clicked: sum('clicked'), converted: sum('conversions'), revenue, cost, roas: cost > 0 ? revenue / cost : 0 }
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

const metricKey: Record<ChannelMetric, 'sent' | 'delivered' | 'opened' | 'clicked' | 'conversions' | 'revenue'> = { sent: 'sent', delivered: 'delivered', opened: 'opened', clicked: 'clicked', converted: 'conversions', revenue: 'revenue' }

export function channelTrend(days: number, metric: ChannelMetric, endAgo = 0): DailyChannelPoint[] {
  const bs = buckets(days, endAgo)
  const out: DailyChannelPoint[] = bs.map((b) => ({ label: b.label, whatsapp: 0, sms: 0, email: 0, push: 0, popup: 0 }))
  for (const c of campaigns) {
    const b = bucketOf(bs, campaignTime(c))
    if (b) out[b.i][c.channel] += c[metricKey[metric]] || 0
  }
  return out
}

/** True when any numeric field other than the label is non-zero. */
export function hasValues(rows: object[]) {
  return rows.some((r) => Object.entries(r).some(([k, v]) => k !== 'label' && typeof v === 'number' && v !== 0))
}

// ---------- Dashboard ----------
export interface RevenuePoint {
  label: string
  platform: number
  conversions: number
}

export function revenueSeries(days: number, endAgo = 0): RevenuePoint[] {
  const bs = buckets(days, endAgo)
  const out: RevenuePoint[] = bs.map((b) => ({ label: b.label, platform: 0, conversions: 0 }))
  for (const c of campaigns) {
    const b = bucketOf(bs, campaignTime(c))
    if (b) {
      out[b.i].platform += c.revenue || 0
      out[b.i].conversions += c.conversions || 0
    }
  }
  return out
}

export const lifecycleKeys: { key: Lifecycle; label: string }[] = [
  { key: 'new', label: 'New' },
  { key: 'active', label: 'Active' },
  { key: 'at-risk', label: 'At risk' },
  { key: 'lapsed', label: 'Lapsed' },
]

/** Current number of customers in each lifecycle stage. */
export function lifecycleCounts() {
  return lifecycleKeys.map((k) => ({ key: k.key, label: k.label, count: customers.filter((c) => c.lifecycle === k.key).length }))
}

export function audienceGrowth(days: number, endAgo = 0) {
  const bs = buckets(days, endAgo)
  const times = customers.map((c) => parseTime(c.signupDate)).filter(Number.isFinite)
  return bs.map((b) => ({
    label: b.label,
    added: times.filter((t) => t >= b.from && t < b.to).length,
    total: times.filter((t) => t < b.to).length,
  }))
}

export function optStats(days: number, endAgo = 0) {
  const w = rangeWindow(days, endAgo)
  return (['whatsapp', 'sms', 'email', 'push'] as const).map((c) => {
    const optedIn = customers.filter((x) => x.consent[c]?.optedIn)
    const recent = optedIn.filter((x) => {
      const t = parseTime(x.consent[c].date)
      return t >= w.from && t < w.to
    })
    return {
      channel: c,
      label: channelMeta[c].label,
      optedIn: optedIn.length,
      optIns: recent.length,
      optOuts: customers.filter((x) => {
        const k = x.consent[c]
        const t = parseTime(k?.date)
        return k && !k.optedIn && t >= w.from && t < w.to
      }).length,
      optInRate: customers.length > 0 ? (optedIn.length / customers.length) * 100 : 0,
    }
  })
}

/** Cash on delivery history from customer records. */
export function codStats() {
  const orders = customers.reduce((s, c) => s + c.codOrders, 0)
  const refused = customers.reduce((s, c) => s + c.codRefused, 0)
  return { orders, refused, accepted: Math.max(0, orders - refused), customers: customers.filter((c) => c.codOrders > 0).length }
}

// ---------- Events ----------
/** An event received from the website, Shopify, OMS or messaging. Empty until the event stream is connected. */
export interface LoggedEvent {
  name: string
  at: string // ISO
  customerId?: string
  props: Record<string, string>
}
export const eventLog: LoggedEvent[] = []

export interface EventFilter {
  name: string
  segmentId: string // 'all' or a segment id
  propKey?: string
  propVal?: string
}

/** Events that match a name, segment and property filter. */
export function filterEvents(f: EventFilter): LoggedEvent[] {
  const members = f.segmentId === 'all' ? null : new Set(customers.filter((c) => c.segments.includes(f.segmentId)).map((c) => c.id))
  return eventLog.filter((e) => {
    if (e.name !== f.name) return false
    if (members && (!e.customerId || !members.has(e.customerId))) return false
    if (f.propKey && f.propVal && e.props[f.propKey] !== f.propVal) return false
    return true
  })
}

export function eventSeries(events: LoggedEvent[], days: number, measure: 'total' | 'unique', endAgo = 0) {
  const bs = buckets(days, endAgo)
  const seen: Set<string>[] = bs.map(() => new Set())
  const counts = bs.map(() => 0)
  events.forEach((e, idx) => {
    const b = bucketOf(bs, parseTime(e.at))
    if (!b) return
    if (measure === 'total') counts[b.i]++
    else seen[b.i].add(e.customerId ?? `anon-${idx}`)
  })
  return bs.map((b) => ({ label: b.label, count: measure === 'total' ? counts[b.i] : seen[b.i].size }))
}

/** Value counts of one property across events, largest first. */
export function propertyBreakdown(events: LoggedEvent[], key: string) {
  const m = new Map<string, number>()
  for (const e of events) {
    const v = e.props[key]
    if (v !== undefined) m.set(v, (m.get(v) ?? 0) + 1)
  }
  const total = [...m.values()].reduce((s, n) => s + n, 0)
  return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([value, count]) => ({ value, count, share: total > 0 ? Math.round((count / total) * 1000) / 10 : 0 }))
}

/** Distinct values seen for a property, for the property value filter. */
export function propertyValuesSeen(name: string, key: string) {
  return [...new Set(eventLog.filter((e) => e.name === name && e.props[key] !== undefined).map((e) => e.props[key]))].sort()
}

// ---------- Funnels ----------
export const segmentOptions: { id: string; name: string }[] = [{ id: 'all', name: 'All customers' }, ...segments.map((s) => ({ id: s.id, name: s.name }))]

export function formatDuration(mins: number) {
  if (!Number.isFinite(mins)) return '\u2013'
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

const median = (xs: number[]) => {
  if (xs.length === 0) return 0
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/**
 * Customers who did each step in order. Step 1 must fall in [from, to); later steps must follow the previous
 * step and happen within `windowDays` of step 1. Only events tied to a customer are counted.
 */
export function computeFunnel(steps: string[], segmentId: string, from: number, to: number, windowDays: number): FunnelStep[] {
  const members = segmentId === 'all' ? null : new Set(customers.filter((c) => c.segments.includes(segmentId)).map((c) => c.id))
  const byCustomer = new Map<string, { name: string; t: number }[]>()
  for (const e of eventLog) {
    if (!e.customerId || (members && !members.has(e.customerId))) continue
    const t = parseTime(e.at)
    if (!Number.isFinite(t)) continue
    const list = byCustomer.get(e.customerId) ?? []
    list.push({ name: e.name, t })
    byCustomer.set(e.customerId, list)
  }
  const counts = steps.map(() => 0)
  const gaps: number[][] = steps.map(() => [])
  for (const list of byCustomer.values()) {
    list.sort((a, b) => a.t - b.t)
    const start = list.find((x) => x.name === steps[0] && x.t >= from && x.t < to)
    if (!start) continue
    counts[0]++
    let last = start.t
    for (let i = 1; i < steps.length; i++) {
      const next = list.find((x) => x.name === steps[i] && x.t >= last && x.t <= start.t + windowDays * DAY)
      if (!next) break
      counts[i]++
      gaps[i].push((next.t - last) / 60_000)
      last = next.t
    }
  }
  return steps.map((event, i) => {
    const count = counts[i]
    const prev = i === 0 ? count : counts[i - 1]
    return {
      event,
      count,
      pctOfFirst: counts[0] > 0 ? (count / counts[0]) * 100 : 0,
      pctOfPrev: i === 0 ? 100 : prev > 0 ? (count / prev) * 100 : 0,
      dropped: i === 0 ? 0 : prev - count,
      dropPct: i === 0 ? 0 : prev > 0 ? ((prev - count) / prev) * 100 : 0,
      medianMins: median(gaps[i]),
    }
  })
}
