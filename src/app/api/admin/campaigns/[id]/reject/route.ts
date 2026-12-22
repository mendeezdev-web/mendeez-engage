import { PERMISSIONS, audit } from '../../../../_lib/auth'
import { json, parseJson } from '../../../../_lib/http'
import { rejectBodySchema } from '@/server/admin/campaigns'
import { rejectCampaign } from '@/server/admin/campaigns-store'
import { campaignIdRoute } from '../../_http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const POST = campaignIdRoute('/[id]/reject', PERMISSIONS.sendCampaigns, async ({ req, auth, actor, id }) => {
  const b = await parseJson(req, rejectBodySchema)
  if (!b.ok) return b.res
  await rejectCampaign(auth.db, actor, id, b.data.reason)
  await audit(auth.db, auth.user, 'reject', 'campaign', id, { reason: b.data.reason })
  return json({ ok: true })
})
