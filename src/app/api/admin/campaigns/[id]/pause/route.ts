import { PERMISSIONS, audit } from '../../../../_lib/auth'
import { json } from '../../../../_lib/http'
import { pauseCampaign } from '@/server/admin/campaigns-store'
import { campaignIdRoute } from '../../_http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = campaignIdRoute('/[id]/pause', PERMISSIONS.sendCampaigns, async ({ auth, id }) => {
  const r = await pauseCampaign(auth.db, id)
  await audit(auth.db, auth.user, 'pause', 'campaign', id)
  return json(r ?? { ok: true })
})
