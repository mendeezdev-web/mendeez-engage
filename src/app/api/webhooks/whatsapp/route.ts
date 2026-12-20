import { after } from 'next/server'
import { getDb } from '@/server/db/client'
import { getEnv } from '@/server/env'
import { safeEqual, verifyMetaSignature } from '@/server/lib/crypto'
import { registerCodHooks } from '@/server/core/cod-runner'
import { handleWhatsAppPayload, type WaPayload } from '../../_lib/handlers/whatsapp'
import { fail, json, rawBody, safe, text, tryParse } from '../../_lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

// Meta calls this once when the webhook is configured (hub.mode=subscribe + our verify token).
export const GET = safe('webhooks/whatsapp:verify', (req) => {
  const q = new URL(req.url).searchParams
  const token = getEnv().WA_VERIFY_TOKEN
  const ok = q.get('hub.mode') === 'subscribe' && !!token && safeEqual(q.get('hub.verify_token') ?? '', token)
  return ok ? text(q.get('hub.challenge') ?? '') : text('forbidden', 403)
})

// Delivery / read statuses, inbound replies, button replies, STOP opt-out. Auth: X-Hub-Signature-256 = sha256 HMAC of the RAW body (app secret).
export const POST = safe('webhooks/whatsapp', async (req) => {
  const raw = await rawBody(req)
  const env = getEnv()
  const signature = req.headers.get('x-hub-signature-256')
  if (!(await verifyMetaSignature(env.WA_APP_SECRET, raw, signature))) return text('bad signature', 401)
  const body = tryParse<WaPayload>(raw)
  if (!body || typeof body !== 'object') return fail(400, 'invalid JSON body', { code: 'invalid_json' })
  registerCodHooks()
  await handleWhatsAppPayload(env, getDb(), body)
  // forward the untouched payload to the existing chatbot (it answers first and hands over to a person); never delays or fails our answer
  const forward = env.CHATBOT_FORWARD_URL
  if (forward) {
    after(() => fetch(forward, {
      method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(15_000),
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-Signature': signature ?? '', ...(env.CHATBOT_FORWARD_SECRET ? { Authorization: `Bearer ${env.CHATBOT_FORWARD_SECRET}` } : {}) },
      body: raw,
    }).then(() => undefined, () => undefined))
  }
  return json({ ok: true })
})
