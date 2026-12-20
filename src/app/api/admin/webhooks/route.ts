import { PERMISSIONS, audit, authorizeAdmin } from '../../_lib/auth'
import { createWebhook, createWebhookSchema, listWebhooks } from '../../_lib/handlers/settings-api'
import { json, parseJson, safe } from '../../_lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Settings -> API -> Outgoing webhooks. Admin only. The signing secret is never listed.
export const GET = safe('admin/webhooks:list', async (req) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.settings)
  if (!auth.ok) return auth.res
  return json({ webhooks: await listWebhooks(auth.db) })
})

// The signing secret (HMAC-SHA256 of the body, header X-Mendeez-Signature) is in this response only.
export const POST = safe('admin/webhooks:create', async (req) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.settings)
  if (!auth.ok) return auth.res
  const parsed = await parseJson(req, createWebhookSchema)
  if (!parsed.ok) return parsed.res
  const { row, secret } = await createWebhook(auth.db, parsed.data)
  await audit(auth.db, auth.user, 'create', 'outgoing_webhook', row.id, { url: row.url, events: row.events })
  return json({ ...row, secret, note: 'Store this signing secret now: it is not shown again.' }, 201)
})
