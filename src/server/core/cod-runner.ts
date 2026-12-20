// Executes the COD state machine: persists state (optimistic locking), enqueues WhatsApp / SMS messages and writes
// tags + time-stamped notes back to the OMS (via the durable outbox).
import type { CustomerRow, Env, MessageRow } from '../types'
import { one, type Db } from '../db/rest'
import { getSetting } from '../lib/settings'
import { signToken } from '../lib/crypto'
import { formatPkPhone } from '../lib/phone'
import { enqueueMessage, hooks } from './send'
import { queueOmsWriteback } from './oms'
import { emitOutgoing } from './webhooks-out'
import {
  answerToEvent, codPayload, codTransition, DEFAULT_COD_OPTIONS, isHighCodRisk, parseCodPayload,
  type CodAction, type CodContext, type CodEvent, type CodOptions, type CodState,
} from './cod'

interface CodRow {
  id: string; order_id: string; customer_id: string | null; state: CodState; high_risk: boolean; placed_at: string
  first_sent_at: string | null; reminder_sent_at: string | null; sms_fallback_sent_at: string | null
  new_address: string | null; cancel_reason: string | null; wa_delivered: boolean; locked: boolean; version: number
}
interface OrderRow {
  id: string; order_number: string | null; shopify_order_id: string | null; customer_id: string | null; payment_method: 'cod' | 'prepaid'; source: string
  total: number; shipping_address: Record<string, unknown>; city: string | null; placed_at: string; tracking_url: string | null; courier: string | null
}

export interface CodSettings extends CodOptions {
  high_risk_min_bad_orders: number
  prepaid_discount_percent: number
  template_confirm: string
  template_reminder: string
  template_order_confirmed: string
  template_prepaid_offer: string
  template_language: string
}

export const DEFAULT_COD_SETTINGS: CodSettings = {
  ...DEFAULT_COD_OPTIONS, high_risk_min_bad_orders: 2, prepaid_discount_percent: 5,
  template_confirm: 'cod_order_confirmation', template_reminder: 'cod_order_reminder',
  template_order_confirmed: 'order_confirmed', template_prepaid_offer: 'cod_prepaid_offer', template_language: 'en',
}

type RawCod = { send_delay_seconds?: number; reminder_after_hours?: number; unconfirmed_after_hours?: number; sms_fallback?: boolean; offer_prepaid_discount_to_high_risk?: boolean } & Partial<CodSettings>

export async function codSettings(db: Db): Promise<CodSettings> {
  const raw = await getSetting<RawCod>(db, 'cod', {})
  return {
    ...DEFAULT_COD_SETTINGS, ...raw,
    sendDelaySeconds: raw.send_delay_seconds ?? DEFAULT_COD_SETTINGS.sendDelaySeconds,
    reminderAfterHours: raw.reminder_after_hours ?? DEFAULT_COD_SETTINGS.reminderAfterHours,
    unconfirmedAfterHours: raw.unconfirmed_after_hours ?? DEFAULT_COD_SETTINGS.unconfirmedAfterHours,
    smsFallback: raw.sms_fallback ?? DEFAULT_COD_SETTINGS.smsFallback,
    offerPrepaidDiscount: raw.offer_prepaid_discount_to_high_risk ?? DEFAULT_COD_SETTINGS.offerPrepaidDiscount,
  }
}

const toCtx = (r: CodRow): CodContext => ({
  state: r.state, placedAt: new Date(r.placed_at), highRisk: r.high_risk, waDelivered: r.wa_delivered,
  firstSentAt: r.first_sent_at ? new Date(r.first_sent_at) : null, reminderSentAt: r.reminder_sent_at ? new Date(r.reminder_sent_at) : null,
  smsFallbackSentAt: r.sms_fallback_sent_at ? new Date(r.sms_fallback_sent_at) : null, newAddress: r.new_address, cancelReason: r.cancel_reason, locked: r.locked,
})
const iso = (d: Date | null) => (d ? d.toISOString() : null)

/**
 * Entry point from the Shopify orders/create webhook. Safe to call any number of times (webhook redelivery, retry after a failure):
 * the row insert is idempotent and ORDER_PLACED is a no-op once the flow has really started, but while the row is still
 * `pending_send` the actions are (re-)issued - every action has an idempotency key, so nothing is ever sent twice.
 */
