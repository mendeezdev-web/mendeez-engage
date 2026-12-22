// Campaigns (admin API): request schemas, the mapping from the wizard's draft to the database rows the campaign engine
// (src/server/jobs/campaigns.ts) already consumes, validation before release, and report maths. Pure: no database access here
// (see ./campaigns-store.ts), so everything in this file is unit tested without a database.
import { z } from 'zod'
import type { Channel } from '../types'
import { nextPeriodicRun, type PeriodicSchedule } from '../jobs/campaigns'

export const CHANNELS = ['whatsapp', 'sms', 'email', 'push', 'popup'] as const satisfies readonly Channel[]
export const UI_TYPES = ['one-time', 'event', 'periodic'] as const
export type UiType = (typeof UI_TYPES)[number]
export type DbType = 'one_time' | 'event' | 'periodic'
export const TYPE_TO_DB: Record<UiType, DbType> = { 'one-time': 'one_time', event: 'event', periodic: 'periodic' }
export const TYPE_TO_UI: Record<DbType, UiType> = { one_time: 'one-time', event: 'event', periodic: 'periodic' }

export const DB_STATUSES = ['draft', 'pending_approval', 'scheduled', 'active', 'sending', 'paused', 'completed', 'cancelled', 'failed'] as const
export type DbStatus = (typeof DB_STATUSES)[number]

/** Tabs of the campaign list -> database statuses. */
export const STATUS_GROUPS = {
  active: ['active', 'sending'],
  scheduled: ['scheduled', 'pending_approval'],
  draft: ['draft'],
  paused: ['paused'],
  completed: ['completed', 'cancelled', 'failed'],
} as const satisfies Record<string, readonly DbStatus[]>
export type StatusGroup = keyof typeof STATUS_GROUPS

/** A campaign can be edited while it has not started: editing sends it back to draft (it must be published again). */
export const EDITABLE_STATUSES: readonly DbStatus[] = ['draft', 'pending_approval', 'scheduled']

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (s: unknown): s is string => typeof s === 'string' && UUID.test(s)

// ---------------------------------------------------------------- request schemas
const short = (n: number) => z.string().max(n)
const num = z.number().finite()

const goalSchema = z.looseObject({
  id: short(40).optional(),
  event: short(80),
  props: z.array(z.looseObject({ name: short(80), op: short(40), value: short(300) })).max(20).default([]),
  revenueField: short(80).optional(),
})

const contentSchema = z.looseObject({
  templateId: short(64).optional(),
  email: z.looseObject({
    fromName: short(80).optional(), fromLocal: short(80).optional(), subject: short(300).optional(), preheader: short(300).optional(),
    voucher: z.boolean().optional(), voucherExpiryDays: num.optional(),
  }).optional(),
  sms: z.looseObject({ text: short(2000).optional(), optOut: z.boolean().optional(), testNumbers: short(500).optional() }).optional(),
  whatsapp: z.looseObject({ templateId: short(64).optional(), smsFallback: z.boolean().optional(), vars: z.record(z.string().max(60), z.unknown()).optional(), testNumbers: short(500).optional() }).optional(),
  push: z.looseObject({
    title: short(200).optional(), message: short(600).optional(), icon: short(500).optional(), image: short(1000).optional(), link: short(1000).optional(),
    actions: z.array(z.looseObject({ label: short(80), url: short(1000) })).max(3).optional(), expiryHours: num.optional(),
  }).optional(),
  popup: z.looseObject({
    popupName: short(200).optional(), format: short(60).optional(), trigger: short(30).optional(), triggerValue: num.optional(),
    pages: short(60).optional(), pageUrls: short(2000).optional(),
    visitors: z.looseObject({ newOrReturning: short(60).optional(), loggedIn: short(60).optional(), segmentId: short(64).optional(), device: short(30).optional(), source: short(60).optional() }).optional(),
    frequency: short(40).optional(), frequencyDays: num.optional(), stopAfterSignup: z.boolean().optional(), stopAfterCloses: num.optional(),
    afterSignup: z.record(z.string().max(40), z.boolean()).optional(),
  }).optional(),
})

