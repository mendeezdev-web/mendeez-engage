import { PERMISSIONS, authorizeAdmin } from '../../../_lib/auth'
import { json, parseJson, safe } from '../../../_lib/http'
import { previewRules, previewSchema } from '@/server/admin/audience'
import { handle } from '../../profiles/_util'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Live count and reach for rules that are not saved yet. Reads only.
export const POST = safe('admin/segments:preview', async (req) => handle(async () => {
  const auth = await authorizeAdmin(req, PERMISSIONS.view)
  if (!auth.ok) return auth.res
  const body = await parseJson(req, previewSchema)
  if (!body.ok) return body.res
  return json(await previewRules(auth.db, body.data))
}))
