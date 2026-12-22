import { PERMISSIONS, audit } from '../../_lib/auth'
import { json, parseJson, parseQuery } from '../../_lib/http'
import { listQuerySchema, saveBodySchema } from '@/server/admin/campaigns'
import { createCampaign, listCampaigns } from '@/server/admin/campaigns-store'
import { campaignRoute } from './_http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Campaign list: ?status=all|active|scheduled|draft|paused|completed&channel=&q=&limit=&offset=. Includes tab counts.
export const GET = campaignRoute('', PERMISSIONS.view, async ({ req, auth }) => {
  const q = parseQuery(req, listQuerySchema)
  if (!q.ok) return q.res
  return json(await listCampaigns(auth.db, q.data))
})

// Create a draft from the wizard state ({ draft, saved, step }). Never sends anything.
export const POST = campaignRoute('', PERMISSIONS.draftCampaigns, async ({ req, auth, actor }) => {
  const b = await parseJson(req, saveBodySchema)
  if (!b.ok) return b.res
  const { id } = await createCampaign(auth.db, actor, b.data)
  await audit(auth.db, auth.user, 'create', 'campaign', id, { name: b.data.draft.name, channel: b.data.draft.channel, type: b.data.draft.type })
  return json({ id }, 201)
})
