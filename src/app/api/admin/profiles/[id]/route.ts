import { PERMISSIONS, audit, authorizeAdmin } from '../../../_lib/auth'
import { json, parseJson, safe, validate, idParam } from '../../../_lib/http'
import { deleteProfile, getProfileDetail, updateProfile, updateProfileSchema } from '@/server/admin/audience'
import { handle } from '../_util'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ id: string }> }

export const GET = safe('admin/profiles/[id]:get', async (req, { params }: Ctx) => handle(async () => {
  const auth = await authorizeAdmin(req, PERMISSIONS.view)
  if (!auth.ok) return auth.res
  const id = validate((await params).id, idParam)
  if (!id.ok) return id.res
  return json(await getProfileDetail(auth.db, id.data))
}))

export const PATCH = safe('admin/profiles/[id]:update', async (req, { params }: Ctx) => handle(async () => {
  const auth = await authorizeAdmin(req, PERMISSIONS.manageSegments)
  if (!auth.ok) return auth.res
  const id = validate((await params).id, idParam)
  if (!id.ok) return id.res
  const body = await parseJson(req, updateProfileSchema)
  if (!body.ok) return body.res
  await updateProfile(auth.db, id.data, body.data)
  await audit(auth.db, auth.user, 'update', 'customer', id.data, { fields: Object.keys(body.data) })
  return json({ id: id.data })
}))

export const DELETE = safe('admin/profiles/[id]:delete', async (req, { params }: Ctx) => handle(async () => {
  const auth = await authorizeAdmin(req, PERMISSIONS.settings)
  if (!auth.ok) return auth.res
  const id = validate((await params).id, idParam)
  if (!id.ok) return id.res
  const r = await deleteProfile(auth.db, id.data)
  await audit(auth.db, auth.user, 'delete', 'customer', id.data, { result: r.removed })
  return json(r)
}))
