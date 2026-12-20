import { requireApiKey } from '../../_lib/auth'
import { consentSchema, setConsent } from '../../_lib/handlers/api'
import { json, parseJson, safe } from '../../_lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Record an opt-in / opt-out for one channel (explicit, with its source). Scope profiles:write.
export const POST = safe('v1/consent', async (req) => {
  const auth = await requireApiKey(req, 'profiles:write')
  if (!auth.ok) return auth.res
  const parsed = await parseJson(req, consentSchema)
  if (!parsed.ok) return parsed.res
  const { status, body } = await setConsent(auth.db, parsed.data)
  return json(body, status)
})
