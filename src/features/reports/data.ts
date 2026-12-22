// Report types and pure helpers. Every figure comes from the /api/admin/reports/* routes (src/server/admin/reports.ts);
// nothing here invents data. Days are Asia/Karachi calendar days written "YYYY-MM-DD".

export type Channel = 'whatsapp' | 'sms' | 'email' | 'push' | 'popup'
export const channelList: Channel[] = ['whatsapp', 'sms', 'email', 'push', 'popup']

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "5 Dec" from a UTC millisecond timestamp. */
export function fmtDay(ms: number) {
  const d = new Date(ms)
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`
}

/** "5 Dec" from "2026-12-05". */
export const dayLabel = (day: string) => fmtDay(Date.parse(`${day}T00:00:00Z`))

// ---------- API shapes ----------
export interface ApiRange { from: string; to: string; days: number; tz: string }

export interface Counts { sent: number; delivered: number; read: number; clicked: number; replied: number; failed: number; conversions: number; revenue: number }
export type ChannelRow = { channel: Channel } & Counts
export type DailyChannelRow = { day: string } & Record<Channel, Counts>

export interface DashboardData {
  range: ApiRange
  truncated: boolean
  totals: { revenue: number; conversions: number; messagesSent: number; onlineRevenue: number; onlineOrders: number; platformSharePct: number | null }
  series: Array<{ day: string; revenue: number; conversions: number; messagesSent: number; onlineRevenue: number; onlineOrders: number }>
  channels: ChannelRow[]
  audience: {
    total: number
    totalBeforeRange: number
    newProfiles: number
    growth: Array<{ day: string; added: number }>
    lifecycle: Array<{ key: 'new' | 'active' | 'at-risk' | 'lapsed'; count: number }>
    consent: Array<{ channel: 'whatsapp' | 'sms' | 'email' | 'push'; optedIn: number; optedOut: number; optInsInRange: number; optOutsInRange: number }>
  }
  cod: { orders: number; confirmed: number; cancelled: number; addressChanged: number; unconfirmed: number }
  topCampaigns: Array<{ id: string; name: string; status: string; channel: Channel | null } & Counts>
  topJourneys: Array<{ id: string; name: string; status: string } & Counts>
}

export interface ChannelReportData {
  range: ApiRange
  truncated: boolean
  channels: ChannelRow[]
  daily: DailyChannelRow[]
  campaigns: Array<{ id: string; name: string; status: string; channel: Channel | null } & Counts>
  journeys: Array<{ id: string; name: string; status: string } & Counts>
  moreCampaigns: number
  moreJourneys: number
}

export interface EventOption { name: string; properties: string[]; source: string; sourceLabel: string; builtin: boolean; count30d: number; customers30d: number; lastAt: string | null }
export interface SegmentOption { id: string; name: string; size: number }
export interface ReportOptions { events: EventOption[]; segments: SegmentOption[] }

export interface ValueCount { value: string; count: number; share: number }
export interface EventAnalyticsData {
  range: ApiRange
  name: string
  truncated: boolean
  series: Array<{ day: string; total: number; unique: number }>
  total: number
  unique: number
  previous: { total: number; unique: number }
  breakdown: ValueCount[]
  propertyValues: Record<string, ValueCount[]>
  sampled: boolean
}

export interface FunnelStep { event: string; count: number; pctOfFirst: number; pctOfPrev: number; dropped: number; dropPct: number; medianMins: number }
export interface FunnelData {
  range: ApiRange
  truncated: boolean
  windowDays: number
  steps: FunnelStep[]
  overall: number
  bySegment?: Array<{ id: string; name: string; steps: FunnelStep[]; overall: number }>
  byDate?: Array<{ label: string; entered: number; completed: number; overall: number }>
}

// ---------- helpers ----------
/** True when any numeric field other than the keys listed in `skip` is non-zero. */
export function hasValues(rows: object[], skip: string[] = ['label', 'day']) {
  return rows.some((r) => Object.entries(r).some(([k, v]) => !skip.includes(k) && typeof v === 'number' && v !== 0))
}

export type ChartPoint = Record<string, string | number>

/**
 * Daily rows as chart points: one point per day up to a month, one per 7 days after that (the last bucket ends on the last day).
 * `sum` lists numeric fields added up inside a bucket; `last` lists fields that take the bucket's last value (running totals).
 */
export function toPoints<T extends { day: string }>(rows: T[], sum: Array<keyof T & string>, last: Array<keyof T & string> = []): ChartPoint[] {
  const step = rows.length > 31 ? 7 : 1
  const out: ChartPoint[] = []
  for (let end = rows.length; end > 0; end -= step) {
    const chunk = rows.slice(Math.max(0, end - step), end)
    const p: ChartPoint = { label: dayLabel(chunk[chunk.length - 1].day) }
    for (const k of sum) p[k] = chunk.reduce((s, r) => s + (Number(r[k]) || 0), 0)
    for (const k of last) p[k] = Number(chunk[chunk.length - 1][k]) || 0
    out.unshift(p)
  }
  return out
}

/** Running total: `base` plus the cumulative sum of `added`. */
export function cumulative(base: number, added: number[]): number[] {
  let t = base
  return added.map((n) => (t += n))
}

export const rate = (n: number, d: number) => (d > 0 ? (n / d) * 100 : NaN)

export function formatDuration(mins: number) {
  if (!Number.isFinite(mins)) return '\u2013'
  if (mins < 1) return '< 1 min'
  if (mins < 60) return `${Math.round(mins)} min`
  if (mins < 1440) return `${Math.floor(mins / 60)} h ${Math.round(mins % 60)} min`
  return `${(mins / 1440).toFixed(1)} days`
}

export const sumCounts = (rows: Counts[]): Counts =>
  rows.reduce((a, r) => ({ sent: a.sent + r.sent, delivered: a.delivered + r.delivered, read: a.read + r.read, clicked: a.clicked + r.clicked, replied: a.replied + r.replied, failed: a.failed + r.failed, conversions: a.conversions + r.conversions, revenue: a.revenue + r.revenue }), { sent: 0, delivered: 0, read: 0, clicked: 0, replied: 0, failed: 0, conversions: 0, revenue: 0 })
