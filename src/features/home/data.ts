// Home screen helpers, calendar occasions and live "Find buyers for" cards.
import { customers, products } from '@/data/collections'
import type { Customer } from '@/data/types'
import { fmtRs } from '@/lib/format'
import { TODAY } from '@/lib/dates'

const DAY = 86_400_000
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function parseIso(iso: string) {
  const [y, m, d] = iso.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}
export function daysUntil(iso: string) {
  return Math.round((parseIso(iso) - TODAY) / DAY)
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

export interface Occasion {
  id: string
  name: string
  date: string // ISO yyyy-mm-dd
  kind: 'Occasion' | 'Sale' | 'Custom'
  note?: string
  custom?: boolean
}

export const defaultOccasions: Occasion[] = [
  { id: 'o1', name: 'Quaid-e-Azam Day', date: '2026-12-25', kind: 'Occasion', note: 'Public holiday' },
  { id: 'o2', name: 'New Year Sale', date: '2027-01-01', kind: 'Sale', note: 'Winter clearance' },
  { id: 'o3', name: 'Ramadan begins', date: '2027-02-08', kind: 'Occasion', note: 'Expected date, depends on moon sighting' },
  { id: 'o4', name: 'Pakistan Day', date: '2027-03-23', kind: 'Occasion' },
  { id: 'o5', name: 'Eid-ul-Fitr', date: '2027-03-10', kind: 'Occasion', note: 'Expected date, depends on moon sighting' },
  { id: 'o6', name: 'Eid-ul-Adha', date: '2027-05-17', kind: 'Occasion', note: 'Expected date, depends on moon sighting' },
  { id: 'o7', name: 'Independence Day', date: '2027-08-14', kind: 'Occasion' },
  { id: 'o8', name: '11.11 Sale', date: '2027-11-11', kind: 'Sale' },
  { id: 'o9', name: 'White Friday', date: '2027-11-26', kind: 'Sale' },
]

// ---------- Find buyers for ----------
export interface BuyerTarget {
  id: string
  kind: 'New product'
  title: string
  subtitle: string
  image?: string
  category: string
  likely: number // customers who bought in this category before
  signals: string[]
  matches: Customer[] // best matches first
}

const rfmTotal = (c: Customer) => c.rfm.r + c.rfm.f + c.rfm.m

/** One card per Shopify product. Likely buyers are customers who have ordered in the product's category. */
export function buyerTargets(): BuyerTarget[] {
  return products.map((p) => {
    const matches = customers.filter((c) => c.totalOrders > 0 && c.topCategories.includes(p.category)).sort((a, b) => rfmTotal(b) - rfmTotal(a))
    const price = p.salePrice ?? p.price
    return {
      id: p.id,
      kind: 'New product',
      title: p.title,
      subtitle: p.salePrice ? `${fmtRs(price)} · was ${fmtRs(p.price)}` : fmtRs(price),
      image: p.image || undefined,
      category: p.category,
      likely: matches.length,
      signals: [`Bought ${p.category} before`],
      matches,
    }
  })
}

// ---------- Reach customers who ----------
export interface Shortcut {
  id: string
  title: string
  description: string
}

// Sizes, rules and reach are derived from the customer base in liveShortcuts.ts.
export const shortcuts: Shortcut[] = [
  { id: 'r1', title: 'Ordered 3+ times', description: 'Loyal repeat buyers' },
  { id: 'r2', title: 'Stopped ordering', description: 'No order in 60+ days' },
  { id: 'r3', title: 'Spend the most', description: 'Top 10% by total spent' },
  { id: 'r4', title: 'Only buy on sale', description: 'Every order had a discount' },
  { id: 'r5', title: 'Want a matching product', description: 'Bought a shirt, no trousers yet' },
]
