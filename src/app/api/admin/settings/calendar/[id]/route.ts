import { PERMISSIONS, audit, userUuid } from '../../../../_lib/auth'
import { idParam, json, parseJson, validate } from '../../../../_lib/http'
import { deleteOccasion, occasionPatchSchema, updateOccasion } from '@/server/admin/settings'
import { adminRoute } from '../../_http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const PATCH = adminRoute<{ id: string }>('admin/settings/calendar:update', PERMISSIONS.settings, async ({ req, auth, params }) => {
  const id = validate(params.id, idParam)
  if (!id.ok) return id.res
  const body = await parseJson(req, occasionPatchSchema)
  if (!body.ok) return body.res
  const o = await updateOccasion(auth.db, id.data, body.data, userUuid(auth.user))
  await audit(auth.db, auth.user, 'update', 'calendar_occasion', o.id, { name: o.name, ...body.data })
  return json({ ok: true })
})

export const DELETE = adminRoute<{ id: string }>('admin/settings/calendar:delete', PERMISSIONS.settings, async ({ auth, params }) => {
  const id = validate(params.id, idParam)
  if (!id.ok) return id.res
  const o = await deleteOccasion(auth.db, id.data, userUuid(auth.user))
  await audit(auth.db, auth.user, 'delete', 'calendar_occasion', o.id, { name: o.name })
  return json({ ok: true })
})
