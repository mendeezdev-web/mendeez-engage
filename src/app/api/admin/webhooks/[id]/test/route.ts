import { PERMISSIONS, audit, authorizeAdmin } from '../../../../_lib/auth'
import { sendTestWebhook } from '../../../../_lib/handlers/settings-api'
import { fail, idParam, json, safe, validate } from '../../../../_lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 20

// "Send test": one signed `webhook.test` delivery, answered with the endpoint's HTTP status. Not queued, not retried.
export const POST = safe('admin/webhooks/[id]/test', async (req, { params }: { params: Promise<{ id: string }> }) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.settings)
  if (!auth.ok) return auth.res
  const id = validate((await params).id, idParam)
  if (!id.ok) return id.res
  const result = await sendTestWebhook(auth.db, id.data)
  if (!result) return fail(404, 'webhook not found')
  await audit(auth.db, auth.user, 'test', 'outgoing_webhook', id.data, { ok: result.ok, status: result.status })
  return json(result) // 200 even when the endpoint failed: `ok: false` + status / error describe that
})
