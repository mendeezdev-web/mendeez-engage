import { z } from 'zod'
import { PERMISSIONS } from '../../../../_lib/auth'
import { parseQuery, safe } from '../../../../_lib/http'
import { journeyReport } from '@/server/admin/journeys'
import { respond, withJourney } from '../../_respond'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const query = z.object({ from: z.iso.datetime({ offset: true }).optional(), to: z.iso.datetime({ offset: true }).optional() })

export const GET = safe('admin/journeys/[id]/report', async (req, ctx: { params: Promise<{ id: string }> }) => {
  const w = await withJourney(req, ctx, PERMISSIONS.view)
  if (!w.ok) return w.res
  const q = parseQuery(req, query)
  if (!q.ok) return q.res
  return respond(await journeyReport(w.auth.db, w.id, q.data))
})
