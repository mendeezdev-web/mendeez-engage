import { PERMISSIONS, authorizeAdmin } from '@/app/api/_lib/auth'
import { json, parseQuery, safe } from '@/app/api/_lib/http'
import { z } from 'zod'
import { productBuyers } from '@/server/admin/reports'

const query = z.object({ ids: z.string().max(2000).transform((s) => s.split(',').filter(Boolean)).pipe(z.array(z.guid()).max(24)) })

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Read-only. Every dashboard role may read reports.
export const GET = safe('admin/home/buyers', async (req) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.view)
  if (!auth.ok) return auth.res
  const q = parseQuery(req, query)
  if (!q.ok) return q.res
  return json({ likely: await productBuyers(auth.db, q.data.ids) })
})
