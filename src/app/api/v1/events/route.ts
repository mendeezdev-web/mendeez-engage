import { getEnv } from '@/server/env'
import { registerCodHooks } from '@/server/core/cod-runner'
import { requireApiKey } from '../../_lib/auth'
import { z } from 'zod'
import { MAX_EVENTS_PER_REQUEST, eventBatchSchema, eventSchema, ingestEvents } from '../../_lib/handlers/api'
import { fail, json, parseJson, safe, validate } from '../../_lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

// Public events API. Auth: API key with scope events:write. One event, or { events: [...] } (max 100). Send idempotency_key to make retries safe.
export const POST = safe('v1/events', async (req) => {
  const auth = await requireApiKey(req, 'events:write')
  if (!auth.ok) return auth.res
  const raw = await parseJson(req, z.record(z.string(), z.unknown()))
  if (!raw.ok) return raw.res
  const parsed = 'events' in raw.data ? validate(raw.data, eventBatchSchema) : validate(raw.data, eventSchema)
  if (!parsed.ok) return parsed.res
  const list = 'events' in parsed.data ? parsed.data.events : [parsed.data]
  if (list.length > MAX_EVENTS_PER_REQUEST) return fail(413, `max ${MAX_EVENTS_PER_REQUEST} events per request`)
  registerCodHooks()
  const { status, body } = await ingestEvents(getEnv(), auth.db, list)
  return json(body, status)
})
