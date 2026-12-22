import { PERMISSIONS, authorizeAdmin, type AdminAuth, type AuthResult } from '../../_lib/auth'
import { fail, idParam, json, validate } from '../../_lib/http'
import type { R } from '@/server/admin/journeys'

export const actorOf = (a: AdminAuth) => ({ id: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(a.user.id) ? a.user.id : null, email: a.user.email })

/** Service result -> HTTP response (error shape of src/app/api/_lib/http.ts). */
export function respond<T>(r: R<T>, okStatus = 200): Response {
  if (r.ok) return json(r.data, okStatus)
  return fail(r.status, r.error, { code: r.status === 422 ? 'validation_failed' : r.status === 404 ? 'not_found' : r.status === 409 ? 'bad_request' : undefined, ...(r.details !== undefined ? { details: r.details } : {}) })
}

type Params = { params: Promise<{ id: string }> }

/** Authorize + read the :id segment in one step. */
export async function withJourney(req: Request, ctx: Params, roles: Parameters<typeof authorizeAdmin>[1]): Promise<{ ok: true; auth: AdminAuth; id: string } | { ok: false; res: Response }> {
  const auth: AuthResult<AdminAuth> = await authorizeAdmin(req, roles)
  if (!auth.ok) return auth
  const id = validate((await ctx.params).id, idParam)
  if (!id.ok) return id
  return { ok: true, auth, id: id.data }
}

/** Changes that take effect for customers right away (settings of a live journey) need the same role as publishing. */
export async function mayChangeLive(auth: AdminAuth, id: string): Promise<boolean> {
  const [row] = await auth.db.select<{ status: string }>('journeys', { where: { id }, columns: 'status', limit: 1 })
  if (!row || row.status === 'draft') return true
  return (PERMISSIONS.sendCampaigns as readonly string[]).includes(auth.user.role)
}