export async function startCodFlow(env: Env, db: Db, orderId: string): Promise<void> {
  const order = await one<OrderRow>(db, 'orders', { id: orderId })
  if (!order || order.source === 'in-store') return
  const customer = order.customer_id ? await one<CustomerRow>(db, 'customers', { id: order.customer_id }) : null
  const s = await codSettings(db)
  await db.insert<CodRow>('cod_confirmations', { order_id: order.id, customer_id: order.customer_id, placed_at: order.placed_at }, { onConflict: 'order_id', ignoreDuplicates: true })
  const row = await one<CodRow>(db, 'cod_confirmations', { order_id: order.id })
  if (!row || row.state !== 'pending_send' || row.first_sent_at) return // the flow already moved on: its actions were applied
  const highRisk = customer ? isHighCodRisk(customer.cod_refused, customer.cod_returned, s.high_risk_min_bad_orders) : false
  if (highRisk) await db.update('orders', { id: order.id }, { cod_risk_flag: true })
  await applyEvent(env, db, order.id, { type: 'ORDER_PLACED', paymentMethod: order.payment_method, highRisk })
}

/**
 * Load -> transition -> EXECUTE actions (idempotency-keyed) -> save (optimistic lock). Executing first means a crash or DB error
 * between the two steps leaves the old state in place, so the same event / the next TICK re-issues the (idempotent) actions instead of
 * losing them. A lost optimistic-lock race re-runs on fresh state; after 3 lost races it throws so the caller (webhook) is retried.
 */
export async function applyEvent(env: Env, db: Db, orderId: string, ev: CodEvent, attempt = 0): Promise<CodAction[]> {
  if (!orderId || typeof orderId !== 'string') throw new Error('cod: applyEvent needs an order id') // never fall through to an unfiltered select
  const row = await one<CodRow>(db, 'cod_confirmations', { order_id: orderId })
  if (!row) return []
  const s = await codSettings(db)
  const before = toCtx(row)
  const { ctx, actions: planned } = codTransition(before, ev, s)
  const actions = await reconcileWithWhatsAppStatus(db, row, planned)
  const nextVersion = row.version + 1
  // ORDER_PLACED actions keep one key across re-deliveries (the row stays pending_send until WhatsApp reports "sent"); every other event is one occurrence per version
  const keyBase = ev.type === 'ORDER_PLACED' ? `${row.id}:placed` : `${row.id}:v${nextVersion}`
  await executeActions(env, db, row, keyBase, nextVersion, actions)
  const patch = {
    state: ctx.state, high_risk: ctx.highRisk, wa_delivered: ctx.waDelivered, first_sent_at: iso(ctx.firstSentAt), reminder_sent_at: iso(ctx.reminderSentAt),
    sms_fallback_sent_at: iso(ctx.smsFallbackSentAt), new_address: ctx.newAddress, cancel_reason: ctx.cancelReason, locked: ctx.locked,
    last_reply_at: ev.type.startsWith('REPLY') ? new Date().toISOString() : undefined, version: nextVersion,
  }
  const saved = await db.update<CodRow>('cod_confirmations', { id: row.id, version: row.version }, patch)
  if (!saved.length) {
    if (attempt < 2) return applyEvent(env, db, orderId, ev, attempt + 1) // concurrent update: redo on fresh state
    throw new Error(`cod: concurrent update of order ${orderId} (event ${ev.type})`)
  }
  if (ctx.state !== before.state) await emitOutgoing(db, 'cod.state_changed', { order_id: orderId, from: before.state, to: ctx.state }).catch((e) => console.error('cod.state_changed webhook failed', e instanceof Error ? e.message : e))
  return actions
}

/**
 * The pure state machine does not know whether WhatsApp can reach this customer. When the profile is already flagged as not on WhatsApp the
 * reminder would be blocked by the send gate, so it is not planned (the SMS link already went out via WA_FAILED) and the OMS note says what
 * really happened instead of claiming a reminder was sent.
 */
