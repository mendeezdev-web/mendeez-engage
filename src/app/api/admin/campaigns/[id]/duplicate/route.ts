import { PERMISSIONS, audit } from '../../../../_lib/auth'
import { json } from '../../../../_lib/http'
import { duplicateCampaign } from '@/server/admin/campaigns-store'
import { campaignIdRoute } from '../../_http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = campaignIdRoute('/[id]/duplicate', PERMISSIONS.draftCampaigns, async ({ auth, actor, id }) => {
  const copy = await duplicateCampaign(auth.db, actor, id)
  await audit(auth.db, auth.user, 'create', 'campaign', copy.id, { duplicated_from: id, name: copy.name })
  return json(copy, 201)
})
