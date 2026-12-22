import { PERMISSIONS, audit } from '../../../_lib/auth'
import { json, parseJson } from '../../../_lib/http'
import { createEvent, eventSchema, listEvents } from '@/server/admin/settings'
import { adminRoute } from '../_http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = adminRoute('admin/settings/custom-events:list', PERMISSIONS.view, async ({ auth }) => json(await listEvents(auth.db)))

export const POST = adminRoute('admin/settings/custom-events:create', PERMISSIONS.settings, async ({ req, auth }) => {
  const body = await parseJson(req, eventSchema)
  if (!body.ok) return body.res
  const row = await createEvent(auth.db, body.data)
  await audit(auth.db, auth.user, 'create', 'event_definition', row.name, { properties: row.properties })
  return json(row, 201)
})
