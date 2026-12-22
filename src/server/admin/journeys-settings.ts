// Journey settings (the six-step wizard) <-> the `journeys` columns the engine reads. Pure functions, no I/O.
//   settings.entryType/event  -> journeys.type, journeys.trigger
//   allowWhileInOther/reentry -> journeys.entry
//   goal*                     -> journeys.goal
//   exitEvents/exitOnGoal     -> journeys.exit_criteria
//   start/end/timezone/quiet  -> journeys.schedule
//   periodic*                 -> journeys.periodic, journeys.next_run_at
// The wizard's own copy of the settings (needed to show the steps again) is stored in journeys.trigger.ui.
import { z } from 'zod'
import { fieldRule, type RuleGroup, type RuleItem, type SegmentRule } from './journeys-graph'

const short = (n: number) => z.string().max(n)

const ruleRow = z.object({
  id: short(40), kind: z.enum(['did', 'didnt', 'attr']), subject: short(120), op: short(20), value: short(200), window: short(10),
})
export const settingsSchema = z.object({
  entryType: z.enum(['event', 'one-time', 'periodic']),
  event: short(120),
  oneTimeDate: short(10), oneTimeTime: short(5),
  periodicFreq: z.enum(['daily', 'weekly', 'monthly']), periodicDay: short(20), periodicTime: short(5),
  allowWhileInOther: z.boolean(),
  allowReentry: z.boolean(), reentryAmount: z.number().min(0).max(3650), reentryUnit: short(10),
  segmentMode: z.enum(['saved', 'rules', 'everyone']), segmentId: short(64),
  ruleGroups: z.array(z.object({ id: short(40), join: z.enum(['AND', 'OR']), rows: z.array(ruleRow).max(30) })).max(10),
  goalEvent: short(120), goalWindowAmount: z.number().min(0).max(3650), goalWindowUnit: short(10),
  exitEvents: z.array(short(120)).max(40), exitOnGoal: z.boolean(),
  startDate: short(10), endDate: short(10), timezone: short(40),
  quietHoursOn: z.boolean(), quietStart: short(5), quietEnd: short(5),
})
export type JourneySettings = z.infer<typeof settingsSchema>

export const ENGINE_TYPE = { event: 'event', 'one-time': 'one_time', periodic: 'periodic' } as const
export const UI_ENTRY_TYPE = { event: 'event', one_time: 'one-time', periodic: 'periodic' } as const

// ---------------------------------------------------------------- time
/** Fixed offsets (hours from UTC). Pakistan and UTC have no DST; London is treated as GMT, which is wrong only in summer. */
const TZ_OFFSET_H: Record<string, number> = { 'Asia/Karachi': 5, 'Asia/Dubai': 4, 'Europe/London': 0, UTC: 0 }
export const tzOffsetH = (tz: string): number => TZ_OFFSET_H[tz] ?? 5

/** "2026-12-26" + "12:00" in `tz` -> UTC Date (null when either part is malformed). */
export function zonedToUtc(date: string, time: string, tz: string): Date | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  const t = /^(\d{2}):(\d{2})$/.exec(time)
  if (!d || !t) return null
  return new Date(Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(t[1]) - tzOffsetH(tz), Number(t[2])))
}

/** UTC Date -> "yyyy-MM-dd HH:mm" in `tz`. */
export function utcToZoned(d: Date, tz: string): string {
  const z = new Date(d.getTime() + tzOffsetH(tz) * 3_600_000)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${z.getUTCFullYear()}-${p(z.getUTCMonth() + 1)}-${p(z.getUTCDate())} ${p(z.getUTCHours())}:${p(z.getUTCMinutes())}`
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/**
 * First run of a one-time / periodic journey. null = cannot be computed (bad date) or in the past (one-time).
 * Periodic: the next daily/weekly occurrence at the chosen time on or after max(today, start date).
 */
export function firstRunAt(s: JourneySettings, now: Date): Date | null {
  const tz = s.timezone
  if (s.entryType === 'one-time') {
    const at = zonedToUtc(s.oneTimeDate, s.oneTimeTime, tz)
    return at && at.getTime() > now.getTime() ? at : null
  }
  if (s.entryType !== 'periodic' || s.periodicFreq === 'monthly') return null
  const today = utcToZoned(now, tz).slice(0, 10)
  const day = s.startDate && s.startDate > today ? s.startDate : today
  let at = zonedToUtc(day, s.periodicTime, tz)
  if (!at) return null
  if (s.periodicFreq === 'weekly') {
    const want = Math.max(0, WEEKDAYS.indexOf(s.periodicDay))
    for (let i = 0; i < 7; i++) {
      const dow = new Date(at.getTime() + tzOffsetH(tz) * 3_600_000).getUTCDay()
      if (dow === want) break
      at = new Date(at.getTime() + 86_400_000)
    }
  }
  const step = (s.periodicFreq === 'weekly' ? 7 : 1) * 86_400_000
  while (at.getTime() <= now.getTime()) at = new Date(at.getTime() + step)
  return at
}

/** The engine's periodic runner works in Pakistan time: express the chosen local time of day as HH:MM in PKT. */
export function pktTimeOfDay(time: string, tz: string): string {
  const [h = 0, m = 0] = time.split(':').map(Number)
  const mins = (((h * 60 + m + (5 - tzOffsetH(tz)) * 60) % 1440) + 1440) % 1440
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`
}

