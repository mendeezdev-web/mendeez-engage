import 'server-only'
// Shared wrapper for the Settings / Team admin routes: crash-safe, role check, and SettingsError -> JSON error.
import type { Role } from '@/lib/auth/roles'
import { SettingsError } from '@/server/admin/settings'
import { authorizeAdmin, type AdminAuth } from '../../_lib/auth'
import { fail, safe } from '../../_lib/http'

export interface RouteCtx<P> { req: Request; auth: AdminAuth; params: P }

export function adminRoute<P extends Record<string, string> = Record<string, never>>(name: string, roles: readonly Role[], fn: (c: RouteCtx<P>) => Promise<Response>) {
  return safe(name, async (req, ctx?: { params: Promise<P> }) => {
    const auth = await authorizeAdmin(req, roles)
    if (!auth.ok) return auth.res
    try {
      return await fn({ req, auth, params: ctx ? await ctx.params : ({} as P) })
    } catch (e) {
      if (e instanceof SettingsError) return fail(e.status, e.message)
      throw e
    }
  })
}
