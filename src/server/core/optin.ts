// Double opt-in for the public sign-up form. The form is authenticated only by the (public) site key, so a submitted phone / email is a CLAIM:
// nothing is recorded as consent, no journey starts and no discount code is issued until the owner of the address proves it by opening a
// signed link we send to that address. The link carries a purpose claim (typ 'optin'), the proof group (phone | email) and the exact address.
import type { Channel, CustomerRow, Env } from '../types'
import { one, type Db } from '../db/rest'
import { signToken, verifyToken } from '../lib/crypto'
import { getSetting } from '../lib/settings'
import { pktDayKey } from '../lib/time'
import { getConsent, recordConsent } from './consent'
import { enqueueMessage } from './send'
import { escapeHtml } from './render'
import { recordEvent, EVENT } from './events'
import { dispatchTriggers } from './triggers'
import { issueDiscountCode, type DiscountSpec } from './discount'

export const OPTIN_TTL_SECONDS = 48 * 3600
export type ProofGroup = 'phone' | 'email'
const GROUP_CHANNELS: Record<ProofGroup, Channel[]> = { phone: ['whatsapp', 'sms'], email: ['email'] }

export interface OptInToken { typ: 'optin'; c: string; g: ProofGroup; a: string; chs: Channel[]; src: string; camp: string | null }

export async function getSignupSettings(db: Db): Promise<{ double_opt_in: boolean }> {
  return getSetting(db, 'signup', { double_opt_in: true })
}

/**
 * Sends one confirmation per proof group (SMS to the phone, email to the email) for the channels the visitor ticked.
 * Only addresses ALREADY on the profile are used (an untrusted form never attaches a new address to an existing customer), a customer who
 * opted out is not messaged at all (they re-subscribe by replying START), and each customer/group gets at most one confirmation a day.
 */
export async function requestOptIn(env: Env, db: Db, customer: CustomerRow, a: { channels: Channel[]; source: string; campaignId: string | null; address: { phone: string | null; email: string | null } }): Promise<{ sent: ProofGroup[] }> {
  const sent: ProofGroup[] = []
  const day = pktDayKey(new Date())
  for (const group of ['phone', 'email'] as const) {
    const chs = a.channels.filter((ch) => GROUP_CHANNELS[group].includes(ch))
    const claimed = group === 'phone' ? a.address.phone : a.address.email
    const onProfile = group === 'phone' ? customer.phone_e164 : customer.email
    if (!chs.length || !claimed || !onProfile || claimed !== onProfile) continue
    const statuses = await Promise.all(chs.map((ch) => getConsent(db, customer.id, ch)))
    const open = chs.filter((_, i) => statuses[i] !== 'opted_out')
    if (!open.length) continue
    const token = await signToken(env.LINK_SIGNING_SECRET, { typ: 'optin', c: customer.id, g: group, a: onProfile, chs: open, src: a.source, camp: a.campaignId } satisfies OptInToken, OPTIN_TTL_SECONDS)
    const link = `${env.PUBLIC_BASE_URL.replace(/\/$/, '')}/api/v/${token}`
    const r = await enqueueMessage(env, db, {
      idempotencyKey: `optin:${customer.id}:${group}:${day}`, customerId: customer.id, channel: group === 'phone' ? 'sms' : 'email', purpose: 'transactional',
      purposeTag: 'optin_confirm', toAddress: onProfile, applyFrequencyCap: false, applyQuietHours: false,
      payload: group === 'phone'
        ? { text: `Mendeez: confirm your subscription to offers and updates: ${link} If this was not you, ignore this message.` }
        : { fromName: 'Mendeez', fromLocal: 'hello', subject: 'Confirm your subscription to Mendeez', html: `<p>Please confirm that you want offers and updates from Mendeez.</p><p><a href="${escapeHtml(link)}">Confirm my subscription</a></p><p>If this was not you, ignore this email.</p>` },
    })
    if (r.created) sent.push(group)
  }
  return { sent }
}

/** Validates the link token (purpose + shape). Does not change anything. */
export async function readOptInToken(env: Env, token: string): Promise<OptInToken | null> {
  const t = await verifyToken<Partial<OptInToken>>(env.LINK_SIGNING_SECRET, token)
  if (!t || t.typ !== 'optin' || typeof t.c !== 'string' || !t.c || typeof t.a !== 'string' || (t.g !== 'phone' && t.g !== 'email') || !Array.isArray(t.chs)) return null
  const chs = t.chs.filter((c): c is Channel => (GROUP_CHANNELS[t.g!] as string[]).includes(c as string))
  return chs.length ? { typ: 'optin', c: t.c, g: t.g, a: t.a, chs, src: typeof t.src === 'string' ? t.src.slice(0, 100) : 'web form', camp: typeof t.camp === 'string' ? t.camp : null } : null
}

/** The owner clicked the link: record the explicit consent (this one MAY re-subscribe after a STOP), then run the sign-up side effects. */
export async function confirmOptIn(env: Env, db: Db, t: OptInToken): Promise<'confirmed' | 'address_changed'> {
  let customer = await one<CustomerRow>(db, 'customers', { id: t.c })
  for (let hops = 0; customer?.merged_into && hops < 5; hops++) customer = await one<CustomerRow>(db, 'customers', { id: customer.merged_into })
  if (!customer) return 'address_changed'
  const current = t.g === 'phone' ? customer.phone_e164 : customer.email
  if (!current || current !== t.a) return 'address_changed' // the profile no longer owns the address that was verified
  for (const ch of t.chs) await recordConsent(db, customer.id, ch, 'opted_in', `${t.src} (confirmed)`, { explicit: true, detail: { campaign_id: t.camp, verified_via: t.g } })

  let code: string | null = null
  if (t.camp) {
    await db.insert('popup_events', { campaign_id: t.camp, customer_id: customer.id, type: 'signup' }).catch(() => undefined)
    const v = (await db.select<{ content: { discount?: DiscountSpec } }>('campaign_versions', { where: { campaign_id: t.camp }, limit: 1 }))[0]
    if (v?.content.discount) {
      // one code per customer + campaign, however many times the link is opened
      const prior = (await db.select<{ code: string }>('discount_codes', { where: { customer_id: customer.id, campaign_id: t.camp }, columns: 'code', limit: 1 }))[0]
      code = prior?.code ?? (await issueDiscountCode(env, db, v.content.discount, { customerId: customer.id, campaignId: t.camp })).code
    }
  }
  const key = `signup:${customer.id}:${t.camp ?? 'form'}`
  await recordEvent(db, { name: EVENT.signedUp, customerId: customer.id, source: 'tracking_script', properties: { source: t.src, campaign_id: t.camp, verified: true }, idempotencyKey: key })
  await dispatchTriggers(env, db, { name: EVENT.signedUp, customerId: customer.id, properties: { source: t.src, campaign_id: t.camp, discount_code: code }, eventKey: key }) // welcome journey
  return 'confirmed'
}