// ---------------------------------------------------------------- rule builder rows -> segment rules
const WINDOW_DAYS: Record<string, number> = { '7d': 7, '30d': 30, '60d': 60, '90d': 90 }
export const ATTRIBUTE_LABELS = ['City', 'Total orders', 'Total spent', 'Days since last order', 'Lifecycle stage', 'Language', 'Gender', 'COD refused orders', 'Channel consent: WhatsApp']

export function rowToRule(r: JourneySettings['ruleGroups'][number]['rows'][number]): SegmentRule | string {
  if (r.kind === 'attr') return fieldRule(r.subject, r.op, r.value)
  if (!r.subject) return 'choose an event'
  const date = WINDOW_DAYS[r.window] ? { type: 'in_last_days' as const, n: WINDOW_DAYS[r.window]! } : undefined
  return r.kind === 'did' ? { kind: 'did_event', event: r.subject, ...(date ? { date } : {}) } : { kind: 'not_event', event: r.subject, ...(date ? { date } : {}) }
}

/** The wizard's OR-of-groups (each group AND / OR inside) as one segment rule tree. */
export function ruleGroupsToSegment(groups: JourneySettings['ruleGroups']): RuleGroup | string {
  const items: RuleItem[] = []
  for (const g of groups) {
    const rules: RuleItem[] = []
    for (const row of g.rows) {
      const r = rowToRule(row)
      if (typeof r === 'string') return r
      rules.push(r)
    }
    if (rules.length) items.push({ op: g.join === 'OR' ? 'or' : 'and', items: rules })
  }
  if (!items.length) return 'add at least one condition'
  return { op: 'or', items }
}

// ---------------------------------------------------------------- settings -> journeys columns
const UNIT_DAYS: Record<string, number> = { minutes: 1 / 1440, hours: 1 / 24, days: 1, weeks: 7 }
const toDays = (amount: number, unit: string) => Math.round(amount * (UNIT_DAYS[unit] ?? 1) * 100) / 100

export function triggerLabel(s: JourneySettings): string {
  if (s.entryType === 'event') return `Customer does: ${s.event}`
  if (s.entryType === 'one-time') return `Segment enters on ${s.oneTimeDate} at ${s.oneTimeTime}`
  return `Segment enters ${s.periodicFreq} at ${s.periodicTime}`
}

export interface ColumnsInput {
  settings: JourneySettings
  wizardStep: number
  /** the trigger block's config: a "date" trigger (birthday) makes the engine's daily scanner enroll people. */
  triggerBlock?: Record<string, unknown>
  segmentId: string | null
  ruleSegmentId?: string | null
  createdBy?: string
}

export function settingsToColumns(i: ColumnsInput): Record<string, unknown> {
  const s = i.settings
  const date = i.triggerBlock?.kind === 'date' && String(i.triggerBlock.dateField ?? '').toLowerCase() === 'birthday'
  const trigger = date
    ? { kind: 'date', field: 'birthday', offsetDays: Number(i.triggerBlock?.offsetDays ?? 7) }
    : s.entryType === 'event' ? { kind: 'event', event: s.event, where: {} } : { kind: 'schedule' }
  const exit = [...new Set([...s.exitEvents, ...(s.exitOnGoal && s.goalEvent ? [s.goalEvent] : [])])].map((event) => ({ event }))
  return {
    type: ENGINE_TYPE[s.entryType],
    trigger: { ...trigger, ui: { settings: s, wizardStep: i.wizardStep, ruleSegmentId: i.ruleSegmentId ?? null, createdBy: i.createdBy ?? null } },
    entry: {
      allow_while_in_other: s.allowWhileInOther,
      reentry: { allowed: s.allowReentry, after_days: s.allowReentry ? toDays(s.reentryAmount, s.reentryUnit) : 0 },
    },
    segment_id: i.segmentId,
    goal: s.goalEvent ? { event: s.goalEvent, window_days: toDays(s.goalWindowAmount, s.goalWindowUnit) } : {},
    exit_criteria: exit,
    schedule: { start: s.startDate || null, end: s.endDate || null, timezone: s.timezone, quiet_hours: s.quietHoursOn, quiet_start: s.quietStart, quiet_end: s.quietEnd },
    periodic: s.entryType === 'periodic' ? { frequency: s.periodicFreq, time: pktTimeOfDay(s.periodicTime, s.timezone), ...(s.periodicFreq === 'weekly' ? { day: s.periodicDay } : {}) } : null,
  }
}

/** Settings problems that block publishing (the wizard's own checks run in the browser; these are the server's). */
export function settingsProblems(s: JourneySettings, now: Date, hasSegment: boolean): string[] {
  const out: string[] = []
  if (s.entryType === 'event' && !s.event) out.push('Choose the event that makes customers enter (step 1).')
  if (s.entryType !== 'event' && !hasSegment) out.push('Scheduled journeys need a segment so we know who enters (step 2).')
  if (s.entryType === 'one-time' && !firstRunAt(s, now)) out.push('The one-time date and time must be in the future (step 1).')
  if (s.entryType === 'periodic') {
    if (s.periodicFreq === 'monthly') out.push('Monthly journeys are not supported by the journey engine yet. Choose daily or weekly (step 1).')
    else if (!firstRunAt(s, now)) out.push('Set the time of day the journey runs (step 1).')
  }
  if (s.endDate && s.startDate && s.endDate < s.startDate) out.push('The end date must be after the start date (step 5).')
  if (s.allowReentry && !(s.reentryAmount > 0)) out.push('Enter how soon customers can re-enter (step 1).')
  return out
}
