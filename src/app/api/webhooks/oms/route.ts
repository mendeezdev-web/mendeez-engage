import { getDb } from '@/server/db/client'
import { getEnv } from '@/server/env'
import { verifyHexHmac } from '@/server/lib/crypto'
import { once } from '@/server/lib/webhook'
import { registerCodHooks } from '@/server/core/cod-runner'
import { handleOmsStage, omsStagePayload } from '../../_lib/handlers/oms'
import { fail, json, rawBody, safe, text, tryParse, validate } from '../../_lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

// OMS order-stage / courier-status webhook. Auth: shared secret, hex HMAC-SHA256 of the RAW body in X-OMS-Signature.
export const POST = safe('webhooks/oms', async (req) => {
  const raw = await rawBody(req)
  const env = getEnv()
  if (!(await verifyHexHmac(env.OMS_WEBHOOK_SECRET, raw, req.headers.get('x-oms-signature')))) return text('invalid signature', 401)
  const body = tryParse(raw)
  if (body === null) return fail(400, 'invalid JSON body', { code: 'invalid_json' })
  const parsed = validate(body, omsStagePayload)
  if (!parsed.ok) return parsed.res
  registerCodHooks()
  const db = getDb()
  const result = await once(db, 'oms', parsed.data.event_id, () => handleOmsStage(env, db, parsed.data))
  return json({ result })
})
