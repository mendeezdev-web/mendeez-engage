import { PERMISSIONS, audit, authorizeAdmin } from '../../../_lib/auth'
import { revokeApiKey } from '../../../_lib/handlers/settings-api'
import { fail, idParam, json, safe, validate } from '../../../_lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Revoke an API key: authentication with it fails from the next request on. The row is kept for the audit trail.
export const DELETE = safe('admin/api-keys/[id]:revoke', async (req, { params }: { params: Promise<{ id: string }> }) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.settings)
  if (!auth.ok) return auth.res
  const id = validate((await params).id, idParam)
  if (!id.ok) return id.res
  const row = await revokeApiKey(auth.db, id.data)
  if (!row) return fail(404, 'API key not found or already revoked')
  await audit(auth.db, auth.user, 'revoke', 'api_key', row.id, { name: row.name })
  return json({ ok: true, id: row.id, revoked_at: row.revoked_at })
})
