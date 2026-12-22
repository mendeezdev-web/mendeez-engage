import { PERMISSIONS } from '../../../_lib/auth'
import { json } from '../../../_lib/http'
import { getStore } from '@/server/admin/settings'
import { adminRoute } from '../_http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Shopify / OMS / GTECH connection status (from environment variables, booleans only) and the last sync times.
export const GET = adminRoute('admin/settings/store:get', PERMISSIONS.view, async ({ auth }) => json(await getStore(auth.db, process.env)))
