import { PERMISSIONS, audit, userUuid } from '../../../_lib/auth'
import { json, parseJson } from '../../../_lib/http'
import { createOccasion, listOccasions, occasionSchema } from '@/server/admin/settings'
import { adminRoute } from '../_http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = adminRoute('admin/settings/calendar:list', PERMISSIONS.view, async ({ auth }) => json({ occasions: await listOccasions(auth.db) }))

export const POST = adminRoute('admin/settings/calendar:create', PERMISSIONS.settings, async ({ req, auth }) => {
  const body = await parseJson(req, occasionSchema)
  if (!body.ok) return body.res
  const row = await createOccasion(auth.db, body.data, userUuid(auth.user))
  await audit(auth.db, auth.user, 'create', 'calendar_occasion', row.id, { name: row.name, date: row.date })
  return json(row, 201)
})
