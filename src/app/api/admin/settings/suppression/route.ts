import { PERMISSIONS, audit, userUuid } from '../../../_lib/auth'
import { json, parseJson } from '../../../_lib/http'
import { addSuppressed, listSuppressed, suppressionSchema } from '@/server/admin/settings'
import { adminRoute } from '../_http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const GET = adminRoute('admin/settings/suppression:list', PERMISSIONS.view, async ({ req, auth }) => {
  const q = new URL(req.url).searchParams.get('q')?.trim().slice(0, 100) ?? ''
  return json(await listSuppressed(auth.db, q))
})

// Takes effect immediately: the send gate checks this list for every message.
export const POST = adminRoute('admin/settings/suppression:add', PERMISSIONS.settings, async ({ req, auth }) => {
  const body = await parseJson(req, suppressionSchema)
  if (!body.ok) return body.res
  const row = await addSuppressed(auth.db, body.data.value, userUuid(auth.user))
  await audit(auth.db, auth.user, 'create', 'suppression', row.id, { type: row.type })
  return json(row, 201)
})
