import { PERMISSIONS, authorizeAdmin } from '@/app/api/_lib/auth'
import { json, parseQuery, safe } from '@/app/api/_lib/http'
import { channelReport, rangeQuery, resolveRange } from '@/server/admin/reports'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Read-only. Every dashboard role may read reports.
export const GET = safe('admin/reports/channels', async (req) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.view)
  if (!auth.ok) return auth.res
  const q = parseQuery(req, rangeQuery)
  if (!q.ok) return q.res
  return json(await channelReport(auth.db, resolveRange(q.data)))
})
