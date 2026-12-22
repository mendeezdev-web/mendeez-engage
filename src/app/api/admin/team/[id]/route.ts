import { PERMISSIONS, audit } from '../../../_lib/auth'
import { idParam, json, parseJson, validate } from '../../../_lib/http'
import { memberPatchSchema, updateMember } from '@/server/admin/settings'
import { adminRoute } from '../../settings/_http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Change role, name or active flag (deactivate = active:false; rows are never deleted). The last active admin cannot be demoted or deactivated.
export const PATCH = adminRoute<{ id: string }>('admin/team:update', PERMISSIONS.settings, async ({ req, auth, params }) => {
  const id = validate(params.id, idParam)
  if (!id.ok) return id.res
  const body = await parseJson(req, memberPatchSchema)
  if (!body.ok) return body.res
  const { before, member } = await updateMember(auth.db, id.data, body.data)
  await audit(auth.db, auth.user, 'update', 'team_member', member.id, { email: before.email, ...(body.data.role ? { role: { from: before.role, to: body.data.role } } : {}), ...(body.data.active !== undefined ? { active: body.data.active } : {}) })
  return json({ member })
})
