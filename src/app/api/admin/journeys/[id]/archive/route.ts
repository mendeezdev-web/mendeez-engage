import { PERMISSIONS, audit } from '../../../../_lib/auth'
import { safe } from '../../../../_lib/http'
import { setLifecycle } from '@/server/admin/journeys'
import { respond, withJourney } from '../../_respond'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = safe('admin/journeys/[id]/archive', async (req, ctx: { params: Promise<{ id: string }> }) => {
  const w = await withJourney(req, ctx, PERMISSIONS.sendCampaigns)
  if (!w.ok) return w.res
  const r = await setLifecycle(w.auth.db, w.id, 'archive')
  if (r.ok) await audit(w.auth.db, w.auth.user, 'archive', 'journey', w.id, r.data)
  return respond(r)
})
