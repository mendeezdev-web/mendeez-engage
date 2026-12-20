// Public (API-key) API logic: add events, upsert profiles, record consent, suppress contacts, chatbot handover. See docs/backend/API.md.
import { z } from 'zod'
import type { Db } from '@/server/db/rest'
import type { Channel, Env } from '@/server/types'
import { resolveCustomer } from '@/server/core/identity'
import { recordConsent, suppress } from '@/server/core/consent'
import { recordEvent } from '@/server/core/events'
import { dispatchTriggers } from '@/server/core/triggers'
import { normalizeEmail, normalizePkPhone } from '@/server/lib/phone'

const CHANNELS = ['whatsapp', 'sms', 'email', 'push', 'popup'] as const satisfies readonly Channel[]
const channel = z.enum(CHANNELS)
const dateTime = z.string().refine((v) => !Number.isNaN(Date.parse(v)), 'must be an ISO date-time')

// ---------------------------------------------------------------- events
export const MAX_EVENTS_PER_REQUEST = 100

const apiEvent = z.object({
  name: z.string().min(1).max(80),
  /** One of these identifies the customer. */
  phone: z.string().max(40).optional(), email: z.string().max(320).optional(), shopify_id: z.string().max(40).optional(), customer_id: z.guid().optional(), anonymous_id: z.string().max(100).optional(),
  properties: z.record(z.string(), z.unknown()).optional(),
  timestamp: dateTime.optional(),
  /** Send your own id to make retries safe. */
  idempotency_key: z.string().max(200).optional(),
  source: z.string().max(50).optional(),
})
export type ApiEvent = z.infer<typeof apiEvent>

/** Body is a single event, or { events: [...] } (max 100, enforced by the route with a 413). */
export const eventSchema = apiEvent
export const eventBatchSchema = z.object({ events: z.array(apiEvent).min(1) })

export interface EventResult { ok: boolean; duplicate?: boolean; error?: string }

async function ingestOne(env: Env, db: Db, e: ApiEvent): Promise<EventResult> {
  let customerId = e.customer_id ?? null
  if (!customerId && (e.phone || e.email || e.shopify_id)) {
    const res = await resolveCustomer(db, { phone: e.phone, email: e.email, shopifyId: e.shopify_id, anonymousId: e.anonymous_id, source: e.source ?? 'api' })
    if (!res) return { ok: false, error: 'could not identify the customer (invalid phone / email)' }
    customerId = res.customer.id
  }
  if (!customerId && !e.anonymous_id) return { ok: false, error: 'provide phone, email, shopify_id, customer_id or anonymous_id' }
  const id = await recordEvent(db, {
    name: e.name, customerId, anonymousId: e.anonymous_id, properties: e.properties, occurredAt: e.timestamp, source: e.source ?? 'api',
    idempotencyKey: e.idempotency_key ? `api:${e.idempotency_key}` : null,
  })
  if (!id) return { ok: true, duplicate: true }
  if (customerId) await dispatchTriggers(env, db, { name: e.name, customerId, properties: e.properties, eventKey: id })
  return { ok: true }
}

export async function ingestEvents(env: Env, db: Db, list: ApiEvent[]) {
  const results: EventResult[] = []
  for (const e of list) {
    try {
      results.push(await ingestOne(env, db, e))
    } catch (err) {
      console.error('api event failed', e.name, err)
      results.push({ ok: false, error: 'internal error' })
    }
  }
  const failed = results.filter((r) => !r.ok).length
  return {
    status: failed === results.length ? 422 : 200,
    body: { accepted: results.filter((r) => r.ok && !r.duplicate).length, duplicates: results.filter((r) => r.duplicate).length, failed, results },
  }
}

// ---------------------------------------------------------------- profiles
export const profileSchema = z.object({
  phone: z.string().max(40).optional(), email: z.string().max(320).optional(), shopify_id: z.string().max(40).optional(),
  name: z.string().max(200).optional(), city: z.string().max(100).optional(), gender: z.enum(['male', 'female', 'other']).optional(), language: z.enum(['English', 'Urdu']).optional(),
  birthday: z.string().max(20).optional(), custom: z.record(z.string(), z.unknown()).optional(), anonymous_id: z.string().max(100).optional(),
  consent: z.partialRecord(channel, z.boolean()).optional(), consent_source: z.string().max(100).optional(),
})
export type ApiProfile = z.infer<typeof profileSchema>

export async function upsertProfile(db: Db, b: ApiProfile): Promise<{ status: number; body: Record<string, unknown> }> {
  if (b.phone && !normalizePkPhone(b.phone)) return { status: 422, body: { error: 'invalid phone number (expected a Pakistani mobile, e.g. +92 300 1234567)', code: 'unprocessable' } }
  if (b.email && !normalizeEmail(b.email)) return { status: 422, body: { error: 'invalid email', code: 'unprocessable' } }
  const res = await resolveCustomer(db, { phone: b.phone, email: b.email, shopifyId: b.shopify_id, name: b.name, city: b.city, gender: b.gender, language: b.language, birthday: b.birthday, custom: b.custom, anonymousId: b.anonymous_id, source: 'api' })
  if (!res) return { status: 422, body: { error: 'provide a valid phone, email or shopify_id', code: 'unprocessable' } }
  for (const [ch, on] of Object.entries(b.consent ?? {})) {
    if (typeof on === 'boolean') await recordConsent(db, res.customer.id, ch as Channel, on ? 'opted_in' : 'opted_out', b.consent_source ?? 'api', { explicit: true })
  }
  return { status: 200, body: { customer_id: res.customer.id, created: res.created, matched_on: res.matchedOn } }
}

// ---------------------------------------------------------------- consent
export const consentSchema = z.object({
  phone: z.string().max(40).optional(), email: z.string().max(320).optional(), customer_id: z.guid().optional(),
  channel, status: z.enum(['opted_in', 'opted_out']), source: z.string().min(1).max(100),
})

export async function setConsent(db: Db, b: z.infer<typeof consentSchema>): Promise<{ status: number; body: unknown }> {
  const id = b.customer_id ?? (await resolveCustomer(db, { phone: b.phone, email: b.email, source: 'api' }, { create: false }))?.customer.id
  if (!id) return { status: 404, body: { error: 'customer not found', code: 'not_found' } }
  return { status: 200, body: await recordConsent(db, id, b.channel, b.status, b.source, { explicit: true }) }
}

// ---------------------------------------------------------------- suppression
export const suppressionSchema = z.object({ phone: z.string().max(40).optional(), email: z.string().max(320).optional() })
  .refine((b) => !!b.phone || !!b.email, { message: 'phone or email required' })

export async function addSuppression(db: Db, b: z.infer<typeof suppressionSchema>): Promise<{ status: number; body: Record<string, unknown> }> {
  const phone = b.phone ? normalizePkPhone(b.phone) : null
  const email = b.email ? normalizeEmail(b.email) : null
  if (b.phone && !phone) return { status: 422, body: { error: 'invalid phone', code: 'unprocessable' } }
  if (b.email && !email) return { status: 422, body: { error: 'invalid email', code: 'unprocessable' } }
  if (phone) await suppress(db, 'phone', phone, 'manual')
  if (email) await suppress(db, 'email', email, 'manual')
  return { status: 200, body: { ok: true } }
}

// ---------------------------------------------------------------- chatbot handover
/** The existing chatbot answered first; a person takes over in the shared inbox. */
export async function handoverConversation(db: Db, id: string): Promise<boolean> {
  const rows = await db.update('conversations', { id }, { status: 'open', tags: ['handover'] })
  return rows.length > 0
}
