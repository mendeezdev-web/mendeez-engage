import { PERMISSIONS, audit, authorizeAdmin, userUuid } from '../../../../_lib/auth'
import { json, parseJson, safe, validate, idParam } from '../../../../_lib/http'
import { mergeProfiles, mergeSchema } from '@/server/admin/audience'
import { handle } from '../../_util'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Merge a duplicate INTO this profile (orders, events, messages, consent move over; the merge is recorded).
export const POST = safe('admin/profiles/[id]/merge', async (req, { params }: { params: Promise<{ id: string }> }) => handle(async () => {
  const auth = await authorizeAdmin(req, PERMISSIONS.manageSegments)
  if (!auth.ok) return auth.res
  const id = validate((await params).id, idParam)
  if (!id.ok) return id.res
  const body = await parseJson(req, mergeSchema)
  if (!body.ok) return body.res
  await mergeProfiles(auth.db, id.data, body.data, userUuid(auth.user))
  await audit(auth.db, auth.user, 'merge', 'customer', id.data, { secondary: body.data.secondaryId, reason: body.data.reason ?? null })
  return json({ id: id.data })
}))
