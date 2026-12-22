import { PERMISSIONS, audit } from '../../../../_lib/auth'
import { json } from '../../../../_lib/http'
import { publishCampaign } from '@/server/admin/campaigns-store'
import { campaignIdRoute } from '../../_http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// draft -> scheduled / active, or pending_approval (executives always; others above the audience limit). The cron job does the sending.
export const POST = campaignIdRoute('/[id]/publish', PERMISSIONS.draftCampaigns, async ({ auth, actor, id }) => {
  const r = await publishCampaign(auth.db, actor, id)
  await audit(auth.db, auth.user, 'publish', 'campaign', id, { status: r.status, audience: r.audience })
  return json(r)
})
