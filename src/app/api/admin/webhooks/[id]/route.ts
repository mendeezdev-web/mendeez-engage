import { PERMISSIONS, audit, authorizeAdmin } from '../../../_lib/auth'
import { deleteWebhook, updateWebhook, updateWebhookSchema } from '../../../_lib/handlers/settings-api'
import { fail, idParam, json, parseJson, safe, validate } from '../../../_lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }

// Edit url / events / active flag.
export const PATCH = safe('admin/webhooks/[id]:update', async (req, { params }: Ctx) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.settings)
  if (!auth.ok) return auth.res
  const id = validate((await params).id, idParam)
  if (!id.ok) return id.res
  const parsed = await parseJson(req, updateWebhookSchema)
  if (!parsed.ok) return parsed.res
  const row = await updateWebhook(auth.db, id.data, parsed.data)
  if (!row) return fail(404, 'webhook not found')
  await audit(auth.db, auth.user, 'update', 'outgoing_webhook', row.id, { fields: Object.keys(parsed.data) })
  return json(row)
})

export const DELETE = safe('admin/webhooks/[id]:delete', async (req, { params }: Ctx) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.settings)
  if (!auth.ok) return auth.res
  const id = validate((await params).id, idParam)
  if (!id.ok) return id.res
  if (!(await deleteWebhook(auth.db, id.data))) return fail(404, 'webhook not found')
  await audit(auth.db, auth.user, 'delete', 'outgoing_webhook', id.data)
  return json({ ok: true })
})
