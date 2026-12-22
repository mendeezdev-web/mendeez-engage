import { PERMISSIONS, audit, userUuid } from '../../../_lib/auth'
import { json, parseJson } from '../../../_lib/http'
import { channelPrefsSchema, getChannels, putChannels } from '@/server/admin/settings'
import { adminRoute } from '../_http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Connection status comes from which environment variables are set (booleans and masked ids only, never values);
// the editable preferences (from name, low-balance alert ...) are stored in `settings`.
export const GET = adminRoute('admin/settings/channels:get', PERMISSIONS.view, async ({ auth }) => json(await getChannels(auth.db, process.env)))

export const PUT = adminRoute('admin/settings/channels:put', PERMISSIONS.settings, async ({ req, auth }) => {
  const body = await parseJson(req, channelPrefsSchema)
  if (!body.ok) return body.res
  await putChannels(auth.db, body.data, userUuid(auth.user))
  await audit(auth.db, auth.user, 'update', 'settings', 'channels')
  return json(await getChannels(auth.db, process.env))
})
