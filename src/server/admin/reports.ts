// Read-only reporting for the dashboard screens (Reports, Events, Home). Framework-free: takes a `Db`, so tests inject MemoryDb.
//
// Everything is bounded: date ranges are capped at 366 days, row reads at MAX_* rows (the response says `truncated: true` when a cap is hit),
// and aggregates use the reporting views of migration 0007 where they exist. Days are Asia/Karachi calendar days (UTC+5, no DST).
// Nothing here invents numbers: no cost, no ROAS, no estimates. Empty tables give empty results.
import { z } from 'zod'
import type { Db, Where } from '../db/rest'
import { channelStatus, storeStatus } from './settings'

export const TZ = 'Asia/Karachi'
const KARACHI_OFFSET_MS = 5 * 3_600_000
const DAY_MS = 86_400_000
export const CHANNELS = ['whatsapp', 'sms', 'email', 'push', 'popup'] as const
export type Channel = (typeof CHANNELS)[number]

// ---------------------------------------------------------------- dates (pure)
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/

export const karachiDay = (d: Date | string | number): string => new Date(new Date(d).getTime() + KARACHI_OFFSET_MS).toISOString().slice(0, 10)
export const karachiToday = (now = new Date()): string => karachiDay(now)
const dayMs = (day: string) => Date.parse(`${day}T00:00:00Z`)
export const addDays = (day: string, n: number): string => new Date(dayMs(day) + n * DAY_MS).toISOString().slice(0, 10)
/** Start of a Karachi calendar day as a UTC instant (ISO string). */
export const karachiStart = (day: string): string => new Date(dayMs(day) - KARACHI_OFFSET_MS).toISOString()
export const diffDays = (a: string, b: string) => Math.round((dayMs(b) - dayMs(a)) / DAY_MS)

export interface DateRange {
  /** first day, inclusive (Karachi date) */
  from: string
  /** last day, inclusive (Karachi date) */
  to: string
  days: number
  tz: typeof TZ
  /** instants for queries: [fromIso, toIso) */
  fromIso: string
  toIso: string
}

export const MAX_RANGE_DAYS = 366

export const rangeQuery = z.object({
  days: z.coerce.number().int().min(1).max(MAX_RANGE_DAYS).optional(),
  endAgo: z.coerce.number().int().min(0).max(730).optional(),
  from: z.string().regex(DAY_RE).optional(),
  to: z.string().regex(DAY_RE).optional(),
})
export type RangeQuery = z.infer<typeof rangeQuery>

/** Explicit from/to win; otherwise `days` (default 30) ending `endAgo` days before today (Karachi). Capped at 366 days. */
export function resolveRange(q: RangeQuery, now = new Date()): DateRange {
  const today = karachiToday(now)
  let from: string
  let to: string
  if (q.from && q.to) {
    from = q.from
    to = q.to
    if (from > to) [from, to] = [to, from]
    if (diffDays(from, to) + 1 > MAX_RANGE_DAYS) from = addDays(to, -(MAX_RANGE_DAYS - 1))
  } else {
    to = addDays(today, -(q.endAgo ?? 0))
    from = addDays(to, -((q.days ?? 30) - 1))
  }
  return { from, to, days: diffDays(from, to) + 1, tz: TZ, fromIso: karachiStart(from), toIso: karachiStart(addDays(to, 1)) }
}

export function dayKeys(from: string, to: string): string[] {
  const out: string[] = []
  for (let d = from; d <= to && out.length <= MAX_RANGE_DAYS; d = addDays(d, 1)) out.push(d)
  return out
}

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : 0
}

// ---------------------------------------------------------------- bounded reads
export const MAX_MESSAGE_ROWS = 30_000
export const MAX_EVENT_ROWS = 40_000
export const MAX_MEMBER_ROWS = 50_000
const PAGE = 1000

/** Reads up to `max` rows, six pages at a time. `truncated` is true when the cap cut the result short. */
export async function readBounded<T>(db: Db, table: string, opts: { where?: Where; columns?: string; order: [string, 'asc' | 'desc'] }, max: number): Promise<{ rows: T[]; truncated: boolean }> {
  const rows: T[] = []
  for (let offset = 0; offset < max; offset += PAGE * 6) {
    const batch = await Promise.all(
      Array.from({ length: 6 }, (_, i) => offset + i * PAGE).filter((o) => o < max).map((o) => db.select<T>(table, { ...opts, limit: Math.min(PAGE, max - o), offset: o })),
    )
    let done = false
    for (const page of batch) {
      rows.push(...page)
      if (page.length < PAGE) { done = true; break }
    }
    if (done) return { rows, truncated: false }
  }
  return { rows, truncated: rows.length >= max }
}

// ---------------------------------------------------------------- messaging rollup (pure)
export interface Counts { sent: number; delivered: number; read: number; clicked: number; replied: number; failed: number; conversions: number; revenue: number }
const zero = (): Counts => ({ sent: 0, delivered: 0, read: 0, clicked: 0, replied: 0, failed: 0, conversions: 0, revenue: 0 })
export type CountKey = keyof Counts

export interface MessageRow { channel: Channel; campaign_id: string | null; journey_id: string | null; sent_at: string | null; delivered_at: string | null; read_at: string | null; clicked_at: string | null; replied_at: string | null }
export interface FailedRow { channel: Channel; campaign_id: string | null; journey_id: string | null; failed_at: string | null }
export interface AttributionRow { channel: Channel | null; campaign_id: string | null; journey_id: string | null; revenue: number | string | null; touch_at: string }

export type DailyChannelRow = { day: string } & Record<Channel, Counts>
export interface Rollup {
  channels: Array<{ channel: Channel } & Counts>
  daily: DailyChannelRow[]
  campaigns: Array<{ id: string } & Counts>
  journeys: Array<{ id: string } & Counts>
}

