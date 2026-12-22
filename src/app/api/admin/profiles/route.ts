import { PERMISSIONS, audit, authorizeAdmin } from '../../_lib/auth'
import { json, parseJson, parseQuery, safe } from '../../_lib/http'
import { createProfile, createProfileSchema, listProfiles, listQuerySchema } from '@/server/admin/audience'
import { handle } from './_util'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Customer profiles list: server-side paging (limit/offset, default 50, max 200), search and filters.
export const GET = safe('admin/profiles:list', async (req) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.view)
  if (!auth.ok) return auth.res
  const q = parseQuery(req, listQuerySchema)
  if (!q.ok) return q.res
  return json(await listProfiles(auth.db, q.data))
})

export const POST = safe('admin/profiles:create', async (req) => handle(async () => {
  const auth = await authorizeAdmin(req, PERMISSIONS.manageSegments)
  if (!auth.ok) return auth.res
  const body = await parseJson(req, createProfileSchema)
  if (!body.ok) return body.res
  const { id } = await createProfile(auth.db, body.data)
  await audit(auth.db, auth.user, 'create', 'customer', id, { source: 'dashboard' })
  return json({ id }, 201)
}))