const scheduleSchema = z.looseObject({
  date: short(10).optional(), time: short(5).optional(), timeZone: short(60).optional(),
  frequencyCap: z.boolean().optional(), dnd: z.boolean().optional(), throttle: z.boolean().optional(), throttlePerHour: num.optional(),
  repeat: z.enum(['daily', 'weekly', 'custom']).optional(), weekday: short(12).optional(), customEveryDays: num.optional(),
  startDate: short(10).optional(), endDate: short(10).optional(),
  delayMinutes: num.optional(), triggerEvent: short(80).optional(), triggerStage: short(80).optional(),
  abEnabled: z.boolean().optional(), abVersions: num.optional(), abSplit: num.optional(), abWinner: z.enum(['clicks', 'revenue']).optional(),
  abVariants: z.array(short(300)).max(4).optional(), approvalThreshold: num.optional(),
})

export const draftSchema = z.object({
  name: z.string().trim().min(1, 'Campaign name should not be empty.').max(200),
  channel: z.enum(CHANNELS),
  type: z.enum(UI_TYPES),
  segment: z.looseObject({ segmentId: short(64).default(''), smartSend: z.boolean().default(true) }),
  goals: z.looseObject({ goals: z.array(goalSchema).max(10).default([]), viewDays: num.default(1), clickDays: num.default(7) }),
  content: contentSchema,
  schedule: scheduleSchema,
})
export type Draft = z.infer<typeof draftSchema>

export const saveBodySchema = z.object({
  draft: draftSchema,
  saved: z.array(z.boolean()).length(5).default([false, false, false, false, false]),
  step: z.number().int().min(0).max(4).default(0),
  aiPrompt: z.string().max(2000).optional(),
}).refine((b) => JSON.stringify(b.draft).length <= 200_000, { message: 'campaign is too large' })
export type SaveBody = z.infer<typeof saveBodySchema>

export const listQuerySchema = z.object({
  status: z.string().max(200).optional(), // a tab (active|scheduled|draft|paused|completed) or a comma list of statuses
  channel: z.enum(CHANNELS).optional(),
  q: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
})

export const rejectBodySchema = z.object({ reason: z.string().trim().min(1, 'Reason should not be empty.').max(500) })

// ---------------------------------------------------------------- time zones
const pad = (n: number) => String(n).padStart(2, '0')

function offsetMinutes(utcMs: number, tz: string): number {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(utcMs))
  const g = (t: string) => Number(p.find((x) => x.type === t)?.value)
  return Math.round((Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - Math.floor(utcMs / 1000) * 1000) / 60_000)
}

export function validTimeZone(tz: string | undefined): string {
  if (!tz) return 'Asia/Karachi'
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz } catch { return 'Asia/Karachi' }
}

