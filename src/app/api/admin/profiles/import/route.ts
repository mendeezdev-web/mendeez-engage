import { PERMISSIONS, audit, authorizeAdmin, userUuid } from '../../../_lib/auth'
import { json, parseJson, safe } from '../../../_lib/http'
import { importChunk, importChunkSchema } from '@/server/admin/audience'
import { handle } from '../_util'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Imports one chunk (max 50 rows) of an uploaded file. The first call opens the upload record (and returns its id), the call with last=true closes it.
export const POST = safe('admin/profiles/import', async (req) => handle(async () => {
  const auth = await authorizeAdmin(req, PERMISSIONS.manageSegments)
  if (!auth.ok) return auth.res
  const body = await parseJson(req, importChunkSchema)
  if (!body.ok) return body.res
  const r = await importChunk(auth.db, body.data, { id: userUuid(auth.user), email: auth.user.email })
  if (r.done) await audit(auth.db, auth.user, 'import', 'upload', r.uploadId, { file: body.data.fileName, source: body.data.source })
  return json(r)
}))
