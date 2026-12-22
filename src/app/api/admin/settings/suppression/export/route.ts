import { PERMISSIONS, audit } from '../../../../_lib/auth'
import { suppressionCsv } from '@/server/admin/settings'
import { adminRoute } from '../../_http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// CSV download of the suppression list. Admin only (data export); the export is logged.
export const GET = adminRoute('admin/settings/suppression:export', PERMISSIONS.dataExport, async ({ auth }) => {
  const csv = await suppressionCsv(auth.db)
  await audit(auth.db, auth.user, 'export', 'suppression_list', null)
  return new Response(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="suppression-list.csv"', 'Cache-Control': 'no-store' } })
})
