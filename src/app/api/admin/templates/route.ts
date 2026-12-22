import { PERMISSIONS, audit, authorizeAdmin, userUuid } from '../../_lib/auth'
import { json, parseJson, parseQuery, safe } from '../../_lib/http'
import { createTemplate, createTemplateSchema, listQuerySchema, listTemplates } from '@/server/admin/templates'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Template library: filter by channel / status / folder / search, paged. Designs and HTML are not in the list (GET /templates/[id]).
export const GET = safe('admin/templates:list', async (req) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.view)
  if (!auth.ok) return auth.res
  const q = parseQuery(req, listQuerySchema)
  if (!q.ok) return q.res
  return json(await listTemplates(auth.db, q.data))
})

export const POST = safe('admin/templates:create', async (req) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.draftCampaigns)
  if (!auth.ok) return auth.res
  const parsed = await parseJson(req, createTemplateSchema)
  if (!parsed.ok) return parsed.res
  const row = await createTemplate(auth.db, parsed.data, userUuid(auth.user))
  await audit(auth.db, auth.user, 'create', 'template', row.id, { channel: row.channel, name: row.name })
  return json(row, 201)
})
