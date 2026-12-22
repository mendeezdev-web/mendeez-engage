import { PERMISSIONS, audit, authorizeAdmin } from '../../../_lib/auth'
import { fail, idParam, json, parseJson, safe, validate } from '../../../_lib/http'
import { deleteTemplate, getTemplate, updateTemplate, updateTemplateSchema } from '@/server/admin/templates'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }

export const GET = safe('admin/templates/[id]:get', async (req, { params }: Ctx) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.view)
  if (!auth.ok) return auth.res
  const id = validate((await params).id, idParam)
  if (!id.ok) return id.res
  const row = await getTemplate(auth.db, id.data)
  return row ? json(row) : fail(404, 'template not found')
})

export const PATCH = safe('admin/templates/[id]:update', async (req, { params }: Ctx) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.draftCampaigns)
  if (!auth.ok) return auth.res
  const id = validate((await params).id, idParam)
  if (!id.ok) return id.res
  const parsed = await parseJson(req, updateTemplateSchema)
  if (!parsed.ok) return parsed.res
  const r = await updateTemplate(auth.db, id.data, parsed.data)
  if (!r.ok) return fail(r.status, r.error)
  await audit(auth.db, auth.user, 'update', 'template', id.data, { fields: Object.keys(parsed.data) })
  return json(r.data)
})

export const DELETE = safe('admin/templates/[id]:delete', async (req, { params }: Ctx) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.draftCampaigns)
  if (!auth.ok) return auth.res
  const id = validate((await params).id, idParam)
  if (!id.ok) return id.res
  const r = await deleteTemplate(auth.db, id.data)
  if (!r.ok) return fail(r.status, r.error)
  await audit(auth.db, auth.user, 'delete', 'template', id.data, { name: r.data.name, channel: r.data.channel })
  return json({ ok: true })
})
