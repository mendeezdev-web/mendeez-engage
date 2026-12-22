import { PERMISSIONS, audit } from '../../../../_lib/auth'
import { json } from '../../../../_lib/http'
import { approveCampaign } from '@/server/admin/campaigns-store'
import { campaignIdRoute } from '../../_http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = campaignIdRoute('/[id]/approve', PERMISSIONS.sendCampaigns, async ({ auth, actor, id }) => {
  const r = await approveCampaign(auth.db, actor, id)
  await audit(auth.db, auth.user, 'approve', 'campaign', id, { status: r.status })
  return json(r)
})
