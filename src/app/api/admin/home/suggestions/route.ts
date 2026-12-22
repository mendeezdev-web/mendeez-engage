import { PERMISSIONS, authorizeAdmin } from '@/app/api/_lib/auth'
import { json, safe } from '@/app/api/_lib/http'
import { assistantSuggestions } from '@/server/admin/reports'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Read-only. Every dashboard role may read reports.
export const GET = safe('admin/home/suggestions', async (req) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.view)
  if (!auth.ok) return auth.res
  return json(await assistantSuggestions(auth.db, process.env))
})
