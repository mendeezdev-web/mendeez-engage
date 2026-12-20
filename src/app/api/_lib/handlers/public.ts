// Browser-facing logic: tracking-script ingest, pop-ups, form sign-ups, push subscriptions, short links, open pixel,
// unsubscribe and the COD confirmation page. Routes authenticate / rate-limit / validate, then call these.
import { z } from 'zod'
import { one, type Db } from '@/server/db/rest'
import type { Channel, Env, MessageRow } from '@/server/types'
import { resolveCustomer, type IdentityInput } from '@/server/core/identity'
import { recordConsent } from '@/server/core/consent'
import { recordEvent, EVENT } from '@/server/core/events'
import { dispatchTriggers } from '@/server/core/triggers'
import { applyDeliveryEvent } from '@/server/core/messages'
import { applyEvent } from '@/server/core/cod-runner'
import { issueDiscountCode, type DiscountSpec } from '@/server/core/discount'
import { segmentContains } from '@/server/jobs/segments'
import { getSignupSettings, requestOptIn } from '@/server/core/optin'
import { normalizeEmail, normalizePkPhone } from '@/server/lib/phone'

const props = z.record(z.string(), z.unknown())
const anonId = z.string().min(1).max(100)

// ---------------------------------------------------------------- tracking ingest
export const trackSchema = z.object({
  key: z.string().min(1).max(200),
  anonymous_id: anonId,
  session_id: z.string().max(100).optional(),
  identify: z.object({ email: z.string().max(320).optional(), phone: z.string().max(40).optional(), name: z.string().max(200).optional(), shopify_id: z.string().max(40).optional() }).optional(),
  context: z.object({ url: z.string().max(2000).optional(), referrer: z.string().max(2000).optional(), device: z.string().max(40).optional(), utm: z.record(z.string(), z.string()).optional(), ua: z.string().max(1000).optional() }).optional(),
  events: z.array(z.object({ id: z.coerce.string().max(100).optional(), name: z.string().max(200), ts: z.coerce.number().optional(), properties: props.optional(), url: z.string().max(2000).optional() })).optional(),
})
export type TrackBody = z.infer<typeof trackSchema>
export const MAX_TRACK_EVENTS = 50

export async function ingestTrack(db: Db, b: TrackBody): Promise<{ ok: true; accepted: number; stitched: number; identified: boolean }> {
  let customerId: string | null = null
  let stitched = 0
  if (b.identify && (b.identify.email || b.identify.phone || b.identify.shopify_id)) {
    // logged in / checkout / form: the visitor becomes known and earlier anonymous activity attaches to the profile
    // the identify call is unauthenticated (the site key is public): it may match / create a profile but never modifies an existing one
    const res = await resolveCustomer(db, { email: b.identify.email, phone: b.identify.phone, shopifyId: b.identify.shopify_id, name: b.identify.name, anonymousId: b.anonymous_id, source: 'tracking_script' }, { untrusted: true })
    customerId = res?.customer.id ?? null
    stitched = res?.stitchedEvents ?? 0
  }
  await db.insert('visitors', { anonymous_id: b.anonymous_id, user_agent: (b.context?.ua ?? '').slice(0, 300), device: b.context?.device ?? null, first_source: { ...(b.context?.utm ?? {}), referrer: b.context?.referrer ?? null } }, { onConflict: 'anonymous_id', ignoreDuplicates: true }).catch(() => undefined)

  let accepted = 0
  for (const e of b.events ?? []) {
    if (!e.name || e.name.length > 80) continue
    const id = await recordEvent(db, {
      name: e.name, customerId, anonymousId: b.anonymous_id, sessionId: b.session_id, url: e.url ?? b.context?.url, source: 'tracking_script',
      occurredAt: e.ts ? new Date(e.ts) : undefined, idempotencyKey: e.id ? `track:${b.anonymous_id}:${e.id}` : null,
      properties: { ...(e.properties ?? {}), ...(b.context?.device ? { device: b.context.device } : {}), ...(b.context?.utm?.utm_source ? { traffic_source: b.context.utm.utm_source } : {}) },
    })
    if (id) accepted++
  }
  return { ok: true, accepted, stitched, identified: !!customerId }
}

