import { PERMISSIONS, audit, authorizeAdmin } from '../../../../_lib/auth'
import { json, safe, validate, idParam } from '../../../../_lib/http'
import { refreshSegmentNow } from '@/server/admin/audience'
import { getEnv } from '@/server/env'
import { handle } from '../../../profiles/_util'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Re-count the members now (the nightly job does this too).
export const POST = safe('admin/segments/[id]:refresh', async (req, { params }: { params: Promise<{ id: string }> }) => handle(async () => {
  const auth = await authorizeAdmin(req, PERMISSIONS.manageSegments)
  if (!auth.ok) return auth.res
  const id = validate((await params).id, idParam)
  if (!id.ok) return id.res
  const seg = await refreshSegmentNow(getEnv(), auth.db, id.data)
  await audit(auth.db, auth.user, 'refresh', 'segment', id.data, { size: seg.size })
  return json(seg)
}))