async function reconcileWithWhatsAppStatus(db: Db, row: CodRow, actions: CodAction[]): Promise<CodAction[]> {
  if (!actions.some((a) => a.type === 'send_reminder') || !row.customer_id) return actions
  const customer = await one<Pick<CustomerRow, 'whatsapp_valid'>>(db, 'customers', { id: row.customer_id })
  if (customer?.whatsapp_valid !== false) return actions
  return actions.filter((a) => a.type !== 'send_reminder').map((a) => (a.type === 'oms_note' && /sent one WhatsApp reminder/.test(a.text)
    ? { ...a, text: 'No answer after 4 hours: this number is not on WhatsApp, so no WhatsApp reminder was sent (the SMS confirmation link was already sent). Please call the customer if it stays unanswered.' }
    : a))
}

async function executeActions(env: Env, db: Db, row: CodRow, keyBase: string, version: number, actions: CodAction[]): Promise<void> {
  if (!actions.length) return
  const order = await one<OrderRow>(db, 'orders', { id: row.order_id })
  if (!order) return
  const customer = order.customer_id ? await one<CustomerRow>(db, 'customers', { id: order.customer_id }) : null
  const s = await codSettings(db)
  const orderRef = order.order_number ?? order.shopify_order_id ?? order.id
  const items = await db.select<{ title: string | null; quantity: number }>('order_items', { where: { order_id: order.id }, columns: 'title,quantity' })
  const itemText = items.map((i) => `${i.quantity} x ${i.title ?? 'item'}`).join(', ') || 'your items'
  const address = formatAddress(order.shipping_address, order.city)
  const total = `Rs ${Math.round(order.total).toLocaleString('en-US')}`
  const name = (customer?.name ?? '').split(' ')[0] || 'there'
  const num = order.order_number ?? ''
  const base = { customerId: order.customer_id, channel: 'whatsapp' as const, purpose: 'transactional' as const, orderId: order.id, applyFrequencyCap: false, applyQuietHours: false }
  const template = (name_: string, bodyParams: string[], payloads?: string[]) => ({
    kind: 'template', waCategory: 'utility', template: { name: name_, language: s.template_language, bodyParams, ...(payloads ? { quickReplyPayloads: payloads } : {}) },
  })
  const buttons = [codPayload(order.id, 'confirm'), codPayload(order.id, 'cancel'), codPayload(order.id, 'change_address')]
  const text = async (key: string, body: string, tag: string) => {
    await enqueueMessage(env, db, { ...base, idempotencyKey: `cod:${order.id}:${key}`, purposeTag: tag, payload: { kind: 'text', text: body, sms_fallback_text: body }, fallbackToSms: true })
  }
  let n = 0
  for (const a of actions) {
    n++
    switch (a.type) {
      case 'send_confirmation_template':
        await enqueueMessage(env, db, {
          ...base, idempotencyKey: `cod:${order.id}:confirm`, purposeTag: 'cod_confirm', notBefore: new Date(Date.now() + a.delaySeconds * 1000),
          payload: template(s.template_confirm, [name, num, itemText, total, address], buttons),
        })
        break
      case 'send_reminder':
        await enqueueMessage(env, db, { ...base, idempotencyKey: `cod:${order.id}:reminder`, purposeTag: 'cod_reminder', payload: template(s.template_reminder, [name, num, total], buttons) })
        break
      case 'send_sms_link': {
        const token = await signToken(env.LINK_SIGNING_SECRET, { typ: 'cod', o: order.id }, 7 * 86_400)
        const link = `${env.PUBLIC_BASE_URL.replace(/\/$/, '')}/api/c/${token}`
        await enqueueMessage(env, db, { ...base, channel: 'sms', idempotencyKey: `cod:${order.id}:sms`, purposeTag: 'cod_sms_link', payload: { text: `Mendeez: please confirm your COD order ${num} (${total}): ${link}` } })
        break
      }
      case 'send_order_confirmed':
        await enqueueMessage(env, db, {
          ...base, idempotencyKey: `cod:${order.id}:order-confirmed`, purposeTag: 'order_confirmed', fallbackToSms: true,
          payload: { ...template(s.template_order_confirmed, [name, num, itemText, total]), sms_fallback_text: `Mendeez: thank you ${name}! Your order ${num} (${total}) is confirmed.` },
        })
        break
      case 'send_prepaid_offer':
        await enqueueMessage(env, db, {
          ...base, idempotencyKey: `cod:${order.id}:prepaid-offer`, purposeTag: 'cod_prepaid_offer',
          payload: { ...template(s.template_prepaid_offer, [name, num, '{{discount_code}}', String(s.prepaid_discount_percent)]), discount: { type: 'percentage', value: s.prepaid_discount_percent, expiryDays: 2 } },
        })
        break
      case 'send_thank_you': await text('thanks', `Thank you ${name}! Your order ${num} is confirmed. We will dispatch it soon.`, 'cod_thanks'); break
      case 'send_cancel_ack': await text('cancel-ack', `We have noted the cancellation of order ${num}.${a.askReason ? ' If you like, tell us why so we can improve.' : ''}`, 'cod_cancel_ack'); break
      case 'ask_new_address': await text('ask-address', `Sure. Please reply with your full new delivery address for order ${num}.`, 'cod_ask_address'); break
      case 'send_address_ack': await text(`address-ack-${version}`, `Thank you. We have noted your new address: ${a.address}. Our team will confirm it shortly.`, 'cod_address_ack'); break
      case 'oms_tag': await queueOmsWriteback(db, order.id, orderRef, { tag: a.tag }, `${keyBase}:${n}:tag`); break
      case 'oms_note': await queueOmsWriteback(db, order.id, orderRef, { note: a.text }, `${keyBase}:${n}:note`); break
    }
  }
}

