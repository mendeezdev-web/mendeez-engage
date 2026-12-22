import { PERMISSIONS, audit } from '../../../_lib/auth'
import { json, parseJson } from '../../../_lib/http'
import { createField, fieldSchema, listFields } from '@/server/admin/settings'
import { adminRoute } from '../_http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = adminRoute('admin/settings/custom-fields:list', PERMISSIONS.view, async ({ auth }) => json({ fields: await listFields(auth.db) }))

export const POST = adminRoute('admin/settings/custom-fields:create', PERMISSIONS.settings, async ({ req, auth }) => {
  const body = await parseJson(req, fieldSchema)
  if (!body.ok) return body.res
  const row = await createField(auth.db, body.data)
  await audit(auth.db, auth.user, 'create', 'custom_field', row.key, { label: row.label, data_type: row.data_type })
  return json(row, 201)
})