// ---------------------------------------------------------------- pop-ups
export async function livePopups(db: Db, anon: string | null): Promise<Array<Record<string, unknown>>> {
  const known = anon ? (await one<{ customer_id: string | null }>(db, 'visitors', { anonymous_id: anon }))?.customer_id ?? null : null
  const campaigns = await db.select<{ id: string; name: string; segment_id: string | null }>('campaigns', { where: { channel: 'popup', status: 'active' }, columns: 'id,name,segment_id' })
  const out: Array<Record<string, unknown>> = []
  for (const camp of campaigns) {
    // segment targeting needs a known customer; anonymous visitors only see pop-ups without a segment
    if (camp.segment_id && (!known || !(await segmentContains(db, camp.segment_id, known)))) continue
    const v = (await db.select<{ content: Record<string, unknown> }>('campaign_versions', { where: { campaign_id: camp.id }, limit: 1 }))[0]
    if (v) out.push({ id: camp.id, ...v.content }) // design, format, triggers, pages, visitor rules, frequency
  }
  return out
}

export const popupEventsSchema = z.object({
  key: z.string().min(1).max(200),
  anonymous_id: anonId,
  events: z.array(z.object({ campaign_id: z.guid(), type: z.enum(['impression', 'close', 'click']), url: z.string().max(2000).optional() })).max(50).default([]),
})

export async function recordPopupEvents(db: Db, b: z.infer<typeof popupEventsSchema>): Promise<void> {
  const visitor = await one<{ customer_id: string | null }>(db, 'visitors', { anonymous_id: b.anonymous_id })
  const rows = b.events.map((e) => ({ campaign_id: e.campaign_id, anonymous_id: b.anonymous_id, customer_id: visitor?.customer_id ?? null, type: e.type, url: e.url ?? null }))
  if (rows.length) await db.insert('popup_events', rows)
}

// ---------------------------------------------------------------- form sign-up
const consentFlags = z.object({ whatsapp: z.boolean().optional(), sms: z.boolean().optional(), email: z.boolean().optional(), push: z.boolean().optional(), popup: z.boolean().optional() })
export const formSchema = z.object({
  key: z.string().min(1).max(200),
  anonymous_id: anonId.optional(),
  campaign_id: z.guid().optional(),
  source: z.string().max(100).optional(),
  fields: z.object({
    name: z.string().max(200).optional(), email: z.string().max(320).optional(), phone: z.string().max(40).optional(), birthday: z.string().max(20).optional(),
    gender: z.enum(['male', 'female', 'other']).optional(), city: z.string().max(100).optional(),
  }),
  consents: consentFlags.optional(),
})
export type FormBody = z.infer<typeof formSchema>

export type FormResult = { ok: true; created: boolean; discount_code: string | null; pending_confirmation: boolean } | { ok: false; error: string }

/** Consent source stored in the audit log: decided HERE, never taken from the (anonymous) request body. */
async function formSource(db: Db, campaignId: string | undefined): Promise<string> {
  if (!campaignId) return 'web form'
  const c = await one<{ name: string }>(db, 'campaigns', { id: campaignId })
  return c ? `pop-up: ${c.name}`.slice(0, 100) : 'web form'
}

/**
 * Pop-up / form sign-up. The endpoint is public (site key only), so the phone / email is a claim:
 *  - the profile is matched or created WITHOUT touching an existing customer (resolveCustomer untrusted);
 *  - by default (settings.signup.double_opt_in) a confirmation link goes to the address; consent, the welcome journey and the discount
 *    code follow only when the owner opens it (core/optin.ts). Opting in after STOP needs that confirmation or a START reply;
 *  - with double opt-in switched off an opt-in is still never allowed to reverse an opt-out.
 */