export function formatAddress(addr: Record<string, unknown> | null, city: string | null): string {
  const a = addr ?? {}
  const parts = [a.address1, a.address2, a.city ?? city].filter((x): x is string => typeof x === 'string' && x.trim() !== '')
  return parts.join(', ') || (city ?? 'the address on your order')
}

// ---------------------------------------------------------------- inbound replies / timers / OMS stage
export interface InboundReply { buttonPayload?: string | null; text?: string | null }

/** Returns true when the reply belonged to a COD confirmation (so it should not open an inbox ticket on its own). */
export async function handleCodReply(env: Env, db: Db, customerId: string | null, reply: InboundReply): Promise<boolean> {
  const parsed = parseCodPayload(reply.buttonPayload)
  if (parsed) { await applyEvent(env, db, parsed.orderId, answerToEvent(parsed.answer)); return true }
  if (!customerId || !reply.text) return false
  const open = await db.select<CodRow>('cod_confirmations', { where: { customer_id: customerId, state: { in: ['awaiting_address', 'cancelled'] }, locked: false }, order: ['placed_at', 'desc'], limit: 3 })
  const target = open.find((r) => r.state === 'awaiting_address') ?? open.find((r) => r.state === 'cancelled' && !r.cancel_reason)
  if (!target) return false
  await applyEvent(env, db, target.order_id, { type: 'REPLY_TEXT', text: reply.text })
  return true
}

/** Cron (every minute): reminders after 4h, Unconfirmed after 24h. */
export async function runCodTimers(env: Env, db: Db): Promise<number> {
  const rows = await db.select<CodRow>('cod_confirmations', {
    where: { state: { in: ['pending_send', 'awaiting_reply', 'reminded', 'awaiting_address'] }, placed_at: { gte: new Date(Date.now() - 4 * 86_400_000).toISOString() } }, limit: 500,
  })
  const now = new Date()
  for (const r of rows) {
    // one order failing (DB blip) must not stop the others; the next minute's tick re-issues whatever was lost
    try { await applyEvent(env, db, r.order_id, { type: 'TICK', now }) } catch (e) { console.error('cod tick failed', r.order_id, e instanceof Error ? e.message : e) }
  }
  return rows.length
}

export const onOmsStageChanged = (env: Env, db: Db, orderId: string, stage: string) => applyEvent(env, db, orderId, { type: 'OMS_STAGE', stage })

/** Register send hooks so message results drive the state machine. */
export function registerCodHooks(): void {
  hooks.onSent = async (_env: Env, db: Db, msg: MessageRow) => {
    if (msg.purpose_tag === 'cod_confirm' && msg.order_id) await applyEvent(_env, db, msg.order_id, { type: 'WA_SENT', at: new Date() })
  }
  hooks.onFailed = async (env: Env, db: Db, msg: MessageRow) => {
    if ((msg.purpose_tag === 'cod_confirm' || msg.purpose_tag === 'cod_reminder') && msg.order_id) await applyEvent(env, db, msg.order_id, { type: 'WA_FAILED', at: new Date() })
  }
}

export { formatPkPhone }
