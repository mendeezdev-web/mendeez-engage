import { PERMISSIONS, audit, authorizeAdmin, userUuid } from '../../../_lib/auth'
import { rotateTrackingKey } from '../../../_lib/handlers/settings-api'
import { json, safe } from '../../../_lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Generate a new public site key for the tracking script (the previous key stops working). Admin only.
export const POST = safe('admin/tracking/key', async (req) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.settings)
  if (!auth.ok) return auth.res
  const publicKey = await rotateTrackingKey(auth.db, userUuid(auth.user))
  await audit(auth.db, auth.user, 'rotate', 'tracking_key', null)
  return json({ public_key: publicKey })
})
