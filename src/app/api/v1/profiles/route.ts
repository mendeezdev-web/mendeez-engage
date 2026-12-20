import { requireApiKey } from '../../_lib/auth'
import { profileSchema, upsertProfile } from '../../_lib/handlers/api'
import { json, parseJson, safe } from '../../_lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Create / update a customer profile (matched on phone, email or shopify_id) and optionally record per-channel consent. Scope profiles:write.
export const POST = safe('v1/profiles', async (req) => {
  const auth = await requireApiKey(req, 'profiles:write')
  if (!auth.ok) return auth.res
  const parsed = await parseJson(req, profileSchema)
  if (!parsed.ok) return parsed.res
  const { status, body } = await upsertProfile(auth.db, parsed.data)
  return json(body, status)
})
