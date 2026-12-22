import { PERMISSIONS, authorizeAdmin } from '../../../_lib/auth'
import { json, safe } from '../../../_lib/http'
import { listUploads } from '@/server/admin/audience'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = safe('admin/profiles/uploads:list', async (req) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.view)
  if (!auth.ok) return auth.res
  return json({ uploads: await listUploads(auth.db) })
})
