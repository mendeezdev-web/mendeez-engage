import { PERMISSIONS, audit, authorizeAdmin } from '../../../../_lib/auth'
import { json, safe, validate, idParam } from '../../../../_lib/http'
import { deleteUpload } from '@/server/admin/audience'
import { handle } from '../../_util'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Remove an import record from the history. Admin only and logged; the customers it created are not touched.
export const DELETE = safe('admin/profiles/uploads/[id]:delete', async (req, { params }: { params: Promise<{ id: string }> }) => handle(async () => {
  const auth = await authorizeAdmin(req, PERMISSIONS.settings)
  if (!auth.ok) return auth.res
  const id = validate((await params).id, idParam)
  if (!id.ok) return id.res
  const r = await deleteUpload(auth.db, id.data)
  await audit(auth.db, auth.user, 'delete', 'upload', id.data, { file: r.file })
  return json({ ok: true })
}))
