// SMS aggregator and email provider webhooks (delivery receipts, STOP, bounces, complaints).
// Each `process*` function authenticates the raw request and returns the HTTP response, so routes (and the generic /webhooks/email) stay one-liners.
import { getDb } from '@/server/db/client'
import { getEnv } from '@/server/env'
import { one } from '@/server/db/rest'
import { safeEqual, sha256Hex, verifyHexHmac, verifySvix } from '@/server/lib/crypto'
import { httpFetch } from '@/server/lib/http'
import { clipInbound, parseAddress, recordInboundMessage, stripQuotedReply, stripHtml, textFromMime } from '@/server/admin/inbox-inbound'
import { normalizePkPhone } from '@/server/lib/phone'
import { once } from '@/server/lib/webhook'
import { applyDeliveryEvent, findMessage, type DeliveryEvent } from '@/server/core/messages'
import { resolveCustomer } from '@/server/core/identity'
import { parseOptKeyword, recordConsent, suppress } from '@/server/core/consent'
import { registerCodHooks } from '@/server/core/cod-runner'
import type { MessageRow } from '@/server/types'
import { fail, rawBody, text, tryParse } from '../http'

// ---------------------------------------------------------------- SMS
interface SmsDlr { id?: string; reference?: string; status?: string; at?: string; error?: string; from?: string; text?: string; event_id?: string }

/** Auth: hex HMAC of the RAW body in X-Signature, or `?token=<SMS_WEBHOOK_SECRET>` for aggregators that cannot sign. */
export async function processSms(req: Request): Promise<Response> {
  const raw = await rawBody(req)
  const env = getEnv()
  const token = new URL(req.url).searchParams.get('token') ?? ''
  const ok = (await verifyHexHmac(env.SMS_WEBHOOK_SECRET, raw, req.headers.get('x-signature'))) || (!!env.SMS_WEBHOOK_SECRET && safeEqual(token, env.SMS_WEBHOOK_SECRET))
  if (!ok) return text('forbidden', 401)
  const p = tryParse<SmsDlr>(raw)
  if (!p || typeof p !== 'object') return fail(400, 'invalid JSON body', { code: 'invalid_json' })
  registerCodHooks()
  const db = getDb()
  const inbound = !!(p.from && p.text)
  // inbound texts without any id from the aggregator are keyed by sender + time + text (a shared 'undefined:in' key would drop every one after the first)
  const eventKey = p.event_id ?? (inbound && !p.id ? `in:${await sha256Hex(`${p.from}|${p.at ?? ''}|${p.text}`)}` : `${p.id ?? p.reference}:${p.status ?? 'in'}`)
  await once(db, 'sms', eventKey, async () => {
    if (p.from && p.text) { // inbound reply: STOP opts out immediately
      const phone = normalizePkPhone(p.from)
      const res = phone ? await resolveCustomer(db, { phone, source: 'sms' }, { create: false }) : null
      const kw = parseOptKeyword(p.text)
      if (res && kw === 'stop') await recordConsent(db, res.customer.id, 'sms', 'opted_out', 'sms reply STOP')
      // STOP from a number we have no customer for: remember it, so a later import / sign-up of that number cannot message it
      else if (!res && phone && kw === 'stop') await suppress(db, 'phone', phone, 'opt_out')
      // START lifts that opt-out suppression again (the person asked to be subscribed)
      if (kw === 'start' && phone) await db.delete('suppression_list', { type: 'phone', value: phone, reason: 'opt_out' })
      if (res && kw === 'start') await recordConsent(db, res.customer.id, 'sms', 'opted_in', 'sms reply START', { explicit: true })
      // shared inbox: the text joins this customer's SMS conversation (one customer thread across channels). A keyword from a stranger creates no profile.
      if (phone) {
        const at = p.at && !Number.isNaN(new Date(p.at).getTime()) ? new Date(p.at) : new Date()
        await recordInboundMessage(db, { channel: 'sms', phone, text: clipInbound(p.text), externalId: `sms:${p.id ?? p.event_id ?? eventKey}`, at, countUnread: !kw, allowCreate: !kw, source: 'sms' })
      }
      return
    }
    const msg = (p.reference ? await one<MessageRow>(db, 'messages', { id: p.reference }) : null) ?? (p.id ? await findMessage(db, null, p.id) : null)
    if (!msg) return
    const s = (p.status ?? '').toLowerCase()
    const at = p.at ? new Date(p.at) : new Date()
    if (['delivered', 'delivrd'].includes(s)) await applyDeliveryEvent(env, db, msg, 'delivered', { at })
    else if (['failed', 'undelivered', 'rejected', 'expired'].includes(s)) await applyDeliveryEvent(env, db, msg, 'failed', { at, detail: { error: p.error } })
  })
  return text('ok')
}

// ---------------------------------------------------------------- Email: Resend (Svix signed)
interface ResendEvent { type: string; created_at: string; data: { email_id: string; bounce?: { type?: string }; from?: string; subject?: string; message_id?: string } }
const RESEND_MAP: Record<string, DeliveryEvent | undefined> = { 'email.delivered': 'delivered', 'email.opened': 'opened', 'email.clicked': 'clicked', 'email.complained': 'complained' }