/**
 * Cohort view: a message counts under the day it was SENT, and delivered / read / clicked / replied are its own later outcomes.
 * "Delivered" includes read (read implies delivered), as in the SQL views. Failures count under their failure day.
 * Orders are counted under the day of the attributed touch.
 */
export function rollupMessaging(msgs: MessageRow[], failed: FailedRow[], attrs: AttributionRow[], days: string[]): Rollup {
  const daily = new Map<string, DailyChannelRow>(days.map((d) => [d, { day: d, ...Object.fromEntries(CHANNELS.map((c) => [c, zero()])) } as DailyChannelRow]))
  const total = Object.fromEntries(CHANNELS.map((c) => [c, zero()])) as Record<Channel, Counts>
  const camp = new Map<string, Counts>()
  const jour = new Map<string, Counts>()

  const bump = (channel: Channel, day: string | null, campaign: string | null, journey: string | null, fn: (c: Counts) => void) => {
    if (!(channel in total)) return
    fn(total[channel])
    const d = day ? daily.get(day) : undefined
    if (d) fn(d[channel])
    if (campaign) fn(camp.get(campaign) ?? camp.set(campaign, zero()).get(campaign)!)
    if (journey) fn(jour.get(journey) ?? jour.set(journey, zero()).get(journey)!)
  }

  for (const m of msgs) {
    if (!m.sent_at) continue
    bump(m.channel, karachiDay(m.sent_at), m.campaign_id, m.journey_id, (c) => {
      c.sent++
      if (m.delivered_at || m.read_at) c.delivered++
      if (m.read_at) c.read++
      if (m.clicked_at) c.clicked++
      if (m.replied_at) c.replied++
    })
  }
  for (const f of failed) bump(f.channel, f.failed_at ? karachiDay(f.failed_at) : null, f.campaign_id, f.journey_id, (c) => { c.failed++ })
  for (const a of attrs) {
    if (!a.channel) continue
    const rev = num(a.revenue)
    bump(a.channel, karachiDay(a.touch_at), a.campaign_id, a.journey_id, (c) => { c.conversions++; c.revenue += rev })
  }
  const list = (m: Map<string, Counts>) => [...m.entries()].map(([id, c]) => ({ id, ...c })).sort((a, b) => b.revenue - a.revenue || b.sent - a.sent)
  return { channels: CHANNELS.map((channel) => ({ channel, ...total[channel] })), daily: [...daily.values()], campaigns: list(camp), journeys: list(jour) }
}

async function loadMessaging(db: Db, range: DateRange) {
  const sentWhere: Where = { is_test: false, sent_at: { gte: range.fromIso, lt: range.toIso } }
  const [sent, failed, attrs] = await Promise.all([
    readBounded<MessageRow>(db, 'messages', { where: sentWhere, columns: 'channel,campaign_id,journey_id,sent_at,delivered_at,read_at,clicked_at,replied_at', order: ['sent_at', 'asc'] }, MAX_MESSAGE_ROWS),
    readBounded<FailedRow>(db, 'messages', { where: { is_test: false, failed_at: { gte: range.fromIso, lt: range.toIso } }, columns: 'channel,campaign_id,journey_id,failed_at', order: ['failed_at', 'asc'] }, MAX_MESSAGE_ROWS),
    readBounded<AttributionRow>(db, 'attributions', { where: { touch_at: { gte: range.fromIso, lt: range.toIso } }, columns: 'channel,campaign_id,journey_id,revenue,touch_at', order: ['touch_at', 'asc'] }, MAX_MESSAGE_ROWS),
  ])
  return { rollup: rollupMessaging(sent.rows, failed.rows, attrs.rows, dayKeys(range.from, range.to)), truncated: sent.truncated || failed.truncated || attrs.truncated }
}

interface NamedRow { id: string; name: string; status: string; channel?: Channel }
async function namesFor(db: Db, table: 'campaigns' | 'journeys', ids: string[]): Promise<Map<string, NamedRow>> {
  if (ids.length === 0) return new Map()
  const rows = await db.select<NamedRow>(table, { where: { id: { in: ids } }, columns: table === 'campaigns' ? 'id,name,status,channel' : 'id,name,status', limit: ids.length })
  return new Map(rows.map((r) => [r.id, r]))
}
const withNames = <T extends { id: string }>(rows: T[], names: Map<string, NamedRow>) => rows.map((r) => ({ ...r, name: names.get(r.id)?.name ?? 'Deleted', status: names.get(r.id)?.status ?? 'deleted', channel: names.get(r.id)?.channel ?? null }))

// ---------------------------------------------------------------- channel report
export async function channelReport(db: Db, range: DateRange) {
  const { rollup, truncated } = await loadMessaging(db, range)
  const camps = rollup.campaigns.slice(0, 100)
  const jours = rollup.journeys.slice(0, 100)
  const [cn, jn] = await Promise.all([namesFor(db, 'campaigns', camps.map((c) => c.id)), namesFor(db, 'journeys', jours.map((j) => j.id))])
  return {
    range,
    truncated,
    channels: rollup.channels,
    daily: rollup.daily,
    campaigns: withNames(camps, cn),
    journeys: withNames(jours, jn).map(({ channel: _c, ...j }) => j),
    moreCampaigns: Math.max(0, rollup.campaigns.length - camps.length),
    moreJourneys: Math.max(0, rollup.journeys.length - jours.length),
  }
}

