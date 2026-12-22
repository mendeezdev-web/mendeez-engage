import { PERMISSIONS, audit } from '../../../../_lib/auth'
import { safe } from '../../../../_lib/http'
import { duplicateJourney } from '@/server/admin/journeys'
import { actorOf, respond, withJourney } from '../../_respond'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = safe('admin/journeys/[id]/duplicate', async (req, ctx: { params: Promise<{ id: string }> }) => {
  const w = await withJourney(req, ctx, PERMISSIONS.draftCampaigns)
  if (!w.ok) return w.res
  const r = await duplicateJourney(w.auth.db, w.id, actorOf(w.auth))
  if (r.ok) await audit(w.auth.db, w.auth.user, 'duplicate', 'journey', w.id, { copy_id: r.data.id })
  return respond(r)
})