export async function submitForm(env: Env, db: Db, b: FormBody): Promise<FormResult> {
  const identity: IdentityInput = { email: b.fields.email, phone: b.fields.phone, name: b.fields.name, birthday: b.fields.birthday, gender: b.fields.gender, city: b.fields.city, anonymousId: b.anonymous_id, source: 'popup' }
  const res = await resolveCustomer(db, identity, { untrusted: true })
  if (!res) return { ok: false, error: 'a valid phone number or email is required' }
  const source = await formSource(db, b.campaign_id)
  const consents = b.consents ?? {}
  const channels = (['whatsapp', 'sms', 'email'] as const satisfies readonly Channel[]).filter((ch) => consents[ch] === true)

  if ((await getSignupSettings(db)).double_opt_in) {
    if (channels.length) await requestOptIn(env, db, res.customer, { channels, source, campaignId: b.campaign_id ?? null, address: { phone: normalizePkPhone(b.fields.phone), email: normalizeEmail(b.fields.email) } })
    return { ok: true, created: false, discount_code: null, pending_confirmation: true } // identical answer whether or not the profile existed
  }

  for (const ch of [...channels, ...(consents.push === true ? (['push'] as const) : [])]) {
    await recordConsent(db, res.customer.id, ch, 'opted_in', source, { explicit: false, detail: { campaign_id: b.campaign_id ?? null } })
  }
  if (b.campaign_id) await db.insert('popup_events', { campaign_id: b.campaign_id, anonymous_id: b.anonymous_id ?? null, customer_id: res.customer.id, type: 'signup' })

  // success step: unique discount code (limits enforced) for NEW profiles only, optionally sent as a welcome message
  let code: string | null = null
  if (b.campaign_id && res.created) {
    const v = (await db.select<{ content: { discount?: DiscountSpec } }>('campaign_versions', { where: { campaign_id: b.campaign_id }, limit: 1 }))[0]
    if (v?.content.discount) code = (await issueDiscountCode(env, db, v.content.discount, { customerId: res.customer.id, campaignId: b.campaign_id })).code
  }
  const key = `signup:${res.customer.id}:${b.campaign_id ?? 'form'}:${new Date().toISOString().slice(0, 10)}`
  await recordEvent(db, { name: EVENT.signedUp, customerId: res.customer.id, anonymousId: b.anonymous_id, source: 'tracking_script', properties: { source, campaign_id: b.campaign_id ?? null }, idempotencyKey: key })
  await dispatchTriggers(env, db, { name: EVENT.signedUp, customerId: res.customer.id, properties: { source, campaign_id: b.campaign_id ?? null, discount_code: code }, eventKey: key }) // starts the welcome journey
  return { ok: true, created: res.created, discount_code: code, pending_confirmation: false }
}

// ---------------------------------------------------------------- push
export const pushSubscribeSchema = z.object({
  key: z.string().min(1).max(200), anonymous_id: anonId, token: z.string().min(1).max(4096), browser: z.string().max(100).optional(), device: z.string().max(40).optional(),
})

export async function subscribePush(db: Db, b: z.infer<typeof pushSubscribeSchema>): Promise<void> {
  const visitor = await one<{ customer_id: string | null }>(db, 'visitors', { anonymous_id: b.anonymous_id })
  await db.insert('push_subscriptions', { token: b.token, anonymous_id: b.anonymous_id, customer_id: visitor?.customer_id ?? null, browser: b.browser ?? null, device: b.device ?? null, active: true }, { onConflict: 'token' })
  if (visitor?.customer_id) await recordConsent(db, visitor.customer_id, 'push', 'opted_in', 'browser permission prompt', { explicit: true })
}

// ---------------------------------------------------------------- short links, open pixel
export interface ShortLink { code: string; url: string; message_id: string | null; clicks: number }

export const findShortLink = (db: Db, code: string) => one<ShortLink>(db, 'short_links', { code })

export async function recordLinkClick(env: Env, db: Db, link: ShortLink): Promise<void> {
  await db.update('short_links', { code: link.code }, { clicks: link.clicks + 1 })
  const msg = link.message_id ? await one<MessageRow>(db, 'messages', { id: link.message_id }) : null
  if (msg) {
    await applyDeliveryEvent(env, db, msg, 'clicked', { detail: { url: link.url } })
    if (msg.channel === 'email' || msg.channel === 'whatsapp') await applyDeliveryEvent(env, db, msg, 'read') // a click implies the message was seen
  }
}

export async function recordOpen(env: Env, db: Db, messageId: string): Promise<void> {
  const msg = await one<MessageRow>(db, 'messages', { id: messageId })
  if (msg) await applyDeliveryEvent(env, db, msg, 'opened')
}

/** 1x1 transparent GIF. */
export const PIXEL = Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'), (ch) => ch.charCodeAt(0))

// ---------------------------------------------------------------- COD confirmation by SMS link
export const codAnswerSchema = z.enum(['confirm', 'cancel', 'change_address'])

export async function applyCodAnswer(env: Env, db: Db, orderId: string, answer: z.infer<typeof codAnswerSchema>, address: string): Promise<void> {
  if (answer === 'confirm') await applyEvent(env, db, orderId, { type: 'REPLY_CONFIRM' })
  else if (answer === 'cancel') await applyEvent(env, db, orderId, { type: 'REPLY_CANCEL' })
  else {
    await applyEvent(env, db, orderId, { type: 'REPLY_CHANGE_ADDRESS' })
    if (address.trim()) await applyEvent(env, db, orderId, { type: 'REPLY_TEXT', text: address })
  }
}
