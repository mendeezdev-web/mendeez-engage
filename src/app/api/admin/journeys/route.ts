import { z } from 'zod'
import { PERMISSIONS, audit, authorizeAdmin } from '../../_lib/auth'
import { json, parseJson, parseQuery, safe } from '../../_lib/http'
import { createJourney, graphSchema, listJourneys, settingsSchema } from '@/server/admin/journeys'
import { actorOf, respond } from './_respond'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const listQuery = z.object({ status: z.enum(['draft', 'active', 'paused', 'archived']).optional(), q: z.string().max(100).optional() })
const createBody = z.object({
  name: z.string().trim().min(1, 'name is required').max(120),
  entryType: z.enum(['event', 'one-time', 'periodic']).optional(),
  settings: settingsSchema.optional(),
  graph: graphSchema.optional(),
  templateKey: z.string().max(40).optional(),
  aiPrompt: z.string().max(2000).optional(),
  wizardStep: z.number().int().min(0).max(6).optional(),
})

export const GET = safe('admin/journeys:list', async (req) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.view)
  if (!auth.ok) return auth.res
  const q = parseQuery(req, listQuery)
  if (!q.ok) return q.res
  return json({ journeys: await listJourneys(auth.db, q.data) })
})

// Creates a DRAFT only (from a template / assistant draft graph the browser sends, or blank). A draft never enrolls anyone.
export const POST = safe('admin/journeys:create', async (req) => {
  const auth = await authorizeAdmin(req, PERMISSIONS.draftCampaigns)
  if (!auth.ok) return auth.res
  const body = await parseJson(req, createBody)
  if (!body.ok) return body.res
  const r = await createJourney(auth.db, body.data, actorOf(auth))
  if (r.ok) await audit(auth.db, auth.user, 'create', 'journey', r.data.id, { name: r.data.name, template: body.data.templateKey ?? null, ai: !!body.data.aiPrompt })
  return respond(r, 201)
})