const isDate = (s: string | undefined): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`))
const isTime = (s: string | undefined): s is string => !!s && /^([01]\d|2[0-3]):[0-5]\d$/.test(s)

/** Wall-clock date + time in a time zone -> the UTC instant. */
export function zonedToUtc(date: string, time: string, tzIn?: string): Date {
  const tz = validTimeZone(tzIn)
  const [y, mo, d] = date.split('-').map(Number)
  const [h, mi] = time.split(':').map(Number)
  const guess = Date.UTC(y!, mo! - 1, d!, h!, mi!)
  const first = guess - offsetMinutes(guess, tz) * 60_000
  const second = guess - offsetMinutes(first, tz) * 60_000
  return new Date(second)
}

/** UTC instant -> wall clock in a zone. */
export function wallClock(at: Date, tzIn?: string): { date: string; time: string; weekday: number } {
  const tz = validTimeZone(tzIn)
  const ms = at.getTime() + offsetMinutes(at.getTime(), tz) * 60_000
  const l = new Date(ms)
  return { date: `${l.getUTCFullYear()}-${pad(l.getUTCMonth() + 1)}-${pad(l.getUTCDate())}`, time: `${pad(l.getUTCHours())}:${pad(l.getUTCMinutes())}`, weekday: l.getUTCDay() }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export function fmtDay(date: string): string {
  const [y, m, d] = date.split('-')
  return `${d}-${MONTHS[Number(m) - 1]}-${y}`
}
export function fmtClock(time: string): string {
  const [h, m] = time.split(':').map(Number)
  return `${(h! % 12) || 12}:${pad(m!)} ${h! >= 12 ? 'PM' : 'AM'}`
}

// ---------------------------------------------------------------- schedule -> engine rows
const ORDER_STAGE_EVENT = 'Order Stage Changed'

export interface SchedulePlan {
  type: DbType
  sendAt: string | null
  /** campaigns.schedule jsonb (shape documented in 0003; periodic runs on Pakistan wall-clock time) */
  schedule: Record<string, unknown>
  /** campaigns.trigger_event jsonb */
  triggerEvent: Record<string, unknown> | null
  /** Short text for the list ("26-Dec-2026, 6:55 PM", "Every Friday 6:00 PM", "When: Added to Cart") */
  label: string
}

export function planSchedule(d: Draft): SchedulePlan {
  const s = d.schedule
  const tz = validTimeZone(s.timeZone)
  const time = isTime(s.time) ? s.time : '09:00'
  const base: Record<string, unknown> = {
    timezone: tz, frequency_cap: s.frequencyCap !== false, dnd: s.dnd !== false,
    ...(s.throttle && (s.throttlePerHour ?? 0) >= 1 ? { throttle_per_hour: Math.floor(s.throttlePerHour!) } : {}),
  }

  if (d.type === 'one-time') {
    const at = isDate(s.date) && isTime(s.time) ? zonedToUtc(s.date, s.time, tz) : null
    return {
      type: 'one_time', sendAt: at?.toISOString() ?? null, triggerEvent: null,
      schedule: { ...base, ...(at ? { send_at: at.toISOString() } : {}) },
      label: isDate(s.date) && isTime(s.time) ? `${fmtDay(s.date)}, ${fmtClock(s.time)}` : '',
    }
  }

  if (d.type === 'periodic') {
    const startDate = isDate(s.startDate) ? s.startDate : undefined
    const anchor = startDate ? zonedToUtc(startDate, time, tz) : null
    // the engine reads `time` and `days` as Pakistan wall clock: convert from the chosen zone
    const pkt = anchor ? wallClock(anchor, 'Asia/Karachi') : { date: '', time, weekday: 0 }
    const local = anchor ? wallClock(anchor, tz) : { date: '', time, weekday: 0 }
    const dayShift = anchor ? Math.round((Date.parse(`${pkt.date}T00:00:00Z`) - Date.parse(`${local.date}T00:00:00Z`)) / 86_400_000) : 0
    const repeat = s.repeat ?? 'weekly'
    const weekdayIdx = Math.max(0, WEEKDAYS.indexOf(s.weekday ?? 'Friday'))
    const every = Math.max(1, Math.floor(s.customEveryDays ?? 1))
    const periodic: PeriodicSchedule = {
      frequency: repeat, time: pkt.time,
      ...(repeat === 'weekly' ? { days: [(weekdayIdx + dayShift + 7) % 7] } : {}),
      ...(repeat === 'custom' ? { every_hours: every * 24 } : {}),
      ...(anchor ? { start: anchor.toISOString() } : {}),
      ...(isDate(s.endDate) ? { end: zonedToUtc(s.endDate, '23:59', tz).toISOString() } : {}),
    }
    const freq = repeat === 'daily' ? 'Every day' : repeat === 'weekly' ? `Every ${WEEKDAYS[weekdayIdx]}` : `Every ${every} day${every === 1 ? '' : 's'}`
    return { type: 'periodic', sendAt: null, triggerEvent: null, schedule: { ...base, periodic }, label: `${freq} ${fmtClock(time)}` }
  }

  const event = d.channel === 'popup' ? '' : s.triggerEvent ?? ''
  const label = d.channel === 'popup' ? 'Shows on the website' : event ? `When: ${event === ORDER_STAGE_EVENT ? `${event}: ${s.triggerStage ?? ''}` : event}` : ''
  return {
    type: 'event', sendAt: null, label,
    schedule: {
      ...base,
      ...(isDate(s.startDate) ? { active_from: zonedToUtc(s.startDate, '00:00', tz).toISOString() } : {}),
      ...(isDate(s.endDate) ? { active_until: zonedToUtc(s.endDate, '23:59', tz).toISOString() } : {}),
    },
    triggerEvent: event ? { event, where: event === ORDER_STAGE_EVENT && s.triggerStage ? { stage: s.triggerStage } : {}, delay_minutes: Math.max(0, Math.floor(s.delayMinutes ?? 0)) } : null,
  }
}

/** First run of a periodic campaign: the first slot at or after its start (the engine's nextPeriodicRun alone would skip the start day). */
export function firstPeriodicRun(p: PeriodicSchedule, now: Date): Date | null {
  const startMs = p.start ? Date.parse(p.start) : NaN
  if (Number.isFinite(startMs) && startMs > now.getTime()) {
    if (p.frequency === 'custom' && p.every_hours) return p.end && startMs > Date.parse(p.end) ? null : new Date(startMs)
    return nextPeriodicRun({ ...p, start: undefined }, new Date(startMs - 60_000))
  }
  return nextPeriodicRun(p, now)
}

// ---------------------------------------------------------------- goals, A/B, content versions
const OPS: Record<string, string> = { is: 'eq', 'is not': 'neq', 'is greater than': 'gt', 'is less than': 'lt', contains: 'contains' }

/** campaigns.goals in the shape core/orders.ts reads (attribution windows + revenue field). */
export function mapGoals(d: Draft): unknown[] {
  return d.goals.goals.map((g) => ({
    event: g.event,
    properties: g.props.map((p) => ({ field: p.name, op: OPS[p.op] ?? 'eq', value: p.value.trim() !== '' && Number.isFinite(Number(p.value)) ? Number(p.value) : p.value })),
    ...(g.revenueField ? { revenue_field: g.revenueField } : {}),
    attribution: { click_days: Math.max(1, Math.round(d.goals.clickDays)), view_days: Math.max(0, Math.round(d.goals.viewDays)) },
  }))
}

export function mapAbTest(d: Draft): Record<string, unknown> | null {
  const s = d.schedule
  if (!s.abEnabled || d.channel === 'popup') return null
  return { enabled: true, metric: s.abWinner ?? 'clicks', test_percent: Math.min(50, Math.max(10, s.abSplit ?? 20)), wait_hours: 4 }
}

const isUrl = (u: string | undefined): u is string => !!u && /^https?:\/\/\S+$/.test(u.trim())
/** The wizard's merge tags use `{{order_no}}`; the renderer calls it `order_number`. */
const tags = (t: string | undefined) => (t ?? '').replace(/\{\{\s*order_no\s*\}\}/g, '{{order_number}}')

const POPUP_FORMATS: Record<string, string> = { 'Centre pop-up': 'center', 'Full screen': 'full', 'Slide-in': 'slide', 'Top bar': 'top', 'Bottom bar': 'bottom', 'Small teaser tab': 'teaser' }
const POPUP_PAGES: Record<string, string> = { 'All pages': 'all', 'Home page': 'home', 'Product pages': 'product', Collections: 'collection', Cart: 'cart' }

export interface TemplateInfo { id: string; channel: string; html: string | null; wa_status: string | null }
export interface VersionInput { label: string; template_id: string | null; content: Record<string, unknown>; weight: number }

function popupContent(d: Draft, tpl: TemplateInfo | undefined): Record<string, unknown> {
  const p = d.content.popup ?? {}
  const v = p.visitors ?? {}
  const value = Math.max(1, Math.floor(p.triggerValue ?? 5))
  const triggers: Record<string, unknown> = ({
    arrival: { on: 'arrival' }, seconds: { on: 'delay', seconds: value }, scroll: { on: 'scroll', percent: Math.min(100, value) },
    exit: { on: 'exit_intent' }, pages: { on: 'pages_viewed', count: value }, cart: { on: 'add_to_cart' },
  } as Record<string, Record<string, unknown>>)[p.trigger ?? 'seconds'] ?? { on: 'delay', seconds: 5 }
  const pages = p.pages === 'Specific URLs'
    ? (p.pageUrls ?? '').split(/[\n,]+/).map((u) => u.trim()).filter(Boolean).map((u) => { try { return new URL(u).pathname } catch { return u.startsWith('/') ? u : `/${u}` } })
    : [POPUP_PAGES[p.pages ?? 'All pages'] ?? 'all']
  const device = (v.device ?? 'Any').toLowerCase()
  const freq = p.frequency ?? 'Once per visitor'
  return {
    name: p.popupName ?? '', format: POPUP_FORMATS[p.format ?? ''] ?? 'center', html: tpl?.html ?? '', triggers, pages,
    visitors: {
      type: v.newOrReturning === 'New visitors' ? 'new' : v.newOrReturning === 'Returning visitors' ? 'returning' : 'all',
      device: device === 'desktop' || device === 'mobile' ? device : 'all',
      ...(v.source && v.source !== 'Any' ? { source: v.source.toLowerCase().split(' ')[0] } : {}),
    },
    frequency: freq === 'Every X days' ? { mode: 'every_days', days: Math.max(1, Math.floor(p.frequencyDays ?? 7)) } : { mode: freq === 'Once per session' ? 'once_session' : 'once_visitor' },
    max_closes: Math.max(1, Math.floor(p.stopAfterCloses ?? 3)),
    stop_after_signup: p.stopAfterSignup !== false,
    after_signup: p.afterSignup ?? {},
  }
}

/** The message version rows (campaign_versions) for a draft; A/B gives 2-4 versions. */
export function buildVersions(d: Draft, templates: Map<string, TemplateInfo>): VersionInput[] {
  const c = d.content
  const tplId = d.channel === 'whatsapp' ? c.whatsapp?.templateId : c.templateId
  const tpl = tplId ? templates.get(tplId) : undefined
  const template_id = tpl?.id ?? null
  let base: Record<string, unknown> = {}
  switch (d.channel) {
    case 'email': {
      const e = c.email ?? {}
      base = { fromName: e.fromName ?? 'Mendeez', fromLocal: e.fromLocal ?? 'hello', subject: tags(e.subject), preheader: tags(e.preheader), ...(e.voucher ? { voucher: { expiry_days: Math.max(1, Math.floor(e.voucherExpiryDays ?? 5)) } } : {}) }
      break
    }
    case 'sms': base = { body: tags(c.sms?.text), opt_out_line: c.sms?.optOut !== false }; break
    case 'whatsapp': base = { variables: c.whatsapp?.vars ?? {} }; break
    case 'push': {
      const p = c.push ?? {}
      base = {
        title: tags(p.title), message: tags(p.message), link: p.link ?? '',
        ...(isUrl(p.image) ? { image: p.image.trim() } : {}), ...(isUrl(p.icon) ? { icon: p.icon.trim() } : {}),
        actions: (p.actions ?? []).map((a) => ({ title: a.label, link: a.url })),
        ttlSeconds: Math.round(Math.min(672, Math.max(1, p.expiryHours ?? 24)) * 3600),
      }
      break
    }
    case 'popup': base = popupContent(d, tpl); break
  }

  const s = d.schedule
  const n = s.abEnabled && d.channel !== 'popup' ? Math.min(4, Math.max(2, Math.floor(s.abVersions ?? 2))) : 1
  if (n === 1) return [{ label: 'A', template_id, content: base, weight: 100 }]
  return Array.from({ length: n }, (_, i) => {
    const line = tags(s.abVariants?.[i]).trim()
    const content: Record<string, unknown> = { ...base, variant: line }
    if (d.channel === 'email' && line) content.subject = line
    else if (d.channel === 'sms' && line) content.body = `${line} ${String(base.body ?? '')}`.trim()
    else if (d.channel === 'push' && line) content.message = `${line} ${String(base.message ?? '')}`.trim()
    return { label: String.fromCharCode(65 + i), template_id, content, weight: Math.floor(100 / n) }
  })
}

// ---------------------------------------------------------------- audience
export interface SegmentInfo { id: string; size: number; reach: Record<string, number> | null }

/** Reachable audience of a segment on a channel (pop-ups use the segment size, like the engine). */
export function audienceFor(seg: SegmentInfo | null | undefined, channel: Channel): number {
  if (!seg) return 0
  if (channel === 'popup') return Math.max(0, Number(seg.size) || 0)
  return Math.max(0, Number(seg.reach?.[channel] ?? 0))
}

// ---------------------------------------------------------------- validation before release
export interface CampaignLike {
  channel: Channel; type: DbType; segment_id: string | null; send_at: string | null
  schedule: { periodic?: PeriodicSchedule } & Record<string, unknown>
  trigger_event: { event?: string } | null
}
export interface VersionLike { label: string; template_id: string | null; content: Record<string, unknown> }
export interface StepLike { step: string; saved_at: string | null }

/** Everything that must be true before a campaign may be scheduled / approved. Empty list = ready. */
export function releaseProblems(c: CampaignLike, versions: VersionLike[], steps: StepLike[], segment: SegmentInfo | null, templates: Map<string, TemplateInfo>, now: Date): string[] {
  const out: string[] = []
  for (const step of ['segment', 'goals', 'content', 'schedule']) if (!steps.find((s) => s.step === step && s.saved_at)) out.push(`The ${step} step is not saved.`)
  if (!c.segment_id || !segment) out.push('Choose a segment.')
  else if (audienceFor(segment, c.channel) === 0) out.push('This segment has no reachable customers on this channel.')
  if (!versions.length) out.push('No content chosen.')
  const v = versions[0]
  if (v) {
    const tpl = v.template_id ? templates.get(v.template_id) : undefined
    const str = (k: string) => String(v.content[k] ?? '').trim()
    switch (c.channel) {
      case 'email': if (!str('subject')) out.push('The email subject is empty.'); if (!tpl) out.push('Choose an email design.'); break
      case 'sms': if (!str('body')) out.push('The SMS message is empty.'); break
      case 'whatsapp': if (!tpl) out.push('Choose a WhatsApp template.'); else if (tpl.wa_status !== 'approved') out.push('Only WhatsApp templates approved by Meta can be sent.'); break
      case 'push': if (!str('title') || !str('message')) out.push('The push title and message must not be empty.'); if (!isUrl(str('link'))) out.push('The push click link is not a valid URL.'); break
      case 'popup': if (!tpl) out.push('Choose a pop-up design.'); break
    }
  }
  if (c.type === 'one_time') {
    if (!c.send_at) out.push('Choose the send date and time.')
    else if (Date.parse(c.send_at) < now.getTime() - 60_000) out.push('The send time is in the past. Choose a later time.')
  }
  if (c.type === 'periodic') {
    const p = c.schedule.periodic
    if (!p || !firstPeriodicRun(p, now)) out.push('The periodic schedule has no upcoming run. Check the start and end dates.')
  }
  if (c.type === 'event' && c.channel !== 'popup' && !c.trigger_event?.event) out.push('Choose the event that triggers this campaign.')
  return out
}

/** What a release does. Executives cannot release: their campaigns always wait for a manager. Others wait only above the audience limit. */
export function releaseStatus(o: { canRelease: boolean; audience: number; approvalLimit: number; alreadyApproved: boolean; type: DbType }): { status: 'pending_approval' | 'scheduled' | 'active'; needsApproval: boolean } {
  const needsApproval = !o.canRelease || (o.audience > o.approvalLimit && !o.alreadyApproved)
  return { needsApproval, status: needsApproval ? 'pending_approval' : o.type === 'event' ? 'active' : 'scheduled' }
}

/** Where a paused campaign goes back to. */
export function resumeStatus(c: { type: DbType; last_run_at: string | null }): 'scheduled' | 'active' | 'sending' {
  if (c.type === 'event') return 'active'
  if (!c.last_run_at) return 'scheduled'
  return c.type === 'periodic' ? 'active' : 'sending'
}

// ---------------------------------------------------------------- segment rule chips
interface RuleLike { kind?: string; op?: string; items?: RuleLike[]; event?: string; field?: string; value?: unknown; channel?: string; action?: string; product?: string; category?: string; collection?: string; within_days?: number; negate?: boolean }

/** Human-readable chips for a segment's rule tree (the wizard shows the first few). */
export function ruleChips(rules: unknown, max = 8): string[] {
  const out: string[] = []
  const walk = (n: RuleLike | undefined, prefix: string) => {
    if (!n || out.length >= max) return
    if (Array.isArray(n.items)) { n.items.forEach((x, i) => walk(x, i === 0 ? prefix : `${n.op === 'or' ? 'OR' : 'AND'} `)); return }
    let t = ''
    switch (n.kind) {
      case 'did_event': t = `Did Event: ${n.event}`; break
      case 'not_event': t = `Did not do Event: ${n.event}`; break
      case 'attribute': t = `Have Attribute: ${n.field}${n.value !== undefined && n.value !== null ? ` ${n.value}` : ''}`; break
      case 'bought': t = `Bought: ${n.product ?? n.category ?? n.collection ?? 'anything'}`; break
      case 'engaged': t = `${n.negate ? 'Did not engage' : 'Engaged'}: ${n.channel} ${n.action} in ${n.within_days} days`; break
      case 'segment': t = 'In another segment'; break
      default: return
    }
    out.push(`${prefix}${t}`)
  }
  walk(rules as RuleLike, '')
  return out
}

// ---------------------------------------------------------------- numbers from the reporting views
const toNum = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
export const n0 = toNum

export interface StatsRow { sent?: unknown; delivered?: unknown; opened?: unknown; clicked?: unknown; replied?: unknown; failed?: unknown; opted_out?: unknown; not_sent?: unknown; conversions?: unknown; revenue?: unknown; cost?: unknown }
export interface CampaignStats { sent: number; delivered: number; opened: number; clicked: number; replied: number; failed: number; optedOut: number; notSent: number; conversions: number; revenue: number; cost: number }

/** Zeros when a campaign has no messages yet (the view has no row, or all nulls). */
export function toStats(r: StatsRow | null | undefined): CampaignStats {
  return {
    sent: toNum(r?.sent), delivered: toNum(r?.delivered), opened: toNum(r?.opened), clicked: toNum(r?.clicked), replied: toNum(r?.replied), failed: toNum(r?.failed),
    optedOut: toNum(r?.opted_out), notSent: toNum(r?.not_sent), conversions: toNum(r?.conversions), revenue: toNum(r?.revenue), cost: toNum(r?.cost),
  }
}

export interface DayPoint { date: string; sent: number; delivered: number; opened: number; clicked: number; conversions: number; revenue: number; ctr: number; cvr: number }

/** Per-day results (Pakistan time) from message timestamps and attributed orders. */
export function buildDaily(messages: Array<{ sent_at: string | null; delivered_at: string | null; read_at: string | null; clicked_at: string | null }>, attributions: Array<{ attributed_at: string; revenue: unknown }>): DayPoint[] {
  const days = new Map<string, DayPoint>()
  const at = (iso: string | null | undefined, key: 'sent' | 'delivered' | 'opened' | 'clicked' | 'conversions', add = 1, revenue = 0) => {
    if (!iso) return
    const ms = Date.parse(iso)
    if (Number.isNaN(ms)) return
    const date = new Date(ms + 5 * 3_600_000).toISOString().slice(0, 10)
    const p = days.get(date) ?? { date, sent: 0, delivered: 0, opened: 0, clicked: 0, conversions: 0, revenue: 0, ctr: 0, cvr: 0 }
    p[key] += add
    p.revenue += revenue
    days.set(date, p)
  }
  for (const m of messages) {
    at(m.sent_at, 'sent')
    at(m.delivered_at ?? m.read_at, 'delivered')
    at(m.read_at, 'opened')
    at(m.clicked_at, 'clicked')
  }
  for (const a of attributions) at(a.attributed_at, 'conversions', 1, toNum(a.revenue))
  return [...days.values()].sort((a, b) => (a.date < b.date ? -1 : 1)).map((p) => ({
    ...p, ctr: p.delivered > 0 ? Math.round((p.clicked * 1000) / p.delivered) / 10 : 0, cvr: p.delivered > 0 ? Math.round((p.conversions * 1000) / p.delivered) / 10 : 0,
  }))
}
