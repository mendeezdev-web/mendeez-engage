import { PERMISSIONS, audit, authorizeAdmin, userUuid } from '../../_lib/auth'
import { createApiKey, createKeySchema, listApiKeys } from '../../_lib/handlers/settings-api'
import { json, parseJson, safe } from '../../_lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Settings -> API -> API keys. Admin only. The key hash is never returned.
export const GET = safe('admin/api-keys:list', async (req) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.settings)
  if (!auth.ok) return auth.res
  return json({ keys: await listApiKeys(auth.db) })
})

// The full key is in this response only: it cannot be shown again.
export const POST = safe('admin/api-keys:create', async (req) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.settings)
  if (!auth.ok) return auth.res
  const parsed = await parseJson(req, createKeySchema)
  if (!parsed.ok) return parsed.res
  const { row, key } = await createApiKey(auth.db, parsed.data, userUuid(auth.user))
  await audit(auth.db, auth.user, 'create', 'api_key', row.id, { name: row.name, scopes: row.scopes })
  return json({ ...row, key, note: 'Store this key now: it is not shown again.' }, 201)
})