// ---------------------------------------------------------------- dashboard
interface DailyView { day: string; online_revenue: number | string; online_orders: number | string; platform_revenue: number | string; platform_conversions: number | string; messages_sent: number | string; platform_share_pct: number | string | null }
interface OptDaily { day: string; channel: Channel; opt_ins: number | string; opt_outs: number | string }
interface OptCount { channel: Channel; opted_in: number | string; opted_out: number | string }
interface CodRow { cod_orders: number | string; confirmed: number | string; cancelled: number | string; address_changed: number | string; unconfirmed: number | string }

export const LIFECYCLES = ['new', 'active', 'at-risk', 'lapsed'] as const
const activeCustomers: Where = { merged_into: null, deleted_at: null }

export async function dashboard(db: Db, range: DateRange) {
  const days = dayKeys(range.from, range.to)
  const dayWhere: Where = { day: { gte: range.from, lte: range.to } }
  const [daily, messaging, optDaily, optCounts, lifecycle, cod, signups, totalNow, beforeRange] = await Promise.all([
    db.select<DailyView>('v_dashboard_daily', { where: dayWhere, order: ['day', 'asc'], limit: MAX_RANGE_DAYS }),
    loadMessaging(db, range),
    db.select<OptDaily>('v_optin_daily', { where: dayWhere, limit: MAX_RANGE_DAYS * CHANNELS.length }),
    db.select<OptCount>('v_optin_counts', { limit: 20 }),
    db.select<{ lifecycle: string; customers: number | string }>('v_lifecycle_counts', { limit: 10 }),
    db.select<CodRow>('v_cod_confirmation_stats', { where: dayWhere, limit: MAX_RANGE_DAYS }),
    readBounded<{ signup_at: string }>(db, 'customers', { where: { ...activeCustomers, signup_at: { gte: range.fromIso, lt: range.toIso } }, columns: 'signup_at', order: ['signup_at', 'asc'] }, MAX_MESSAGE_ROWS),
    db.count('customers', activeCustomers),
    db.count('customers', { ...activeCustomers, signup_at: { lt: range.fromIso } }),
  ])

  const byDay = new Map(daily.map((r) => [r.day, r]))
  const series = days.map((day) => {
    const r = byDay.get(day)
    return { day, revenue: num(r?.platform_revenue), conversions: num(r?.platform_conversions), messagesSent: num(r?.messages_sent), onlineRevenue: num(r?.online_revenue), onlineOrders: num(r?.online_orders) }
  })
  const sum = (k: 'revenue' | 'conversions' | 'messagesSent' | 'onlineRevenue' | 'onlineOrders') => series.reduce((s, r) => s + r[k], 0)
  const revenue = sum('revenue')
  const onlineRevenue = sum('onlineRevenue')

  const added = new Map<string, number>()
  for (const s of signups.rows) { const d = karachiDay(s.signup_at); added.set(d, (added.get(d) ?? 0) + 1) }
  const growth = days.map((day) => ({ day, added: added.get(day) ?? 0 }))

  const optIn = new Map(optCounts.map((o) => [o.channel, o]))
  const consent = (['whatsapp', 'sms', 'email', 'push'] as const).map((channel) => ({
    channel,
    optedIn: num(optIn.get(channel)?.opted_in),
    optedOut: num(optIn.get(channel)?.opted_out),
    optInsInRange: optDaily.filter((o) => o.channel === channel).reduce((s, o) => s + num(o.opt_ins), 0),
    optOutsInRange: optDaily.filter((o) => o.channel === channel).reduce((s, o) => s + num(o.opt_outs), 0),
  }))

  const lc = new Map(lifecycle.map((l) => [l.lifecycle, num(l.customers)]))
  const codTotal = cod.reduce((a, r) => ({
    orders: a.orders + num(r.cod_orders), confirmed: a.confirmed + num(r.confirmed), cancelled: a.cancelled + num(r.cancelled),
    addressChanged: a.addressChanged + num(r.address_changed), unconfirmed: a.unconfirmed + num(r.unconfirmed),
  }), { orders: 0, confirmed: 0, cancelled: 0, addressChanged: 0, unconfirmed: 0 })

  const topCamps = messaging.rollup.campaigns.filter((c) => c.sent > 0 || c.revenue > 0).slice(0, 4)
  const topJours = messaging.rollup.journeys.filter((c) => c.sent > 0 || c.revenue > 0).slice(0, 4)
  const [cn, jn] = await Promise.all([namesFor(db, 'campaigns', topCamps.map((c) => c.id)), namesFor(db, 'journeys', topJours.map((j) => j.id))])

  return {
    range,
    truncated: messaging.truncated || signups.truncated,
    totals: { revenue, conversions: sum('conversions'), messagesSent: sum('messagesSent'), onlineRevenue, onlineOrders: sum('onlineOrders'), platformSharePct: onlineRevenue > 0 ? Math.round((revenue * 10000) / onlineRevenue) / 100 : null },
    series,
    channels: messaging.rollup.channels,
    audience: { total: totalNow, totalBeforeRange: beforeRange, newProfiles: signups.rows.length, growth, lifecycle: LIFECYCLES.map((key) => ({ key, count: lc.get(key) ?? 0 })), consent },
    cod: codTotal,
    topCampaigns: withNames(topCamps, cn),
    topJourneys: withNames(topJours, jn).map(({ channel: _c, ...j }) => j),
  }
}

// ---------------------------------------------------------------- events: catalogue
const SOURCE_LABEL: Record<string, string> = { tracking_script: 'Website', shopify: 'Shopify', oms: 'OMS', gtech: 'GTECH', chatbot: 'Messaging', system: 'Messaging', api: 'API' }
export const sourceLabel = (s: string) => SOURCE_LABEL[s] ?? 'Other'

interface DefRow { name: string; properties: string[]; source: string; builtin: boolean }
interface Count30 { name: string; count_30d: number | string; customers: number | string; last_at: string | null }

