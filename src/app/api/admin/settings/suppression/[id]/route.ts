import { PERMISSIONS, audit } from '../../../../_lib/auth'
import { idParam, json, validate } from '../../../../_lib/http'
import { removeSuppressed } from '@/server/admin/settings'
import { adminRoute } from '../../_http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const DELETE = adminRoute<{ id: string }>('admin/settings/suppression:remove', PERMISSIONS.settings, async ({ auth, params }) => {
  const id = validate(params.id, idParam)
  if (!id.ok) return id.res
  const row = await removeSuppressed(auth.db, id.data)
  await audit(auth.db, auth.user, 'delete', 'suppression', row.id, { type: row.type })
  return json({ ok: true })
})
