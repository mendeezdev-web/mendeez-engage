import { addDays, format, parseISO } from 'date-fns'
import { ENTRY_LABEL } from './types'
import type { JourneyRecord, JourneySettings } from './types'

/** The app's fixed "today". */
export const TODAY = new Date(2026, 11, 20)
export const TODAY_ISO = format(TODAY, 'yyyy-MM-dd')

/** "2026-12-19" -> "19-Dec-2026" */
export function fmtDate(d?: string): string {
  if (!d) return '—'
  const iso = d.length > 10 ? d.slice(0, 10) : d
  try { return format(parseISO(iso), 'd-MMM-yyyy') } catch { return d }
}

/** "12:00" -> "12:00 PM" */
export function fmtTime(t: string): string {
  const [h, m] = t.split(':').map(Number)
  if (Number.isNaN(h)) return t
  const suffix = h >= 12 ? 'PM' : 'AM'
  const hh = h % 12 === 0 ? 12 : h % 12
  return `${hh}:${String(m ?? 0).padStart(2, '0')} ${suffix}`
}

export function fmtDateTime(s?: string): string {
  if (!s) return '—'
  const [d, t] = s.split(' ')
  return t ? `${fmtDate(d)} at ${fmtTime(t)}` : fmtDate(d)
}

export function entryLine(s: JourneySettings): string {
  if (s.entryType === 'one-time') {
    return s.oneTimeDate ? `Customers will enter the journey ${fmtDate(s.oneTimeDate)} at ${fmtTime(s.oneTimeTime)}` : 'Pick a date to see when customers will enter.'
  }
  if (s.entryType === 'periodic') {
    const when = s.periodicFreq === 'daily' ? 'every day' : s.periodicFreq === 'weekly' ? `every ${s.periodicDay}` : `on day ${s.periodicDay} of every month`
    return `Customers matching the segment will enter the journey ${when} at ${fmtTime(s.periodicTime)}, starting ${fmtDate(s.startDate)}`
  }
  return `Customers will enter the journey the moment they do "${s.event}"`
}

export function reentryLine(s: JourneySettings): string {
  const a = s.allowWhileInOther ? 'Customers can enter while they are in another journey.' : 'Customers already in another journey are skipped.'
  const b = s.allowReentry ? `Customers can re-enter ${s.reentryAmount} ${s.reentryUnit} after exiting.` : 'Customers can go through this journey only once.'
  return `${a} ${b}`
}

export function nextRunOf(r: JourneyRecord): string | undefined {
  if (r.status === 'paused') return undefined
  if (r.nextRun) return r.nextRun
  if (r.status === 'draft') return undefined
  const s = r.settings
  if (r.type === 'one-time') return `${s.oneTimeDate} ${s.oneTimeTime}`
  if (r.type === 'periodic') return `${format(addDays(TODAY, 1), 'yyyy-MM-dd')} ${s.periodicTime}`
  return undefined
}

export const entryTypeLabel = (t: keyof typeof ENTRY_LABEL) => ENTRY_LABEL[t]
