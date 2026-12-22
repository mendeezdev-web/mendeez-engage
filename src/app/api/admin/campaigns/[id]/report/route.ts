import { PERMISSIONS } from '../../../../_lib/auth'
import { json } from '../../../../_lib/http'
import { campaignReport } from '@/server/admin/campaigns-store'
import { campaignIdRoute } from '../../_http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// sent / delivered / opened / clicked / replied / conversions / revenue, per A/B version and per day. Zeros when nothing has been sent.
export const GET = campaignIdRoute('/[id]/report', PERMISSIONS.view, async ({ auth, id }) => json(await campaignReport(auth.db, id)))
