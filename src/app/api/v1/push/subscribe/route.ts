import { checkSiteKey, corsRoute, optionsRoute } from '../../../_lib/cors'
import { pushSubscribeSchema, subscribePush } from '../../../_lib/handlers/public'
import { fail, json, parseJson } from '../../../_lib/http'
import { rateLimitIp } from '../../../_lib/ratelimit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const OPTIONS = optionsRoute()

// Web-push subscription (FCM token) from the tracking script. Public: site key + per-IP rate limit.
export const POST = corsRoute('v1/push/subscribe', async (req, db, headers) => {
  if (!(await rateLimitIp(req, 'push', 60))) return fail(429, 'rate limited', { headers })
  const parsed = await parseJson(req, pushSubscribeSchema, { headers })
  if (!parsed.ok) return parsed.res
  if (!(await checkSiteKey(db, parsed.data.key))) return fail(401, 'invalid request', { headers })
  await subscribePush(db, parsed.data)
  return json({ ok: true }, 200, headers)
})