export interface EventCatalogueItem { name: string; properties: string[]; source: string; sourceLabel: string; builtin: boolean; count30d: number; customers30d: number; lastAt: string | null }

export function mergeCatalogue(defs: DefRow[], counts: Count30[]): EventCatalogueItem[] {
  const c = new Map(counts.map((r) => [r.name, r]))
  const seen = new Set<string>()
  const out: EventCatalogueItem[] = []
  for (const d of defs) {
    seen.add(d.name)
    const k = c.get(d.name)
    out.push({ name: d.name, properties: d.properties ?? [], source: d.source, sourceLabel: sourceLabel(d.source), builtin: d.builtin, count30d: num(k?.count_30d), customers30d: num(k?.customers), lastAt: k?.last_at ?? null })
  }
  // events that arrived without a definition are still shown
  for (const k of counts) if (!seen.has(k.name)) out.push({ name: k.name, properties: [], source: 'api', sourceLabel: 'Other', builtin: false, count30d: num(k.count_30d), customers30d: num(k.customers), lastAt: k.last_at })
  return out.sort((a, b) => b.count30d - a.count30d || a.name.localeCompare(b.name))
}

export async function eventCatalogue(db: Db) {
  const [defs, counts] = await Promise.all([
    db.select<DefRow>('event_definitions', { order: ['name', 'asc'], limit: 500 }),
    db.select<Count30>('v_event_counts_30d', { limit: 1000 }),
  ])
  const events = mergeCatalogue(defs, counts)
  const total = events.reduce((s, e) => s + e.count30d, 0)
  const top = events[0] && events[0].count30d > 0 ? events[0] : null
  const lastAt = events.reduce<string | null>((m, e) => (e.lastAt && (!m || e.lastAt > m) ? e.lastAt : m), null)
  return { events, totals: { eventTypes: events.length, events30d: total, mostFrequent: top ? { name: top.name, count30d: top.count30d } : null, lastEventAt: lastAt } }
}

export async function eventExamples(db: Db, name: string, limit = 5) {
  const rows = await db.select<{ occurred_at: string; source: string; url: string | null; properties: Record<string, unknown> }>('events', {
    where: { name, occurred_at: { gte: new Date(Date.now() - 90 * DAY_MS).toISOString() } },
    columns: 'occurred_at,source,url,properties',
    order: ['occurred_at', 'desc'],
    limit,
  })
  return { examples: rows.map((r) => ({ at: r.occurred_at, source: sourceLabel(r.source), url: r.url, properties: r.properties })) }
}

// ---------------------------------------------------------------- events: analytics
export const propKeySchema = z.string().regex(/^[A-Za-z0-9_]{1,60}$/)

export interface EventRow { occurred_at: string; customer_id: string | null; anonymous_id: string | null; properties: Record<string, unknown> | null }

export interface EventAnalysis {
  series: Array<{ day: string; total: number; unique: number }>
  total: number
  unique: number
  previous: { total: number; unique: number }
  breakdown: Array<{ value: string; count: number; share: number }>
}

const propStr = (v: unknown): string | null => (v === null || v === undefined || typeof v === 'object' ? null : String(v))

/** Value counts of one property, largest first. */
export function propertyBreakdown(rows: Array<{ properties: Record<string, unknown> | null }>, key: string, top = 25) {
  const m = new Map<string, number>()
  for (const r of rows) { const v = propStr(r.properties?.[key]); if (v !== null && v !== '') m.set(v, (m.get(v) ?? 0) + 1) }
  const total = [...m.values()].reduce((s, n) => s + n, 0)
  return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, top).map(([value, count]) => ({ value, count, share: total > 0 ? Math.round((count / total) * 1000) / 10 : 0 }))
}

/** Daily totals and unique users for the range, the same for the previous period, and an optional property breakdown. `members` restricts to a segment. */
export function analyseEvents(rows: EventRow[], range: DateRange, opts: { members?: Set<string> | null; breakdownKey?: string | null } = {}): EventAnalysis {
  const days = dayKeys(range.from, range.to)
  const per = new Map(days.map((d) => [d, { total: 0, who: new Set<string>() }]))
  const prev = { total: 0, who: new Set<string>() }
  const inRange: EventRow[] = []
  rows.forEach((r, i) => {
    if (opts.members && (!r.customer_id || !opts.members.has(r.customer_id))) return
    const who = r.customer_id ?? r.anonymous_id ?? `row-${i}`
    if (r.occurred_at >= range.fromIso && r.occurred_at < range.toIso) {
      const bucket = per.get(karachiDay(r.occurred_at))
      if (!bucket) return
      bucket.total++
      bucket.who.add(who)
      inRange.push(r)
    } else if (r.occurred_at < range.fromIso) {
      prev.total++
      prev.who.add(who)
    }
  })
  const unique = new Set<string>()
  for (const b of per.values()) b.who.forEach((w) => unique.add(w))
  const series = days.map((day) => ({ day, total: per.get(day)!.total, unique: per.get(day)!.who.size }))
  return {
    series,
    total: series.reduce((s, p) => s + p.total, 0),
    unique: unique.size,
    previous: { total: prev.total, unique: prev.who.size },
    breakdown: opts.breakdownKey ? propertyBreakdown(inRange, opts.breakdownKey) : [],
  }
}

async function segmentMembers(db: Db, segmentId: string): Promise<{ members: Set<string>; truncated: boolean }> {
  const r = await readBounded<{ customer_id: string }>(db, 'segment_members', { where: { segment_id: segmentId }, columns: 'customer_id', order: ['customer_id', 'asc'] }, MAX_MEMBER_ROWS)
  return { members: new Set(r.rows.map((x) => x.customer_id)), truncated: r.truncated }
}

