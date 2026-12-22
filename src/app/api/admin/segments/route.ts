import { PERMISSIONS, audit, authorizeAdmin, userUuid } from '../../_lib/auth'
import { json, parseJson, safe } from '../../_lib/http'
import { createSegment, listSegments, segmentSchema } from '@/server/admin/audience'
import { getEnv } from '@/server/env'
import { handle } from '../profiles/_util'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = safe('admin/segments:list', async (req) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.view)
  if (!auth.ok) return auth.res
  return json({ segments: await listSegments(auth.db) })
})

// Rules are stored as JSON; size and reach are counted on the server when the segment is saved.
export const POST = safe('admin/segments:create', async (req) => handle(async () => {
  const auth = await authorizeAdmin(req, PERMISSIONS.manageSegments)
  if (!auth.ok) return auth.res
  const body = await parseJson(req, segmentSchema)
  if (!body.ok) return body.res
  const seg = await createSegment(getEnv(), auth.db, body.data, userUuid(auth.user))
  await audit(auth.db, auth.user, 'create', 'segment', seg.id, { name: seg.name, rules: body.data.rules.length, ai_generated: !!body.data.aiPrompt })
  return json(seg, 201)
}))
