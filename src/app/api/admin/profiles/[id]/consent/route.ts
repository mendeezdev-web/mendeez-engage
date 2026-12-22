import { PERMISSIONS, audit, authorizeAdmin } from '../../../../_lib/auth'
import { json, parseJson, safe, validate, idParam } from '../../../../_lib/http'
import { consentSchema, setConsent } from '@/server/admin/audience'
import { handle } from '../../_util'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Record an opt-in / opt-out for one channel. Logged in consent_log (with source "dashboard") and in the activity log.
export const PUT = safe('admin/profiles/[id]/consent', async (req, { params }: { params: Promise<{ id: string }> }) => handle(async () => {
  const auth = await authorizeAdmin(req, PERMISSIONS.manageSegments)
  if (!auth.ok) return auth.res
  const id = validate((await params).id, idParam)
  if (!id.ok) return id.res
  const body = await parseJson(req, consentSchema)
  if (!body.ok) return body.res
  await setConsent(auth.db, id.data, body.data)
  await audit(auth.db, auth.user, 'update', 'customer_consent', id.data, body.data)
  return json({ ok: true })
}))
