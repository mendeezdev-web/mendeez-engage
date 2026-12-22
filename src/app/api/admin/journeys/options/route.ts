import { PERMISSIONS, authorizeAdmin } from '../../../_lib/auth'
import { json, safe } from '../../../_lib/http'
import { journeyOptions } from '@/server/admin/journeys'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Pickers for the builder: segments, templates (with WhatsApp approval status) and event names, straight from their tables.
export const GET = safe('admin/journeys/options', async (req) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.view)
  if (!auth.ok) return auth.res
  return json(await journeyOptions(auth.db))
})
