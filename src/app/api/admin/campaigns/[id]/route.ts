import { PERMISSIONS, audit } from '../../../_lib/auth'
import { json, parseJson } from '../../../_lib/http'
import { saveBodySchema } from '@/server/admin/campaigns'
import { deleteCampaign, getCampaign, updateCampaign } from '@/server/admin/campaigns-store'
import { campaignIdRoute } from '../_http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = campaignIdRoute('/[id]', PERMISSIONS.view, async ({ auth, id }) => json(await getCampaign(auth.db, id)))

// Save the wizard state of an unreleased campaign. A scheduled / pending campaign goes back to draft.
export const PATCH = campaignIdRoute('/[id]', PERMISSIONS.draftCampaigns, async ({ req, auth, id }) => {
  const b = await parseJson(req, saveBodySchema)
  if (!b.ok) return b.res
  await updateCampaign(auth.db, id, b.data)
  await audit(auth.db, auth.user, 'update', 'campaign', id, { name: b.data.draft.name })
  return json(await getCampaign(auth.db, id))
})

// Drafts only.
export const DELETE = campaignIdRoute('/[id]', PERMISSIONS.draftCampaigns, async ({ auth, id }) => {
  const { name } = await deleteCampaign(auth.db, id)
  await audit(auth.db, auth.user, 'delete', 'campaign', id, { name })
  return json({ ok: true })
})
