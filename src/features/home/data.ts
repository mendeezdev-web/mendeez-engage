// Mock data for the Home screen. "Today" in the app is 2026-12-20.
import type { Channel } from '@/data/types'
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
export type BuyerKind = 'New product' | 'New collection' | 'New discount' | 'Top product last week' | 'Top collection last week'

export interface BuyerTarget {
  id: string
  kind: BuyerKind
  title: string
  subtitle: string
  image?: string
  likely: number // customers likely to buy
  conv: number // predicted conversion % for the top audience
  signals: string[]
}

export const buyerTargets: BuyerTarget[] = [
  { id: 'b1', kind: 'New product', title: 'Winter Embroidered Kurta', subtitle: 'Rs 4,900 · was Rs 5,900', image: 'https://placehold.co/400x500/e5e5e5/525252?text=Kurta', likely: 8_420, conv: 6.4, signals: ['Bought kurtas before', 'Viewed winter collection', 'Price range Rs 4k-6k'] },
  { id: 'b2', kind: 'New product', title: 'Wool Blend Shawl', subtitle: 'Rs 3,800', image: 'https://placehold.co/400x500/e5e5e5/525252?text=Shawl', likely: 5_160, conv: 4.9, signals: ['Bought shawls before', 'Similar customers bought it', 'Female, 25-44'] },
  { id: 'b3', kind: 'New collection', title: 'Winter 2026', subtitle: '48 products', likely: 12_900, conv: 5.2, signals: ['Viewed 2+ winter products', 'Added winter items to cart', 'Bought in winter 2025'] },
  { id: 'b4', kind: 'New collection', title: 'Essentials', subtitle: '31 products', likely: 7_740, conv: 3.8, signals: ['Buys shirts or trousers', 'Repeat buyers', 'Mostly full price'] },
  { id: 'b5', kind: 'New discount', title: '20% off Slim Fit Trousers', subtitle: 'Rs 2,560 · was Rs 3,200', image: 'https://placehold.co/400x500/e5e5e5/525252?text=Trousers', likely: 9_310, conv: 7.1, signals: ['Usually buys on sale', 'Viewed trousers', 'Price sensitive'] },
  { id: 'b6', kind: 'New discount', title: 'White Friday early access', subtitle: 'Up to 50% off sitewide', likely: 21_400, conv: 4.3, signals: ['Bought on past sales', 'Opted in to WhatsApp', 'Active in last 90 days'] },
  { id: 'b7', kind: 'Top product last week', title: 'Winter Embroidered Kurta', subtitle: '612 sold last week', image: 'https://placehold.co/400x500/e5e5e5/525252?text=Kurta', likely: 6_050, conv: 5.8, signals: ['Similar to recent buyers', 'Viewed but did not buy', 'Same category affinity'] },
  { id: 'b8', kind: 'Top collection last week', title: 'Winter 2026', subtitle: 'Rs 18.4M revenue last week', likely: 11_300, conv: 4.6, signals: ['Browsed collection last 14 days', 'Bought winter items', 'Cart abandoners'] },
]

export const buyerFilters: { value: string; label: string; kinds: BuyerKind[] }[] = [
  { value: 'all', label: 'All', kinds: [] },
  { value: 'products', label: 'New products', kinds: ['New product'] },
  { value: 'collections', label: 'New collections', kinds: ['New collection'] },
  { value: 'discounts', label: 'New discounts', kinds: ['New discount'] },
  { value: 'top', label: 'Last week\'s top', kinds: ['Top product last week', 'Top collection last week'] },
]

export const sampleBuyers = [
  { name: 'Ayesha Khan', city: 'Lahore', score: 96, why: 'Bought 5 kurtas, viewed this twice' },
  { name: 'Sana Malik', city: 'Lahore', score: 91, why: 'Added similar item to cart' },
  { name: 'Hina Siddiqui', city: 'Karachi', score: 88, why: 'Customers like her bought it' },
  { name: 'Mariam Ali', city: 'Islamabad', score: 84, why: 'Usually buys in this price range' },
  { name: 'Zainab Tariq', city: 'Lahore', score: 79, why: 'Opened the last 4 winter emails' },
]

export const channelShare: Record<Exclude<Channel, 'popup'>, number> = { whatsapp: 0.97, sms: 0.98, email: 0.64, push: 0.07 }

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
