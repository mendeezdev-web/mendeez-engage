import { PERMISSIONS, audit } from '../../../../_lib/auth'
import { json } from '../../../../_lib/http'
import { deleteField } from '@/server/admin/settings'
import { adminRoute } from '../../_http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const DELETE = adminRoute<{ key: string }>('admin/settings/custom-fields:delete', PERMISSIONS.settings, async ({ auth, params }) => {
  const row = await deleteField(auth.db, params.key)
  await audit(auth.db, auth.user, 'delete', 'custom_field', row.key, { label: row.label })
  return json({ ok: true })
})
