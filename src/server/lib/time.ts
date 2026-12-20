// Pakistan time helpers. Pakistan has no DST: Asia/Karachi is a fixed UTC+5.

export const PKT_OFFSET_MIN = 5 * 60

/** Shift a Date so that its UTC getters return Pakistan wall-clock values. */
export function toPkt(d: Date): Date {
  return new Date(d.getTime() + PKT_OFFSET_MIN * 60_000)
}

export function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/** YYYY-MM-DD in Pakistan time. */
export function pktDayKey(d: Date): string {
  const p = toPkt(d)
  return `${p.getUTCFullYear()}-${pad(p.getUTCMonth() + 1)}-${pad(p.getUTCDate())}`
}

/** ISO week key in Pakistan time, e.g. 2026-W51 (weeks start Monday). */
export function pktWeekKey(d: Date): string {
  const p = toPkt(d)
  const t = new Date(Date.UTC(p.getUTCFullYear(), p.getUTCMonth(), p.getUTCDate()))
  const day = t.getUTCDay() || 7
  t.setUTCDate(t.getUTCDate() + 4 - day)
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1))
  const week = Math.ceil(((t.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7)
  return `${t.getUTCFullYear()}-W${pad(week)}`
}

export function parseHHMM(s: string): number {
  const [h, m] = s.split(':').map(Number)
  return (h ?? 0) * 60 + (m ?? 0)
}

/** Minutes since midnight Pakistan time. */
export function pktMinuteOfDay(d: Date): number {
  const p = toPkt(d)
  return p.getUTCHours() * 60 + p.getUTCMinutes()
}

export const addMinutes = (d: Date, m: number) => new Date(d.getTime() + m * 60_000)
export const addHours = (d: Date, h: number) => new Date(d.getTime() + h * 3_600_000)
export const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000)
export const daysBetween = (a: Date, b: Date) => (b.getTime() - a.getTime()) / 86_400_000

/** Start of the minute (UTC) as ISO, used as the throttle bucket key. */
export function minuteBucket(d: Date): string {
  const t = new Date(d)
  t.setUTCSeconds(0, 0)
  return t.toISOString()
}
