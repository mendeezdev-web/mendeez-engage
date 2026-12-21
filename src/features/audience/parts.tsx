"use client"

import { toast } from 'sonner'
import type { Opt } from '@/components/app/simple-select'
import { downloadCsv } from '@/lib/csv'
import { fmtNum } from '@/lib/format'
import { getPool } from './pool'
import type { Profile } from './pool'
import { computeAudience } from './rules'
import type { Rule } from './rules'
import { logExport } from './store'

export const opts = (arr: readonly string[]): Opt[] => arr.map((a) => ({ value: a, label: a }))

export { Sparkline } from '@/components/app/sparkline'

export const TREND_LABELS = ['6 mo ago', '5 mo', '4 mo', '3 mo', '2 mo', 'Now']

export function profileRow(c: Profile): (string | number)[] {
  return [c.id, c.name, c.phone, c.email ?? '', c.city, c.gender, c.language, c.totalOrders, c.totalSpent, c.lastOrder ?? '', c.lifecycle, c.consent.whatsapp.optedIn ? 'yes' : 'no', c.consent.sms.optedIn ? 'yes' : 'no', c.consent.email.optedIn ? 'yes' : 'no', c.consent.push.optedIn ? 'yes' : 'no']
}
export const PROFILE_HEAD = ['id', 'name', 'phone', 'email', 'city', 'gender', 'language', 'total_orders', 'total_spent', 'last_order', 'lifecycle', 'optin_whatsapp', 'optin_sms', 'optin_email', 'optin_push']

export function exportSegmentCsv(name: string, rules: Rule[]) {
  const a = computeAudience(rules)
  const pool = getPool()
  if (!a.total) { toast.error('This segment has no customers to export.'); return }
  downloadCsv(`segment_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.csv`, [PROFILE_HEAD, ...a.ids.map((i) => profileRow(pool[i]))])
  logExport(`Segment: ${name}`, a.total)
  toast.success(`Exported ${fmtNum(a.total)} customers to CSV`, { description: 'The export has been logged.' })
}

/** Renders customer-supplied text; any Arabic-script (Urdu) string gets the Urdu font and bidi isolation. */
export function Txt({ children }: { children: string }) {
  if (!/[\u0600-\u06FF]/.test(children)) return <>{children}</>
  return <bdi lang="ur" dir="rtl" className="urdu">{children}</bdi>
}
