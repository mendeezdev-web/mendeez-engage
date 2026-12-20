import { getDb } from '@/server/db/client'
import { getEnv } from '@/server/env'
import { one } from '@/server/db/rest'
import { z } from 'zod'
import { verifyTypedToken } from '@/server/lib/crypto'
import { registerCodHooks } from '@/server/core/cod-runner'
import { applyCodAnswer, codAnswerSchema } from '../../_lib/handlers/public'
import { htmlResponse, page } from '../../_lib/html'
import { safe } from '../../_lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ token: string }> }
// purpose + shape are pinned: an unsubscribe token (same secret, payload {c, ch}) must not open a COD page, and `o` must be a real order id
const codToken = z.object({ typ: z.literal('cod').optional(), o: z.guid(), c: z.undefined().optional() })
const verify = async (params: Ctx['params']) => verifyTypedToken(getEnv().LINK_SIGNING_SECRET, (await params).token, codToken)

// COD confirmation by SMS link (used when the WhatsApp message was not delivered). Auth: HMAC-signed token with the order id.
export const GET = safe('c/[token]:page', async (_req, { params }: Ctx) => {
  const t = await verify(params)
  if (!t) return htmlResponse(page('Link expired', '<p>Please contact Mendeez support.</p>'), 400)
  const o = await one<{ order_number: string | null; total: number }>(getDb(), 'orders', { id: t.o })
  if (!o) return htmlResponse(page('Order not found', ''), 404)
  const btn = (name: string, label: string) => `<button name="answer" value="${name}" style="display:block;width:100%;padding:12px;margin:8px 0;font-size:16px">${label}</button>`
  return htmlResponse(page(`Order ${o.order_number ?? ''}`, `<p>Total Rs ${Math.round(Number(o.total)).toLocaleString('en-US')} (Cash on delivery)</p><form method="post">${btn('confirm', 'Confirm my order')}${btn('cancel', 'Cancel my order')}<textarea name="address" placeholder="New delivery address (only if changing)" style="width:100%;margin:8px 0" rows="3"></textarea>${btn('change_address', 'Change my address')}</form>`))
})

export const POST = safe('c/[token]', async (req, { params }: Ctx) => {
  const t = await verify(params)
  if (!t) return htmlResponse(page('Link expired', ''), 400)
  const form = await req.formData().catch(() => null)
  const answer = codAnswerSchema.safeParse(String(form?.get('answer') ?? ''))
  if (!answer.success) return htmlResponse(page('Nothing selected', '<p>Please go back and choose an option.</p>'), 400)
  registerCodHooks()
  await applyCodAnswer(getEnv(), getDb(), t.o, answer.data, String(form?.get('address') ?? '').slice(0, 500))
  return htmlResponse(page('Thank you', '<p>We have recorded your answer.</p>'))
})
