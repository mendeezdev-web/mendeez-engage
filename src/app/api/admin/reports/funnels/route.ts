import { PERMISSIONS, authorizeAdmin } from '@/app/api/_lib/auth'
import { json, parseQuery, safe } from '@/app/api/_lib/http'
import { funnelQuery, funnelReport, resolveRange } from '@/server/admin/reports'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Read-only. Every dashboard role may read reports.
export const GET = safe('admin/reports/funnels', async (req) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.view)
  if (!auth.ok) return auth.res
  const q = parseQuery(req, funnelQuery)
  if (!q.ok) return q.res
  return json(await funnelReport(auth.db, resolveRange(q.data), q.data))
})
