// Home screen types and helpers. All figures come from /api/admin/home/* (src/server/admin/reports.ts); nothing here is sample data.
import type { Channel } from '@/data/types'

const DAY = 86_400_000
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function parseIso(iso: string) {
  const [y, m, d] = iso.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}
/** Whole days from `today` to `iso` (both "YYYY-MM-DD"; `today` is the server's Karachi date). */
export function daysUntil(iso: string, today: string) {
  return Math.round((parseIso(iso) - parseIso(today)) / DAY)
}
export function fmtDate(iso: string) {
  const t = new Date(parseIso(iso))
  return `${DOW[t.getUTCDay()]} ${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}`
}
export function countdownLabel(n: number) {
  if (n === 0) return 'Today'
  if (n === 1) return 'Tomorrow'
  return `${n} days`
}

/** "Thu 24 Dec, 3:00 pm" in Pakistan time, from an ISO instant. */
export function fmtWhen(iso: string) {
  const t = new Date(new Date(iso).getTime() + 5 * 3_600_000)
  const h = t.getUTCHours()
  const mm = String(t.getUTCMinutes()).padStart(2, '0')
  return `${DOW[t.getUTCDay()]} ${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]}, ${h % 12 || 12}:${mm} ${h < 12 ? 'am' : 'pm'}`
}

export interface Occasion { id: string; name: string; date: string; recurring: boolean; builtin: boolean }
export interface UpcomingItem { kind: 'campaign' | 'journey'; id: string; name: string; channel: Channel | null; at: string; detail: string }
export interface ChecklistItem { id: string; label: string; done: boolean; href: string | null }
export interface HomeProduct { id: string; title: string; price: number; salePrice: number | null; image: string | null; category: string | null }

export interface HomeSummary {
  today: string
  sentToday: { total: number; byChannel: Record<Channel, number>; truncated: boolean }
  upcoming: UpcomingItem[]
  occasions: Occasion[]
  audience: {
    customers: number
    segments: number
    optedIn: { whatsapp: number; sms: number; email: number; push: number }
    lifecycle: Array<{ key: 'new' | 'active' | 'at-risk' | 'lapsed'; count: number }>
  }
  campaigns: { total: number; drafts: number }
  setup: { channels: { whatsapp: boolean; sms: boolean; email: boolean; push: boolean; shopify: boolean }; items: ChecklistItem[] }
  products: HomeProduct[]
}

export interface Suggestion { id: string; title: string; detail: string; href: string }
export interface SuggestionsData { suggestions: Suggestion[]; source: string }

export interface TopBuyer { id: string; name: string | null; city: string | null; orders: number; score: number; channels: string[] }
export interface ProductBuyers { likely: number; top: TopBuyer[] }
