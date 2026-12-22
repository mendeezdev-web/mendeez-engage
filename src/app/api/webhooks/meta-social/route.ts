import { getDb } from '@/server/db/client'
import { getEnv } from '@/server/env'
import { handleMetaSocialPayload, verifyMetaHandshake, verifyMetaSocialSignature, type MetaSocialPayload } from '@/server/admin/inbox-social'
import { fail, json, rawBody, safe, text, tryParse } from '../../_lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

// Meta calls this once when the webhook is configured: hub.mode=subscribe + our verify token (META_SOCIAL_VERIFY_TOKEN) -> echo hub.challenge.
export const GET = safe('webhooks/meta-social:verify', (req) => {
  const challenge = verifyMetaHandshake(getEnv(), new URL(req.url).searchParams)
  return challenge !== null ? text(challenge) : text('forbidden', 403)
})

// Instagram DMs (object 'instagram') and Facebook Messenger (object 'page'). Auth: X-Hub-Signature-256 = sha256 HMAC of the RAW body with the
// Meta app secret (META_APP_SECRET, else WA_APP_SECRET). A throw answers 500 so Meta retries; redeliveries are harmless (idempotent on the message id).
export const POST = safe('webhooks/meta-social', async (req) => {
  const raw = await rawBody(req)
  const env = getEnv()
  if (!(await verifyMetaSocialSignature(env, raw, req.headers.get('x-hub-signature-256')))) return text('bad signature', 401)
  const body = tryParse<MetaSocialPayload>(raw)
  if (!body || typeof body !== 'object') return fail(400, 'invalid JSON body', { code: 'invalid_json' })
  return json({ ok: true, ...(await handleMetaSocialPayload(env, getDb(), body)) })
})
