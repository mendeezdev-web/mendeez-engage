import { z } from 'zod'
import { PERMISSIONS } from '../../../_lib/auth'
import { json, parseQuery } from '../../../_lib/http'
import { ACTIVITY_KINDS, listActivity } from '@/server/admin/settings'
import { adminRoute } from '../../settings/_http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const query = z.object({ kind: z.enum(ACTIVITY_KINDS).default('all'), limit: z.coerce.number().int().min(1).max(500).default(100) })

export const GET = adminRoute('admin/team/activity:list', PERMISSIONS.view, async ({ req, auth }) => {
  const q = parseQuery(req, query)
  if (!q.ok) return q.res
  return json({ entries: await listActivity(auth.db, q.data.kind, q.data.limit) })
})