export const eventAnalyticsQuery = rangeQuery.extend({
  name: z.string().min(1).max(120),
  segmentId: z.guid().optional(),
  propKey: propKeySchema.optional(),
  propVal: z.string().max(200).optional(),
  breakdown: propKeySchema.optional(),
})
export type EventAnalyticsQuery = z.infer<typeof eventAnalyticsQuery>

export async function eventAnalytics(db: Db, range: DateRange, q: EventAnalyticsQuery) {
  const prevFrom = karachiStart(addDays(range.from, -range.days))
  const where: Where = { name: q.name, occurred_at: { gte: prevFrom, lt: range.toIso } }
  if (q.propKey && q.propVal !== undefined && q.propVal !== '') where[`properties->>${q.propKey}`] = q.propVal
  const [rows, seg, values] = await Promise.all([
    readBounded<EventRow>(db, 'events', { where, columns: 'occurred_at,customer_id,anonymous_id,properties', order: ['occurred_at', 'asc'] }, MAX_EVENT_ROWS),
    q.segmentId ? segmentMembers(db, q.segmentId) : Promise.resolve(null),
    // sample of recent events of this name: which properties and values exist (for the filter and breakdown pickers)
    db.select<{ properties: Record<string, unknown> | null }>('events', { where: { name: q.name, occurred_at: { gte: range.fromIso, lt: range.toIso } }, columns: 'properties', order: ['occurred_at', 'desc'], limit: 2000 }),
  ])
  const keys = new Set<string>()
  for (const v of values) for (const k of Object.keys(v.properties ?? {})) keys.add(k)
  const propertyValues: Record<string, Array<{ value: string; count: number; share: number }>> = {}
  for (const k of [...keys].sort().slice(0, 30)) propertyValues[k] = propertyBreakdown(values, k, 20)
  return {
    range,
    name: q.name,
    truncated: rows.truncated || !!seg?.truncated,
    ...analyseEvents(rows.rows, range, { members: seg?.members ?? null, breakdownKey: q.breakdown ?? null }),
    propertyValues,
    sampled: values.length >= 2000,
  }
}

// ---------------------------------------------------------------- funnels
export interface FunnelEvent { name: string; customer_id: string; occurred_at: string }
export interface FunnelStep { event: string; count: number; pctOfFirst: number; pctOfPrev: number; dropped: number; dropPct: number; medianMins: number }

