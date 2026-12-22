import { z } from 'zod'
import { PERMISSIONS, audit } from '../../../../_lib/auth'
import { parseJson, safe } from '../../../../_lib/http'
import { graphSchema, saveGraph } from '@/server/admin/journeys'
import { respond, withJourney } from '../../_respond'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Saves the builder graph as the DRAFT version. A live journey keeps running its published version until publish.
export const PUT = safe('admin/journeys/[id]/graph:save', async (req, ctx: { params: Promise<{ id: string }> }) => {
  const w = await withJourney(req, ctx, PERMISSIONS.draftCampaigns)
  if (!w.ok) return w.res
  const body = await parseJson(req, z.object({ graph: graphSchema }))
  if (!body.ok) return body.res
  const r = await saveGraph(w.auth.db, w.id, body.data.graph)
  if (r.ok) await audit(w.auth.db, w.auth.user, 'save_graph', 'journey', w.id, { blocks: body.data.graph.nodes.length, unpublished_changes: r.data.unpublishedChanges })
  return respond(r)
})
