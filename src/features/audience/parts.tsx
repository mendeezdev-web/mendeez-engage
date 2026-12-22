"use client"

import { toast } from 'sonner'
import type { Opt } from '@/components/app/simple-select'
import { api, withQuery } from '@/lib/api-client'
import { downloadCsv } from '@/lib/csv'
import { fmtNum } from '@/lib/format'
import type { ProfileList, ProfileRow } from '@/server/admin/audience-types'

export const opts = (arr: readonly string[]): Opt[] => arr.map((a) => ({ value: a, label: a }))

export { Sparkline } from '@/components/app/sparkline'

export const TREND_LABELS = ['6 mo ago', '5 mo', '4 mo', '3 mo', '2 mo', 'Now']

export const profileName = (p: { name: string | null; phone: string | null; email: string | null }) => p.name || p.phone || p.email || 'Unnamed customer'

const PROFILE_HEAD = ['id', 'name', 'phone', 'email', 'city', 'gender', 'language', 'total_orders', 'total_spent', 'last_order', 'lifecycle', 'optin_whatsapp', 'optin_sms', 'optin_email', 'optin_push']
const yn = (b: boolean) => (b ? 'yes' : 'no')
const profileRow = (c: ProfileRow): (string | number)[] => [c.id, c.name ?? '', c.phone ?? '', c.email ?? '', c.city ?? '', c.gender ?? '', c.language, c.totalOrders, c.totalSpent, c.lastOrderAt?.slice(0, 10) ?? '', c.lifecycle, yn(c.consent.whatsapp), yn(c.consent.sms), yn(c.consent.email), yn(c.consent.push)]

const EXPORT_CAP = 50_000

/** Reads every page from an admin export endpoint (500 rows each; admin only, logged by the server) and downloads one CSV. */
export async function exportCsv(endpoint: string, params: Record<string, string | number | undefined>, filename: string): Promise<boolean> {
  const rows: ProfileRow[] = []
  for (let offset = 0; offset < EXPORT_CAP; offset += 500) {
    const r = await api.get<ProfileList>(withQuery(endpoint, { ...params, limit: 500, offset }))
    if (!r.ok) { toast.error(r.error); return false }
    rows.push(...r.data.rows)
    if (r.data.rows.length < 500) break
  }
  if (!rows.length) { toast.error('There are no customers to export.'); return false }
  downloadCsv(filename, [PROFILE_HEAD, ...rows.map(profileRow)])
  toast.success(`Exported ${fmtNum(rows.length)} customers to CSV`, { description: 'The export has been logged.' })
  return true
}

export const exportSegmentCsv = (id: string, name: string) =>
  exportCsv(`/api/admin/segments/${id}/export`, {}, `segment_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.csv`)

/** Renders customer-supplied text; any Arabic-script (Urdu) string gets the Urdu font and bidi isolation. */
export function Txt({ children }: { children: string }) {
  if (!/[\u0600-\u06FF]/.test(children)) return <>{children}</>
  return <bdi lang="ur" dir="rtl" className="urdu">{children}</bdi>
}
