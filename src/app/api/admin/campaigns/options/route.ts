import { PERMISSIONS } from '../../../_lib/auth'
import { json } from '../../../_lib/http'
import { campaignOptions } from '@/server/admin/campaigns-store'
import { campaignRoute } from '../_http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Segments and templates the wizard can pick from (read straight from their tables), plus the approval limit.
export const GET = campaignRoute('/options', PERMISSIONS.view, async ({ auth }) => json(await campaignOptions(auth.db)))
