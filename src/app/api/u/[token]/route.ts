import { getDb } from '@/server/db/client'
import { getEnv } from '@/server/env'
import { z } from 'zod'
import { verifyTypedToken } from '@/server/lib/crypto'
import { getSetting } from '@/server/lib/settings'
import { recordConsent } from '@/server/core/consent'
import { recordEvent, EVENT } from '@/server/core/events'
import { escapeHtml } from '@/server/core/render'
import { htmlResponse, page } from '../../_lib/html'
import { safe } from '../../_lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ token: string }> }
const unsubToken = z.object({ typ: z.literal('unsub').optional(), c: z.guid(), ch: z.enum(['whatsapp', 'sms', 'email', 'push', 'popup']), o: z.undefined().optional() })
const verify = async (params: Ctx['params']) => verifyTypedToken(getEnv().LINK_SIGNING_SECRET, (await params).token, unsubToken)

// Unsubscribe confirmation page (email footer link). Auth: HMAC-signed token in the URL.
export const GET = safe('u/[token]:page', async (_req, { params }: Ctx) => {
  const t = await verify(params)
  if (!t) return htmlResponse(page('Link expired', '<p>This link is not valid.</p>'), 400)
  const wording = await getSetting(getDb(), 'consent', { unsubscribe_wording: 'You will no longer receive marketing messages from Mendeez on this channel. Order updates are not affected.' })
  return htmlResponse(page('Unsubscribe', `<p>${escapeHtml(wording.unsubscribe_wording)}</p><form method="post"><button style="padding:10px 22px;font-size:16px">Confirm unsubscribe</button></form>`))
})

// POST serves both the confirm button and the RFC 8058 one-click unsubscribe from mail clients (List-Unsubscribe-Post).
export const POST = safe('u/[token]', async (_req, { params }: Ctx) => {
  const t = await verify(params)
  if (!t) return htmlResponse(page('Link expired', '<p>This link is not valid.</p>'), 400)
  const db = getDb()
  await recordConsent(db, t.c, t.ch, 'opted_out', 'unsubscribe link') // immediate, synced across sources
  await recordEvent(db, { name: EVENT.messageUnsubscribed, customerId: t.c, source: 'system', properties: { channel: t.ch } })
  return htmlResponse(page('You are unsubscribed', '<p>You will not receive marketing messages anymore.</p>'))
})