const median = (xs: number[]) => {
  if (xs.length === 0) return 0
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/**
 * Customers who did each step in order. Step 1 must fall in [fromMs, toMs); each later step must come after the previous matched event
 * (a different event row) and within `windowDays` of step 1. Only events tied to a customer count. `members` restricts to a segment.
 */
export function computeFunnel(events: FunnelEvent[], steps: string[], fromMs: number, toMs: number, windowDays: number, members?: Set<string> | null): FunnelStep[] {
  const byCustomer = new Map<string, Array<{ name: string; t: number }>>()
  for (const e of events) {
    if (members && !members.has(e.customer_id)) continue
    const t = Date.parse(e.occurred_at)
    if (!Number.isFinite(t)) continue
    const list = byCustomer.get(e.customer_id) ?? []
    list.push({ name: e.name, t })
    byCustomer.set(e.customer_id, list)
  }
  const counts = steps.map(() => 0)
  const gaps: number[][] = steps.map(() => [])
  for (const list of byCustomer.values()) {
    list.sort((a, b) => a.t - b.t)
    const startIdx = list.findIndex((x) => x.name === steps[0] && x.t >= fromMs && x.t < toMs)
    if (startIdx < 0) continue
    const start = list[startIdx]
    counts[0]++
    let lastIdx = startIdx
    for (let i = 1; i < steps.length; i++) {
      const idx = list.findIndex((x, j) => j > lastIdx && x.name === steps[i] && x.t <= start.t + windowDays * DAY_MS)
      if (idx < 0) break
      counts[i]++
      gaps[i].push((list[idx].t - list[lastIdx].t) / 60_000)
      lastIdx = idx
    }
  }
  return steps.map((event, i) => {
    const count = counts[i]
    const prev = i === 0 ? count : counts[i - 1]
    return {
      event, count,
      pctOfFirst: counts[0] > 0 ? (count / counts[0]) * 100 : 0,
      pctOfPrev: i === 0 ? 100 : prev > 0 ? (count / prev) * 100 : 0,
      dropped: i === 0 ? 0 : prev - count,
      dropPct: i === 0 ? 0 : prev > 0 ? ((prev - count) / prev) * 100 : 0,
      medianMins: median(gaps[i]),
    }
  })
}

/** Day or week buckets inside the range (days when the range is up to 14 days, weeks after that). */
export function funnelBuckets(range: DateRange): Array<{ from: string; to: string; label: string }> {
  const step = range.days <= 14 ? 1 : 7
  const out: Array<{ from: string; to: string; label: string }> = []
  for (let d = range.from; d <= range.to; d = addDays(d, step)) {
    const last = addDays(d, step - 1) > range.to ? range.to : addDays(d, step - 1)
    out.push({ from: d, to: last, label: step === 1 ? d : `${d} to ${last}` })
  }
  return out
}

export const funnelQuery = rangeQuery.extend({
  steps: z.string().min(1).max(1000).transform((s) => s.split('|').map((x) => x.trim()).filter(Boolean)).pipe(z.array(z.string().max(120)).min(2).max(8)),
  segmentId: z.guid().optional(),
  windowDays: z.coerce.number().int().min(1).max(90).default(7),
  compare: z.enum(['none', 'segment', 'date']).default('none'),
})
export type FunnelQuery = z.infer<typeof funnelQuery>

export async function funnelReport(db: Db, range: DateRange, q: FunnelQuery) {
  // steps are matched on events up to `windowDays` after the last possible start
  const readTo = new Date(Date.parse(range.toIso) + q.windowDays * DAY_MS).toISOString()
  const ev = await readBounded<FunnelEvent>(db, 'events', { where: { name: { in: [...new Set(q.steps)] }, customer_id: { notNull: true }, occurred_at: { gte: range.fromIso, lt: readTo } }, columns: 'name,customer_id,occurred_at', order: ['occurred_at', 'asc'] }, MAX_EVENT_ROWS)
  const fromMs = Date.parse(range.fromIso)
  const toMs = Date.parse(range.toIso)
  let truncated = ev.truncated
  const seg = q.segmentId ? await segmentMembers(db, q.segmentId) : null
  truncated ||= !!seg?.truncated
  const steps = computeFunnel(ev.rows, q.steps, fromMs, toMs, q.windowDays, seg?.members)
  const rate = (f: FunnelStep[]) => (f.length > 0 && f[0].count > 0 ? (f[f.length - 1].count / f[0].count) * 100 : 0)

  let bySegment: Array<{ id: string; name: string; steps: FunnelStep[]; overall: number }> | undefined
  let byDate: Array<{ label: string; entered: number; completed: number; overall: number }> | undefined
  if (q.compare === 'segment') {
    // the ten largest segments: each needs its member list, so this is kept small
    const segs = await db.select<{ id: string; name: string }>('segments', { columns: 'id,name', order: ['size', 'desc'], limit: 10 })
    bySegment = await Promise.all(segs.map(async (s) => {
      const m = await segmentMembers(db, s.id)
      truncated ||= m.truncated
      const f = computeFunnel(ev.rows, q.steps, fromMs, toMs, q.windowDays, m.members)
      return { id: s.id, name: s.name, steps: f, overall: rate(f) }
    }))
  }
  if (q.compare === 'date') {
    byDate = funnelBuckets(range).map((b) => {
      const f = computeFunnel(ev.rows, q.steps, Date.parse(karachiStart(b.from)), Date.parse(karachiStart(addDays(b.to, 1))), q.windowDays, seg?.members)
      return { label: b.label, entered: f[0]?.count ?? 0, completed: f[f.length - 1]?.count ?? 0, overall: rate(f) }
    })
  }
  return { range, truncated, windowDays: q.windowDays, steps, overall: rate(steps), bySegment, byDate }
}

/** Event and segment lists for the pickers (event analytics, funnels). Events carry their 30-day counts. */
export async function reportOptions(db: Db) {
  const [cat, segments] = await Promise.all([
    eventCatalogue(db),
    db.select<{ id: string; name: string; size: number }>('segments', { columns: 'id,name,size', order: ['name', 'asc'], limit: 200 }),
  ])
  return { events: cat.events, segments }
}

// ---------------------------------------------------------------- home
export interface ChannelSetup { whatsapp: boolean; sms: boolean; email: boolean; push: boolean; shopify: boolean }

/** Which providers are connected: the same rule Settings -> Channels uses (booleans only, no values leave the server). */
export function channelSetup(env: Record<string, string | undefined>): ChannelSetup {
  const c = channelStatus(env)
  return { whatsapp: c.whatsapp.configured, sms: c.sms.configured, email: c.email.configured, push: c.push.configured, shopify: storeStatus(env).shopify.configured }
}

export interface ChecklistItem { id: string; label: string; done: boolean; href: string | null }

export function buildChecklist(f: { supabase: boolean; channels: ChannelSetup; customers: number; campaigns: number; events: number }): ChecklistItem[] {
  return [
    { id: 'supabase', label: 'Database connected', done: f.supabase, href: null },
    { id: 'channels', label: 'Connect a messaging channel (WhatsApp, SMS, email or push)', done: f.channels.whatsapp || f.channels.sms || f.channels.email || f.channels.push, href: '/settings/channels' },
    { id: 'shopify', label: 'Connect Shopify', done: f.channels.shopify, href: '/settings/store' },
    { id: 'customers', label: 'Import your first customers', done: f.customers > 0, href: '/audience/upload' },
    { id: 'events', label: 'Receive your first tracked event', done: f.events > 0, href: '/settings/store' },
    { id: 'campaign', label: 'Create your first campaign', done: f.campaigns > 0, href: '/campaigns' },
  ]
}

export interface UpcomingItem { kind: 'campaign' | 'journey'; id: string; name: string; channel: Channel | null; at: string; detail: string }

interface CampaignSoon { id: string; name: string; channel: Channel; type: string; status: string; send_at: string | null; next_run_at: string | null }
interface JourneySoon { id: string; name: string; type: string; next_run_at: string | null }

/** Merge scheduled campaigns and journeys, soonest first. */
export function mergeUpcoming(campaigns: CampaignSoon[], journeys: JourneySoon[], limit = 10): UpcomingItem[] {
  const items: UpcomingItem[] = []
  for (const c of campaigns) {
    const at = c.status === 'scheduled' ? c.send_at : c.next_run_at ?? c.send_at
    if (at) items.push({ kind: 'campaign', id: c.id, name: c.name, channel: c.channel, at, detail: c.type === 'periodic' ? 'Repeating campaign' : 'Scheduled campaign' })
  }
  for (const j of journeys) if (j.next_run_at) items.push({ kind: 'journey', id: j.id, name: j.name, channel: null, at: j.next_run_at, detail: 'Journey run' })
  return items.sort((a, b) => a.at.localeCompare(b.at)).slice(0, limit)
}

interface OccasionRow { id: string; name: string; date: string; recurring: boolean; builtin: boolean }

/** Upcoming occasions, soonest first. A recurring occasion whose date has passed rolls forward to its next yearly date. */
export function upcomingOccasions(rows: OccasionRow[], today: string, limit = 30) {
  const year = Number(today.slice(0, 4))
  return rows
    .map((o) => {
      let date = o.date
      if (o.recurring) for (let y = year; date < today && y <= year + 2; y++) date = `${y}${o.date.slice(4)}`
      return { id: o.id, name: o.name, date, recurring: o.recurring, builtin: o.builtin }
    })
    .filter((o) => o.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, limit)
}

export async function homeSummary(db: Db, env: Record<string, string | undefined>, now = new Date()) {
  const today = karachiToday(now)
  const todayIso = karachiStart(today)
  const nowIso = now.toISOString()
  const [sentToday, campaignsSoon, journeysSoon, occasions, calendarSettings, customers, optCounts, lifecycle, campaignCount, draftCount, segmentCount, eventSample, products] = await Promise.all([
    readBounded<{ channel: Channel }>(db, 'messages', { where: { is_test: false, sent_at: { gte: todayIso } }, columns: 'channel', order: ['sent_at', 'asc'] }, 20_000),
    db.select<CampaignSoon>('campaigns', { where: { status: { in: ['scheduled', 'active'] }, next_run_at: { gte: nowIso } }, columns: 'id,name,channel,type,status,send_at,next_run_at', order: ['next_run_at', 'asc'], limit: 10 }),
    db.select<JourneySoon>('journeys', { where: { status: 'active', next_run_at: { gte: nowIso } }, columns: 'id,name,type,next_run_at', order: ['next_run_at', 'asc'], limit: 10 }),
    db.select<OccasionRow>('calendar_occasions', { order: ['date', 'asc'], limit: 300 }),
    db.select<{ value: { hidden?: unknown } | null }>('settings', { where: { key: 'calendar' }, limit: 1 }),
    db.count('customers', activeCustomers),
    db.select<OptCount>('v_optin_counts', { limit: 20 }),
    db.select<{ lifecycle: string; customers: number | string }>('v_lifecycle_counts', { limit: 10 }),
    db.count('campaigns'),
    db.count('campaigns', { status: 'draft' }),
    db.count('segments'),
    db.select<{ occurred_at: string }>('events', { columns: 'occurred_at', order: ['occurred_at', 'desc'], limit: 1 }),
    db.select<{ id: string; title: string; price: number | string; sale_price: number | string | null; image_url: string | null; category: string | null }>('products', { where: { in_stock: true }, columns: 'id,title,price,sale_price,image_url,category', order: ['updated_at', 'desc'], limit: 8 }),
  ])
  // campaigns with status 'scheduled' that only have send_at (no next_run_at) are covered by a second read
  const scheduledOnce = await db.select<CampaignSoon>('campaigns', { where: { status: 'scheduled', send_at: { gte: nowIso } }, columns: 'id,name,channel,type,status,send_at,next_run_at', order: ['send_at', 'asc'], limit: 10 })
  const camp = new Map<string, CampaignSoon>()
  for (const c of [...campaignsSoon, ...scheduledOnce]) camp.set(c.id, c)

  const sent: Record<Channel, number> = { whatsapp: 0, sms: 0, email: 0, push: 0, popup: 0 }
  for (const m of sentToday.rows) if (m.channel in sent) sent[m.channel]++
  const channels = channelSetup(env)
  const lc = new Map(lifecycle.map((l) => [l.lifecycle, num(l.customers)]))
  const opt = new Map(optCounts.map((o) => [o.channel, num(o.opted_in)]))
  // Settings -> Calendar can hide an occasion: it then stays off the Home screen too
  const hiddenIds = calendarSettings[0]?.value?.hidden
  const hidden = new Set(Array.isArray(hiddenIds) ? hiddenIds.filter((x): x is string => typeof x === 'string') : [])

  return {
    today,
    sentToday: { total: sentToday.rows.length, byChannel: sent, truncated: sentToday.truncated },
    upcoming: mergeUpcoming([...camp.values()], journeysSoon),
    occasions: upcomingOccasions(occasions.filter((o) => !hidden.has(o.id)), today),
    audience: {
      customers,
      segments: segmentCount,
      optedIn: { whatsapp: opt.get('whatsapp') ?? 0, sms: opt.get('sms') ?? 0, email: opt.get('email') ?? 0, push: opt.get('push') ?? 0 },
      lifecycle: LIFECYCLES.map((key) => ({ key, count: lc.get(key) ?? 0 })),
    },
    campaigns: { total: campaignCount, drafts: draftCount },
    setup: { channels, items: buildChecklist({ supabase: true, channels, customers, campaigns: campaignCount, events: eventSample.length }) },
    products: products.map((p) => ({ id: p.id, title: p.title, price: num(p.price), salePrice: p.sale_price === null ? null : num(p.sale_price), image: p.image_url, category: p.category })),
  }
}

// ---------------------------------------------------------------- home: find buyers
/** Likely buyers per product come from the buyer scores the daily job writes (customer_product_scores). 0 until those are computed. */
export async function productBuyers(db: Db, productIds: string[]) {
  const counts = await Promise.all(productIds.map((id) => db.count('customer_product_scores', { product_id: id, kind: 'buyer' })))
  return Object.fromEntries(productIds.map((id, i) => [id, counts[i]]))
}

/** The best-scoring customers for one product (buyer scores written by the daily job), with the channels each has opted in to. */
export async function productTopBuyers(db: Db, productId: string, limit = 25) {
  const scores = await db.select<{ customer_id: string; score: number | string }>('customer_product_scores', { where: { product_id: productId, kind: 'buyer' }, order: ['score', 'desc'], limit })
  const likely = await db.count('customer_product_scores', { product_id: productId, kind: 'buyer' })
  if (scores.length === 0) return { likely, top: [] as Array<{ id: string; name: string | null; city: string | null; orders: number; score: number; channels: string[] }> }
  const ids = scores.map((r) => r.customer_id)
  const [custs, consents] = await Promise.all([
    db.select<{ id: string; name: string | null; city: string | null; total_orders: number }>('customers', { where: { id: { in: ids }, merged_into: null, deleted_at: null }, columns: 'id,name,city,total_orders', limit }),
    db.select<{ customer_id: string; channel: string }>('consents', { where: { customer_id: { in: ids }, status: 'opted_in' }, columns: 'customer_id,channel', limit: ids.length * 5 }),
  ])
  const byId = new Map(custs.map((c) => [c.id, c]))
  const ch = new Map<string, string[]>()
  for (const c of consents) ch.set(c.customer_id, [...(ch.get(c.customer_id) ?? []), c.channel])
  return {
    likely,
    top: scores.flatMap((r) => {
      const c = byId.get(r.customer_id)
      return c ? [{ id: c.id, name: c.name, city: c.city, orders: num(c.total_orders), score: num(r.score), channels: ch.get(c.id) ?? [] }] : []
    }),
  }
}

// ---------------------------------------------------------------- home: suggestions (derived from data, no LLM)
export interface Suggestion { id: string; title: string; detail: string; href: string }
export interface SuggestionFacts {
  customers: number
  campaigns: number
  drafts: number
  channelsConfigured: boolean
  lapsed: number
  atRisk: number
  optedInWhatsapp: number
  failed7d: number
  sent7d: number
  scheduledNext24h: number
}

export function deriveSuggestions(f: SuggestionFacts): Suggestion[] {
  const out: Suggestion[] = []
  if (f.customers === 0) out.push({ id: 'import', title: 'Import your customers', detail: 'Nothing can be sent until there are customers with consent. Upload a CSV or connect Shopify.', href: '/audience/upload' })
  if (!f.channelsConfigured) out.push({ id: 'channel', title: 'Connect a messaging channel', detail: 'No WhatsApp, SMS, email or push provider has its server settings filled in yet.', href: '/settings/channels' })
  if (f.customers > 0 && f.campaigns === 0) out.push({ id: 'first-campaign', title: 'Create your first campaign', detail: `You have ${f.customers.toLocaleString('en-PK')} customers and no campaigns yet.`, href: '/campaigns' })
  if (f.lapsed > 0) out.push({ id: 'lapsed', title: `Win back ${f.lapsed.toLocaleString('en-PK')} lapsed customers`, detail: 'They have not ordered in 120+ days. A win-back offer is the usual first move.', href: '/audience/segments' })
  if (f.atRisk > 0) out.push({ id: 'at-risk', title: `${f.atRisk.toLocaleString('en-PK')} customers are at risk`, detail: 'Their last order was 60 to 120 days ago: remind them before they lapse.', href: '/audience/segments' })
  if (f.drafts > 0) out.push({ id: 'drafts', title: `${f.drafts} draft campaign${f.drafts === 1 ? '' : 's'} waiting`, detail: 'Finish and schedule them, or delete the ones you no longer need.', href: '/campaigns' })
  if (f.scheduledNext24h > 0) out.push({ id: 'scheduled', title: `${f.scheduledNext24h} campaign${f.scheduledNext24h === 1 ? '' : 's'} going out in the next 24 hours`, detail: 'Check the audience and content before they send.', href: '/campaigns' })
  if (f.sent7d >= 20 && f.failed7d / (f.sent7d + f.failed7d) > 0.05) {
    out.push({ id: 'failures', title: `${f.failed7d.toLocaleString('en-PK')} messages failed in the last 7 days`, detail: `That is ${Math.round((f.failed7d / (f.sent7d + f.failed7d)) * 100)}% of attempts. Check the channel settings and phone number quality.`, href: '/reports/channels' })
  }
  return out
}

export async function assistantSuggestions(db: Db, env: Record<string, string | undefined>, now = new Date()) {
  const weekAgo = new Date(now.getTime() - 7 * DAY_MS).toISOString()
  const dayAhead = new Date(now.getTime() + DAY_MS).toISOString()
  const channels = channelSetup(env)
  const [customers, campaigns, drafts, lifecycle, optCounts, failed7d, sent7d, scheduled] = await Promise.all([
    db.count('customers', activeCustomers),
    db.count('campaigns'),
    db.count('campaigns', { status: 'draft' }),
    db.select<{ lifecycle: string; customers: number | string }>('v_lifecycle_counts', { limit: 10 }),
    db.select<OptCount>('v_optin_counts', { limit: 20 }),
    db.count('messages', { is_test: false, failed_at: { gte: weekAgo } }),
    db.count('messages', { is_test: false, sent_at: { gte: weekAgo } }),
    db.count('campaigns', { status: 'scheduled', send_at: { gte: now.toISOString(), lt: dayAhead } }),
  ])
  const lc = new Map(lifecycle.map((l) => [l.lifecycle, num(l.customers)]))
  const facts: SuggestionFacts = {
    customers, campaigns, drafts,
    channelsConfigured: channels.whatsapp || channels.sms || channels.email || channels.push,
    lapsed: lc.get('lapsed') ?? 0, atRisk: lc.get('at-risk') ?? 0,
    optedInWhatsapp: num(optCounts.find((o) => o.channel === 'whatsapp')?.opted_in),
    failed7d, sent7d, scheduledNext24h: scheduled,
  }
  return { suggestions: deriveSuggestions(facts), facts, source: 'Derived from your data. No AI model is involved.' }
}
