import { PERMISSIONS, audit, authorizeAdmin, userUuid } from '../../../../_lib/auth'
import { fail, idParam, json, safe, validate } from '../../../../_lib/http'
import { duplicateTemplate } from '@/server/admin/templates'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = safe('admin/templates/[id]/duplicate', async (req, { params }: { params: Promise<{ id: string }> }) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.draftCampaigns)
  if (!auth.ok) return auth.res
  const id = validate((await params).id, idParam)
  if (!id.ok) return id.res
  const copy = await duplicateTemplate(auth.db, id.data, userUuid(auth.user))
  if (!copy) return fail(404, 'template not found')
  await audit(auth.db, auth.user, 'duplicate', 'template', copy.id, { from: id.data, name: copy.name })
  return json(copy, 201)
})
