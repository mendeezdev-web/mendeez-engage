import { PERMISSIONS, authorizeAdmin } from '../../../_lib/auth'
import { json, safe } from '../../../_lib/http'
import { profileStats } from '@/server/admin/audience'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = safe('admin/profiles:stats', async (req) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.view)
  if (!auth.ok) return auth.res
  return json(await profileStats(auth.db))
})
