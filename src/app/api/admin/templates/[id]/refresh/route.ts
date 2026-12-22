import { PERMISSIONS, audit, authorizeAdmin } from '../../../../_lib/auth'
import { fail, idParam, json, safe, validate } from '../../../../_lib/http'
import { getEnv } from '@/server/env'
import { refreshTemplateStatus } from '@/server/admin/templates'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Asks Meta for the current review status of a submitted WhatsApp template. 409 while WA_BUSINESS_ACCOUNT_ID is not set.
export const POST = safe('admin/templates/[id]/refresh', async (req, { params }: { params: Promise<{ id: string }> }) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.view)
  if (!auth.ok) return auth.res
  const id = validate((await params).id, idParam)
  if (!id.ok) return id.res
  const r = await refreshTemplateStatus(auth.db, getEnv(), id.data)
  if (!r.ok) return fail(r.status, r.error)
  await audit(auth.db, auth.user, 'refresh_status', 'template', id.data, { status: r.data.status })
  return json(r.data)
})
