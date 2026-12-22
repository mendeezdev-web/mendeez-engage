import { PERMISSIONS, audit, authorizeAdmin } from '../../../_lib/auth'
import { json, parseQuery, safe } from '../../../_lib/http'
import { exportQuerySchema, listProfiles } from '@/server/admin/audience'
import { handle } from '../_util'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// One page (up to 500 rows) of the filtered list for a CSV export. Admin only; the export is logged once, on the first page.
export const GET = safe('admin/profiles:export', async (req) => handle(async () => {
  const auth = await authorizeAdmin(req, PERMISSIONS.dataExport)
  if (!auth.ok) return auth.res
  const q = parseQuery(req, exportQuerySchema)
  if (!q.ok) return q.res
  const page = await listProfiles(auth.db, q.data)
  if (q.data.offset === 0) await audit(auth.db, auth.user, 'export', 'customers', null, { filters: { ...q.data, limit: undefined, offset: undefined }, rows: page.total })
  return json(page)
}))
