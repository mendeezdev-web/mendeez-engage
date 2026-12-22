import { liveChatEnabled, liveChatMessages } from '@/server/admin/inbox-livechat'
import { getEnv } from '@/server/env'
import { checkSiteKey, corsRoute, optionsRoute } from '../../../_lib/cors'
import { fail, json } from '../../../_lib/http'
import { rateLimitIp } from '../../../_lib/ratelimit'
import { LIVECHAT_READ_PER_MIN } from '../_limits'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const OPTIONS = optionsRoute()

// The widget polls this every 5 seconds: the messages of THIS visitor's conversation (key + anon id), newest 100, or those since ?since=<ISO time>.
// Public-safe: plain text only, no customer data, no agent names, nothing of any other conversation.
export const GET = corsRoute('v1/livechat/messages', async (req, db, headers) => {
  if (!(await rateLimitIp(req, 'livechat-read', LIVECHAT_READ_PER_MIN))) return fail(429, 'rate limited', { headers })
  const q = new URL(req.url).searchParams
  if (!(await checkSiteKey(db, q.get('key')))) return fail(401, 'invalid key', { headers })
  if (!(await liveChatEnabled(getEnv(), db))) return fail(404, 'live chat is not enabled', { headers })
  const anon = q.get('anon') ?? ''
  if (anon.length < 8 || anon.length > 100) return fail(422, 'invalid visitor', { code: 'validation_failed', headers })
  return json(await liveChatMessages(db, anon, q.get('since')), 200, headers)
})
