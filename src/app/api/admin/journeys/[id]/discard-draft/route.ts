import { PERMISSIONS, audit } from '../../../../_lib/auth'
import { safe } from '../../../../_lib/http'
import { discardDraft } from '@/server/admin/journeys'
import { respond, withJourney } from '../../_respond'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = safe('admin/journeys/[id]/discard-draft', async (req, ctx: { params: Promise<{ id: string }> }) => {
  const w = await withJourney(req, ctx, PERMISSIONS.draftCampaigns)
  if (!w.ok) return w.res
  const r = await discardDraft(w.auth.db, w.id)
  if (r.ok) await audit(w.auth.db, w.auth.user, 'discard-draft', 'journey', w.id, {})
  return respond(r)
})
