import type { Role } from '@/lib/auth/roles'
import { CampaignError, type Actor } from '@/server/admin/campaigns-store'
import { PERMISSIONS, authorizeAdmin, userUuid, type AdminAuth } from '../../_lib/auth'
import { fail, idParam, safe, validate } from '../../_lib/http'

type Ctx = { params: Promise<{ id: string }> }
export interface CampaignCtx { req: Request; auth: AdminAuth; actor: Actor; id: string }

const actorOf = (auth: AdminAuth): Actor => ({
  id: userUuid(auth.user), email: auth.user.email, canRelease: (PERMISSIONS.sendCampaigns as readonly Role[]).includes(auth.user.role),
})

async function run(req: Request, roles: readonly Role[], idFrom: Promise<string> | null, fn: (c: CampaignCtx) => Promise<Response>): Promise<Response> {
  const auth = await authorizeAdmin(req, roles)
  if (!auth.ok) return auth.res
  let id = ''
  if (idFrom) {
    const v = validate(await idFrom, idParam)
    if (!v.ok) return v.res
    id = v.data
  }
  try {
    return await fn({ req, auth, actor: actorOf(auth), id })
  } catch (e) {
    if (e instanceof CampaignError) return fail(e.status, e.message, { details: e.problems })
    throw e
  }
}

/** Route without a path parameter: authorises, and turns CampaignError into the standard JSON error (422 carries `details: problems`). */
export const campaignRoute = (name: string, roles: readonly Role[], fn: (c: CampaignCtx) => Promise<Response>) =>
  safe(`admin/campaigns${name}`, (req: Request) => run(req, roles, null, fn))

/** Same, for /campaigns/[id]/...: also validates the id. */
export const campaignIdRoute = (name: string, roles: readonly Role[], fn: (c: CampaignCtx) => Promise<Response>) =>
  safe(`admin/campaigns${name}`, async (req: Request, ctx: Ctx) => run(req, roles, ctx.params.then((p) => p.id), fn))
