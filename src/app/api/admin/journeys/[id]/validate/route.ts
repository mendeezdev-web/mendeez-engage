import { PERMISSIONS } from '../../../../_lib/auth'
import { safe } from '../../../../_lib/http'
import { validateDraft } from '@/server/admin/journeys'
import { respond, withJourney } from '../../_respond'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// "Check before publishing" against the saved draft, with real template / segment lookups. Changes nothing.
export const POST = safe('admin/journeys/[id]/validate', async (req, ctx: { params: Promise<{ id: string }> }) => {
  const w = await withJourney(req, ctx, PERMISSIONS.view)
  if (!w.ok) return w.res
  return respond(await validateDraft(w.auth.db, w.id))
})
