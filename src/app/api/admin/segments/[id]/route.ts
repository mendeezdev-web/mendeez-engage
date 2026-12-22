import { PERMISSIONS, audit, authorizeAdmin } from '../../../_lib/auth'
import { json, parseJson, safe, validate, idParam } from '../../../_lib/http'
import { deleteSegment, getSegment, segmentSchema, updateSegment } from '@/server/admin/audience'
import { getEnv } from '@/server/env'
import { handle } from '../../profiles/_util'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ id: string }> }

export const GET = safe('admin/segments/[id]:get', async (req, { params }: Ctx) => handle(async () => {
  const auth = await authorizeAdmin(req, PERMISSIONS.view)
  if (!auth.ok) return auth.res
  const id = validate((await params).id, idParam)
  if (!id.ok) return id.res
  return json(await getSegment(auth.db, id.data))
}))

export const PUT = safe('admin/segments/[id]:update', async (req, { params }: Ctx) => handle(async () => {
  const auth = await authorizeAdmin(req, PERMISSIONS.manageSegments)
  if (!auth.ok) return auth.res
  const id = validate((await params).id, idParam)
  if (!id.ok) return id.res
  const body = await parseJson(req, segmentSchema)
  if (!body.ok) return body.res
  const seg = await updateSegment(getEnv(), auth.db, id.data, body.data)
  await audit(auth.db, auth.user, 'update', 'segment', seg.id, { name: seg.name, rules: body.data.rules.length })
  return json(seg)
}))

export const DELETE = safe('admin/segments/[id]:delete', async (req, { params }: Ctx) => handle(async () => {
  const auth = await authorizeAdmin(req, PERMISSIONS.manageSegments)
  if (!auth.ok) return auth.res
  const id = validate((await params).id, idParam)
  if (!id.ok) return id.res
  const r = await deleteSegment(auth.db, id.data)
  await audit(auth.db, auth.user, 'delete', 'segment', id.data, { name: r.name })
  return json({ ok: true })
}))
