import { liveChatEnabled } from '@/server/admin/inbox-livechat'
import { getEnv } from '@/server/env'
import { checkSiteKey, corsRoute, optionsRoute } from '../../../_lib/cors'
import { fail, json } from '../../../_lib/http'
import { rateLimitIp } from '../../../_lib/ratelimit'
import { LIVECHAT_READ_PER_MIN } from '../_limits'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export const OPTIONS = optionsRoute()

// Does this site run live chat? The widget asks once, when the page is idle; when it is off the script adds nothing to the page. Public: site key.
export const GET = corsRoute('v1/livechat/config', async (req, db, headers) => {
  if (!(await rateLimitIp(req, 'livechat-read', LIVECHAT_READ_PER_MIN))) return fail(429, 'rate limited', { headers })
  if (!(await checkSiteKey(db, new URL(req.url).searchParams.get('key')))) return fail(401, 'invalid key', { headers })
  return json({ enabled: await liveChatEnabled(getEnv(), db) }, 200, headers)
})
