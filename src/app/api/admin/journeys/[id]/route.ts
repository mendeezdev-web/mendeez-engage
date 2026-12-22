import { z } from 'zod'
import { PERMISSIONS, audit } from '../../../_lib/auth'
import { fail, json, parseJson, safe } from '../../../_lib/http'
import { deleteJourney, getJourney, settingsSchema, updateJourney } from '@/server/admin/journeys'
import { actorOf, mayChangeLive, respond, withJourney } from '../_respond'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }
const patchBody = z.object({ name: z.string().trim().min(1).max(120).optional(), settings: settingsSchema.optional(), wizardStep: z.number().int().min(0).max(6).optional() })
  .refine((b) => b.name !== undefined || b.settings !== undefined || b.wizardStep !== undefined, 'nothing to update')

export const GET = safe('admin/journeys/[id]:get', async (req, ctx: Ctx) => {
  const w = await withJourney(req, ctx, PERMISSIONS.view)
  if (!w.ok) return w.res
  return respond(await getJourney(w.auth.db, w.id))
})

// Name / wizard settings. Settings of a LIVE journey apply to new entries immediately, so they need the publish role.
export const PATCH = safe('admin/journeys/[id]:update', async (req, ctx: Ctx) => {
  const w = await withJourney(req, ctx, PERMISSIONS.draftCampaigns)
  if (!w.ok) return w.res
  const body = await parseJson(req, patchBody)
  if (!body.ok) return body.res
  if (body.data.settings && !(await mayChangeLive(w.auth, w.id))) return fail(403, `role ${w.auth.user.role} may not change the settings of a live journey`)
  const r = await updateJourney(w.auth.db, w.id, body.data, actorOf(w.auth))
  if (r.ok && (body.data.name !== undefined || body.data.settings)) await audit(w.auth.db, w.auth.user, 'update', 'journey', w.id, { fields: [body.data.name !== undefined && 'name', body.data.settings && 'settings'].filter(Boolean) })
  return respond(r)
})

// Drafts (never published) and archived journeys nobody went through. A live journey is archived first.
export const DELETE = safe('admin/journeys/[id]:delete', async (req, ctx: Ctx) => {
  const w = await withJourney(req, ctx, PERMISSIONS.draftCampaigns)
  if (!w.ok) return w.res
  if (!(await mayChangeLive(w.auth, w.id))) return fail(403, `role ${w.auth.user.role} may only delete drafts`)
  const r = await deleteJourney(w.auth.db, w.id)
  if (r.ok) await audit(w.auth.db, w.auth.user, 'delete', 'journey', w.id)
  return r.ok ? json({ ok: true, id: w.id }) : respond(r)
})
