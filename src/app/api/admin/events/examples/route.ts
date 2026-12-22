import { PERMISSIONS, authorizeAdmin } from '@/app/api/_lib/auth'
import { json, parseQuery, safe } from '@/app/api/_lib/http'
import { z } from 'zod'
import { eventExamples } from '@/server/admin/reports'

const query = z.object({ name: z.string().min(1).max(120) })

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Read-only. Every dashboard role may read reports.
export const GET = safe('admin/events/examples', async (req) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.view)
  if (!auth.ok) return auth.res
  const q = parseQuery(req, query)
  if (!q.ok) return q.res
  return json(await eventExamples(auth.db, q.data.name))
})