/** Auth: Svix signature over `${svix-id}.${svix-timestamp}.${RAW body}` (RESEND_WEBHOOK_SECRET, whsec_...). */
export async function processResend(req: Request): Promise<Response> {
  const raw = await rawBody(req)
  const env = getEnv()
  const id = req.headers.get('svix-id')
  if (!(await verifySvix(env.RESEND_WEBHOOK_SECRET, raw, { id, timestamp: req.headers.get('svix-timestamp'), signature: req.headers.get('svix-signature') }))) return text('bad signature', 401)
  const ev = tryParse<ResendEvent>(raw)
  if (!ev?.type || !ev.data?.email_id) return fail(400, 'invalid event', { code: 'bad_request' })
  registerCodHooks()
  const db = getDb()
  await once(db, 'resend', id, async () => {
    if (ev.type === 'email.received') { // an inbound reply to our domain (needs Resend receiving enabled): shared inbox
      await storeInboundEmail(env.EMAIL_FROM_DOMAIN, db, { from: ev.data.from, subject: ev.data.subject, externalId: `email:${ev.data.message_id ?? ev.data.email_id}`, at: new Date(ev.created_at), body: () => fetchResendInboundBody(env.RESEND_API_KEY, ev.data.email_id) })
      return
    }
    const msg = await findMessage(db, null, ev.data.email_id)
    if (!msg) return
    const at = new Date(ev.created_at)
    if (ev.type === 'email.bounced') {
      if (ev.data.bounce?.type === 'Permanent' || !ev.data.bounce?.type) await applyDeliveryEvent(env, db, msg, 'bounced', { at }) // hard bounce: auto-suppress
      return
    }
    const t = RESEND_MAP[ev.type]
    if (t) await applyDeliveryEvent(env, db, msg, t, { at })
  })
  return text('ok')
}

// ---------------------------------------------------------------- Email: Amazon SES via SNS (?token=SES_WEBHOOK_TOKEN)
interface SnsEnvelope { Type: string; SubscribeURL?: string; Message?: string; MessageId?: string }

export async function processSes(req: Request): Promise<Response> {
  const env = getEnv()
  const token = new URL(req.url).searchParams.get('token') ?? ''
  if (!env.SES_WEBHOOK_TOKEN || !safeEqual(token, env.SES_WEBHOOK_TOKEN)) return text('forbidden', 401)
  const sns = tryParse<SnsEnvelope>(await rawBody(req))
  if (!sns?.Type) return fail(400, 'invalid SNS message', { code: 'bad_request' })
  if (sns.Type === 'SubscriptionConfirmation' && sns.SubscribeURL) {
    // SNS only ever sends amazonaws.com confirmation URLs; refuse anything else so this cannot be used as an open fetch
    const host = new URL(sns.SubscribeURL).hostname
    if (!/^sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?$/.test(host)) return text('bad subscribe url', 400)
    await fetch(sns.SubscribeURL, { cache: 'no-store', signal: AbortSignal.timeout(10_000) })
    return text('subscribed')
  }
  if (sns.Type !== 'Notification' || !sns.Message) return text('ignored')
  const n = tryParse<{ notificationType: string; mail: { messageId: string; timestamp?: string; commonHeaders?: { from?: string[]; subject?: string } }; bounce?: { bounceType: string }; complaint?: unknown; content?: string }>(sns.Message)
  if (!n?.mail?.messageId) return text('ignored')
  registerCodHooks()
  const db = getDb()
  await once(db, 'ses', sns.MessageId, async () => {
    if (n.notificationType === 'Received') { // inbound mail through an SES receipt rule with an SNS action: shared inbox
      const mime = n.content
      await storeInboundEmail(env.EMAIL_FROM_DOMAIN, db, { from: n.mail.commonHeaders?.from?.[0], subject: n.mail.commonHeaders?.subject, externalId: `email:${n.mail.messageId}`, at: n.mail.timestamp ? new Date(n.mail.timestamp) : new Date(), body: async () => (mime ? textFromMime(mime) : null) })
      return
    }
    const msg = await findMessage(db, null, n.mail.messageId)
    if (!msg) return
    if (n.notificationType === 'Delivery') await applyDeliveryEvent(env, db, msg, 'delivered')
    else if (n.notificationType === 'Bounce' && n.bounce?.bounceType === 'Permanent') await applyDeliveryEvent(env, db, msg, 'bounced')
    else if (n.notificationType === 'Complaint') await applyDeliveryEvent(env, db, msg, 'complained')
  })
  return text('ok')
}

// ---------------------------------------------------------------- Email: inbound replies -> shared inbox
/** Resend's webhook carries only the envelope (from, subject, ids); the body is fetched from the receiving API. Null when it cannot be read. */
async function fetchResendInboundBody(apiKey: string, emailId: string): Promise<string | null> {
  try {
    const res = await httpFetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}`, { headers: { Authorization: `Bearer ${apiKey}` } })
    if (!res.ok) return null
    const j = (await res.json()) as { text?: string | null; html?: string | null }
    return j.text ?? (j.html ? stripHtml(j.html) : null)
  } catch {
    return null
  }
}

async function storeInboundEmail(ownDomain: string, db: ReturnType<typeof getDb>, m: { from?: string; subject?: string; externalId: string; at: Date; body: () => Promise<string | null> }): Promise<void> {
  const from = parseAddress(m.from)
  if (!from.email) return
  if (ownDomain && from.email.endsWith(`@${ownDomain.toLowerCase()}`)) return // our own mail (a loop or a copy of what we sent)
  const text = clipInbound(stripQuotedReply((await m.body()) ?? '')) ?? clipInbound(m.subject) ?? '(no text)'
  await recordInboundMessage(db, { channel: 'email', email: from.email, name: from.name, text, subject: m.subject ?? null, externalId: m.externalId, at: Number.isNaN(m.at.getTime()) ? new Date() : m.at, source: 'email' })
}
