import { getDb } from '@/server/db/client'
import { getEnv } from '@/server/env'
import { sha256Hex, verifyShopifyHmac } from '@/server/lib/crypto'
import { once } from '@/server/lib/webhook'
import { handleShopifyTopic } from '../../_lib/handlers/shopify'
import { MAX_WEBHOOK_AGE_MS, topicMatchesPayload } from '../../_lib/shopify-guard'
import { fail, json, rawBody, safe, text, tryParse } from '../../_lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

// Shopify webhooks (customers, orders, refunds, carts / checkouts, products). Auth: HMAC-SHA256 of the RAW body (X-Shopify-Hmac-Sha256).
export const POST = safe('webhooks/shopify', async (req) => {
  const raw = await rawBody(req) // must stay untouched for the signature check
  const env = getEnv()
  if (!(await verifyShopifyHmac(env.SHOPIFY_WEBHOOK_SECRET, raw, req.headers.get('x-shopify-hmac-sha256')))) return text('invalid hmac', 401)
  const body = tryParse<Record<string, unknown>>(raw)
  if (!body || typeof body !== 'object') return fail(400, 'invalid JSON body', { code: 'invalid_json' })
  const topic = req.headers.get('x-shopify-topic') ?? ''
  // The HMAC covers only the body. Headers are unsigned, so they are cross-checked against signed content:
  //  - shop: must be our shop (a body signed for another shop / app cannot be replayed here);
  //  - topic: must be consistent with the payload shape (an orders payload cannot be replayed as products/delete or customers/redact);
  //  - dedupe key: derived from the signed body, NOT from X-Shopify-Webhook-Id, so replaying a captured body with a new / missing id is still a duplicate.
  const shop = (req.headers.get('x-shopify-shop-domain') ?? '').toLowerCase()
  if (env.SHOPIFY_SHOP_DOMAIN && shop && shop !== env.SHOPIFY_SHOP_DOMAIN.toLowerCase()) return text('unknown shop', 401)
  if (!topicMatchesPayload(topic, body)) return fail(400, 'topic does not match the payload', { code: 'bad_request' })
  const triggeredAt = Date.parse(req.headers.get('x-shopify-triggered-at') ?? String(body.updated_at ?? ''))
  const bodyHash = await sha256Hex(raw)
  const dedupeKey = `${topic}:${bodyHash}`
  const db = getDb()
  // a thrown error becomes a 500 so Shopify retries (the dedupe marker is rolled back by `once`). Markers outlive the 30-day prune window
  // only as far as the freshness window below: older deliveries are rejected outright, so a pruned marker cannot be replayed.
  if (Number.isFinite(triggeredAt) && Date.now() - triggeredAt > MAX_WEBHOOK_AGE_MS) return text('stale delivery', 200) // 200: nothing to retry, Shopify must stop redelivering
  await once(db, 'shopify', dedupeKey, () => handleShopifyTopic(env, db, topic, body))
  return json({ ok: true })
})
