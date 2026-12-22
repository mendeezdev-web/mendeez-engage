import { PERMISSIONS, audit, authorizeAdmin } from '../../../../_lib/auth'
import { json, parseQuery, safe, validate, idParam } from '../../../../_lib/http'
import { segmentMembers } from '@/server/admin/audience'
import { z } from 'zod'
import { handle } from '../../../profiles/_util'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const query = z.object({ limit: z.coerce.number().int().min(1).max(500).default(500), offset: z.coerce.number().int().min(0).default(0) })

// One page (up to 500 rows) of a segment's members for a CSV export. Admin only; logged once, on the first page.
export const GET = safe('admin/segments/[id]:export', async (req, { params }: { params: Promise<{ id: string }> }) => handle(async () => {
  const auth = await authorizeAdmin(req, PERMISSIONS.dataExport)
  if (!auth.ok) return auth.res
  const id = validate((await params).id, idParam)
  if (!id.ok) return id.res
  const q = parseQuery(req, query)
  if (!q.ok) return q.res
  const page = await segmentMembers(auth.db, id.data, q.data.limit, q.data.offset)
  if (q.data.offset === 0) await audit(auth.db, auth.user, 'export', 'segment', id.data, { rows: page.total })
  return json(page)
}))
