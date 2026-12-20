import { checkSiteKey, corsRoute, optionsRoute } from '../../_lib/cors'
import { popupEventsSchema, recordPopupEvents } from '../../_lib/handlers/public'
import { fail, json, parseJson } from '../../_lib/http'
import { rateLimitIp } from '../../_lib/ratelimit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const OPTIONS = optionsRoute()

// Pop-up impressions / closes / clicks. Public: site key + per-IP rate limit.
export const POST = corsRoute('v1/popup-events', async (req, db, headers) => {
  if (!(await rateLimitIp(req, 'popup-events', 300))) return fail(429, 'rate limited', { headers })
  const parsed = await parseJson(req, popupEventsSchema, { headers })
  if (!parsed.ok) return parsed.res
  if (!(await checkSiteKey(db, parsed.data.key))) return fail(401, 'invalid request', { headers })
  await recordPopupEvents(db, parsed.data)
  return json({ ok: true }, 200, headers)
})
