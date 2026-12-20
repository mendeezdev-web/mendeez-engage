import { requireApiKey } from '../../_lib/auth'
import { addSuppression, suppressionSchema } from '../../_lib/handlers/api'
import { json, parseJson, safe } from '../../_lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Add a phone number / email to the global suppression list (never messaged again). Scope profiles:write.
export const POST = safe('v1/suppression', async (req) => {
  const auth = await requireApiKey(req, 'profiles:write')
  if (!auth.ok) return auth.res
  const parsed = await parseJson(req, suppressionSchema)
  if (!parsed.ok) return parsed.res
  const { status, body } = await addSuppression(auth.db, parsed.data)
  return json(body, status)
})
