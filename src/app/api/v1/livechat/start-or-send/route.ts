import { z } from 'zod'
import { liveChatEnabled, liveChatSend } from '@/server/admin/inbox-livechat'
import { getEnv } from '@/server/env'
import { checkSiteKey, corsRoute, optionsRoute } from '../../../_lib/cors'
import { fail, json, parseJson } from '../../../_lib/http'
import { rateLimitIp, rateLimitKey } from '../../../_lib/ratelimit'
import { LIVECHAT_VISITOR_PER_MIN, LIVECHAT_WRITE_PER_MIN } from '../_limits'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const OPTIONS = optionsRoute()

const body = z.object({
  key: z.string().min(1).max(200),
  anonymous_id: z.string().min(8).max(100),
  text: z.string().max(5000),
  client_id: z.string().min(1).max(60).optional(),
  name: z.string().max(200).optional(),
  phone: z.string().max(40).optional(),
  email: z.string().max(320).optional(),
  page_url: z.string().max(2000).optional(),
})

// A visitor's message (creates the conversation on the first one). Public: site key + per-IP and per-visitor rate limit + CORS allow-list.
// The widget sends the JSON as text/plain (no pre-flight). Answers nothing but "stored": no ids, no customer data.
export const POST = corsRoute('v1/livechat/start-or-send', async (req, db, headers) => {
  if (!(await rateLimitIp(req, 'livechat-write', LIVECHAT_WRITE_PER_MIN))) return fail(429, 'rate limited', { headers })
  const parsed = await parseJson(req, body, { headers })
  if (!parsed.ok) return parsed.res
  const b = parsed.data
  if (!(await checkSiteKey(db, b.key))) return fail(401, 'invalid request', { headers })
  if (!(await liveChatEnabled(getEnv(), db))) return fail(404, 'live chat is not enabled', { headers })
  if (!(await rateLimitKey('livechat-visitor', b.anonymous_id, LIVECHAT_VISITOR_PER_MIN, 60))) return fail(429, 'rate limited', { headers })
  const res = await liveChatSend(db, { anonymousId: b.anonymous_id, text: b.text, clientId: b.client_id, name: b.name, phone: b.phone, email: b.email, pageUrl: b.page_url, userAgent: req.headers.get('user-agent') ?? '' })
  if (!res.ok) return fail(422, res.error, { code: 'validation_failed', headers })
  return json({ ok: true, at: res.at }, 200, headers)
})
