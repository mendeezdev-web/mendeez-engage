import { checkSiteKey, corsRoute, optionsRoute } from '../../_lib/cors'
import { MAX_TRACK_EVENTS, ingestTrack, trackSchema } from '../../_lib/handlers/public'
import { fail, json, parseJson } from '../../_lib/http'
import { rateLimitIp } from '../../_lib/ratelimit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const OPTIONS = optionsRoute()

// Tracking-script ingest (page views, product views, cart events, identify). Public: site key + per-IP rate limit + CORS allow-list.
// The script sends the JSON as text/plain so the browser needs no pre-flight.
export const POST = corsRoute('v1/track', async (req, db, headers) => {
  if (!(await rateLimitIp(req, 'track', 600))) return fail(429, 'rate limited', { headers })
  const parsed = await parseJson(req, trackSchema, { headers })
  if (!parsed.ok) return parsed.res
  const b = parsed.data
  if (!(await checkSiteKey(db, b.key))) return fail(401, 'invalid request', { headers })
  if ((b.events?.length ?? 0) > MAX_TRACK_EVENTS) return fail(413, 'too many events', { headers })
  return json(await ingestTrack(db, b), 200, headers)
})
