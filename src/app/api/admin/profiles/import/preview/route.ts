import { PERMISSIONS, authorizeAdmin } from '../../../../_lib/auth'
import { json, parseJson, safe } from '../../../../_lib/http'
import { previewImport, previewImportSchema } from '@/server/admin/audience'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// "Show a summary before importing": classifies every row, writes nothing.
export const POST = safe('admin/profiles/import:preview', async (req) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.manageSegments)
  if (!auth.ok) return auth.res
  const body = await parseJson(req, previewImportSchema)
  if (!body.ok) return body.res
  return json(await previewImport(auth.db, body.data))
})
