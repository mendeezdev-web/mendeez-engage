import { z } from 'zod'
import { PERMISSIONS, audit, authorizeAdmin, userUuid, type AdminAuth } from '../../_lib/auth'
import { fail, safe, validate } from '../../_lib/http'
import { InboxError } from '@/server/admin/inbox'

// Shared plumbing of the /api/admin/inbox routes: PERMISSIONS.inbox gate (admin, manager, support), params, InboxError -> JSON error.
export interface InboxCtx { req: Request; auth: AdminAuth; params: Record<string, string>; me: string | null }

/** Customer thread key: a customer uuid, or `conversation:<uuid>` for a conversation that has no customer profile yet. */
export const threadKey = z.union([z.guid(), z.string().regex(/^conversation:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)])

export function inboxRoute(name: string, handler: (ctx: InboxCtx) => Promise<Response>) {
  return safe(name, async (req: Request, ctx?: { params: Promise<Record<string, string>> }) => {
    const auth = await authorizeAdmin(req, PERMISSIONS.inbox)
    if (!auth.ok) return auth.res
    const params = ctx ? await ctx.params : {}
    try {
      return await handler({ req, auth, params, me: userUuid(auth.user) })
    } catch (e) {
      if (e instanceof InboxError) return fail(e.status, e.message, { code: e.status === 404 ? 'not_found' : e.status === 409 ? 'bad_request' : 'unprocessable', details: { reason: e.code, ...e.details } })
      throw e
    }
  })
}

export function paramOf(ctx: InboxCtx, name: string, schema: z.ZodType<string>): { ok: true; value: string } | { ok: false; res: Response } {
  const r = validate(ctx.params[name], schema)
  return r.ok ? { ok: true, value: r.data } : { ok: false, res: r.res }
}

export { audit }
