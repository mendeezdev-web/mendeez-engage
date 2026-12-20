import { checkSiteKey, corsRoute, optionsRoute } from '../../_lib/cors'
import { livePopups } from '../../_lib/handlers/public'
import { fail, json } from '../../_lib/http'
import { rateLimitIp } from '../../_lib/ratelimit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const OPTIONS = optionsRoute()

// Live pop-ups for this visitor (segment targeting needs a known customer). Public: site key in ?key=.
export const GET = corsRoute('v1/popups', async (req, db, headers) => {
  if (!(await rateLimitIp(req, 'popups', 300))) return fail(429, 'rate limited', { headers })
  const q = new URL(req.url).searchParams
  if (!(await checkSiteKey(db, q.get('key')))) return fail(401, 'invalid key', { headers })
  return json({ popups: await livePopups(db, q.get('anon')) }, 200, headers)
})
