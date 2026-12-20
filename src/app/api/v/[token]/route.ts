import { getDb } from '@/server/db/client'
import { getEnv } from '@/server/env'
import { confirmOptIn, readOptInToken } from '@/server/core/optin'
import { htmlResponse, page } from '../../_lib/html'
import { safe } from '../../_lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ token: string }> }

// Double opt-in confirmation (link sent by SMS / email after a sign-up form). Auth: HMAC-signed token with purpose 'optin', an address and the channels.
// GET only shows a button (mail scanners and link previews open links; they must not be able to subscribe anyone), POST confirms.
export const GET = safe('v/[token]:page', async (_req, { params }: Ctx) => {
  const t = await readOptInToken(getEnv(), (await params).token)
  if (!t) return htmlResponse(page('Link expired', '<p>This confirmation link is not valid any more. Please sign up again.</p>'), 400)
  return htmlResponse(page('Confirm your subscription', '<p>Tap the button to receive offers and updates from Mendeez. You can stop at any time.</p><form method="post"><button style="padding:10px 22px;font-size:16px">Yes, subscribe me</button></form>'))
})

export const POST = safe('v/[token]', async (_req, { params }: Ctx) => {
  const env = getEnv()
  const t = await readOptInToken(env, (await params).token)
  if (!t) return htmlResponse(page('Link expired', '<p>This confirmation link is not valid any more. Please sign up again.</p>'), 400)
  const r = await confirmOptIn(env, getDb(), t)
  if (r === 'address_changed') return htmlResponse(page('Could not confirm', '<p>This link no longer matches your profile. Please sign up again.</p>'), 400)
  return htmlResponse(page('You are subscribed', '<p>Thank you! You will now receive Mendeez offers and updates.</p>'))
})
