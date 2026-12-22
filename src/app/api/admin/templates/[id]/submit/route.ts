import { PERMISSIONS, audit, authorizeAdmin } from '../../../../_lib/auth'
import { fail, idParam, json, safe, validate } from '../../../../_lib/http'
import { getEnv } from '@/server/env'
import { submitTemplate } from '@/server/admin/templates'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Sends a WhatsApp draft to Meta for review. 409 (and the template stays a draft) while WA_BUSINESS_ACCOUNT_ID is not set.
// The status only ever becomes approved / rejected through Meta's answer (refresh or the hourly poll).
export const POST = safe('admin/templates/[id]/submit', async (req, { params }: { params: Promise<{ id: string }> }) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.draftCampaigns)
  if (!auth.ok) return auth.res
  const id = validate((await params).id, idParam)
  if (!id.ok) return id.res
  const r = await submitTemplate(auth.db, getEnv(), id.data)
  if (!r.ok) return fail(r.status, r.error, r.details ? { details: r.details } : {})
  await audit(auth.db, auth.user, 'submit', 'template', id.data, { name: r.data.name, status: r.data.status })
  return json(r.data)
})
