import { PERMISSIONS, audit } from '../../../../_lib/auth'
import { json } from '../../../../_lib/http'
import { deleteEvent } from '@/server/admin/settings'
import { adminRoute } from '../../_http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const DELETE = adminRoute<{ name: string }>('admin/settings/custom-events:delete', PERMISSIONS.settings, async ({ auth, params }) => {
  const row = await deleteEvent(auth.db, params.name)
  await audit(auth.db, auth.user, 'delete', 'event_definition', row.name)
  return json({ ok: true })
})
