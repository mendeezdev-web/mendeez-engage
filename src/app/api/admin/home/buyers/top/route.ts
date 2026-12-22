import { PERMISSIONS, authorizeAdmin } from '@/app/api/_lib/auth'
import { json, parseQuery, safe } from '@/app/api/_lib/http'
import { z } from 'zod'
import { productTopBuyers } from '@/server/admin/reports'

const query = z.object({ productId: z.guid() })

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Read-only. Every dashboard role may read it.
export const GET = safe('admin/home/buyers/top', async (req) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.view)
  if (!auth.ok) return auth.res
  const q = parseQuery(req, query)
  if (!q.ok) return q.res
  return json(await productTopBuyers(auth.db, q.data.productId))
})
