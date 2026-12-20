// Applies provider delivery / engagement events to messages (status only moves forward) and cross-cuts:
// customer engagement, outgoing webhooks, COD state machine, WhatsApp -> SMS fallback.
import type { Env, MessageRow } from '../types'
import { one, type Db } from '../db/rest'
import { STATUS_RANK, enqueueMessage, recordMessageEvent, releaseSlot } from './send'
import { EVENT } from './events'
import { emitOutgoing } from './webhooks-out'
import { applyEvent } from './cod-runner'
import { dispatchTriggers } from './triggers'
import { recordConsent } from './consent'
import { suppress } from './consent'

export type DeliveryEvent = 'sent' | 'delivered' | 'opened' | 'read' | 'clicked' | 'replied' | 'failed' | 'bounced' | 'complained' | 'unsubscribed' | 'button_reply'

const COLUMN: Partial<Record<DeliveryEvent, string>> = { delivered: 'delivered_at', opened: 'read_at', read: 'read_at', clicked: 'clicked_at', replied: 'replied_at', failed: 'failed_at', unsubscribed: 'opted_out_at' }

export async function findMessage(db: Db, provider: string | null, providerMessageId: string): Promise<MessageRow | null> {
  const where = provider ? { provider, provider_message_id: providerMessageId } : { provider_message_id: providerMessageId }
  return one<MessageRow>(db, 'messages', where)
}

export async function applyDeliveryEvent(env: Env, db: Db, msg: MessageRow, type: DeliveryEvent, opts: { at?: Date; detail?: Record<string, unknown>; errorCode?: number | string } = {}): Promise<void> {
  const at = (opts.at ?? new Date()).toISOString()
  // de-duplicate the same engagement event for the same message (opens/clicks can repeat; we keep the first timestamp)
  const col = COLUMN[type]
  const patch: Record<string, unknown> = {}
  if (col) {
    const cur = await one<Record<string, string | null>>(db, 'messages', { id: msg.id })
    if (!cur?.[col]) patch[col] = at
  }
  const next = type === 'read' || type === 'opened' ? 'read' : type === 'delivered' ? 'delivered' : type === 'failed' || type === 'bounced' ? 'failed' : null
  if (next && (STATUS_RANK[next] ?? 0) > (STATUS_RANK[msg.status] ?? 0)) patch.status = next
  if (type === 'delivered' && !patch.delivered_at) patch.delivered_at = patch.delivered_at ?? at
  if (type === 'bounced') { patch.failed_at = at; patch.status_reason = 'bounced' }
  if (Object.keys(patch).length) await db.update('messages', { id: msg.id }, patch)
  await db.insert('message_events', { message_id: msg.id, type, at, detail: opts.detail ?? {} })

  // customer-level effects
  if (msg.customer_id) {
    if (['opened', 'read', 'clicked', 'replied'].includes(type)) {
      const kind = type === 'read' ? 'opened' : type
      const c = await one<{ last_engagement: Record<string, Record<string, string>> }>(db, 'customers', { id: msg.customer_id })
      const eng = { ...(c?.last_engagement ?? {}) }
      eng[msg.channel] = { ...(eng[msg.channel] ?? {}), [`${kind}_at`]: at }
      await db.update('customers', { id: msg.customer_id }, { last_engagement: eng })
    }
    const eventName = ({ delivered: EVENT.messageDelivered, opened: EVENT.messageOpened, read: EVENT.messageOpened, clicked: EVENT.messageClicked, replied: EVENT.messageReplied, unsubscribed: EVENT.messageUnsubscribed } as Record<string, string>)[type]
    if (eventName && type !== 'delivered') {
      await recordMessageEvent(db, msg, eventName)
      await dispatchTriggers(env, db, { name: eventName, customerId: msg.customer_id, properties: { channel: msg.channel, campaign_id: msg.campaign_id, journey_id: msg.journey_id, message_id: msg.id }, eventKey: `${msg.id}:${type}` }, { strict: false })
    }
  }

  // COD confirmation state machine
  if (msg.order_id && msg.purpose_tag?.startsWith('cod_') && (type === 'delivered' || type === 'read')) await applyEvent(env, db, msg.order_id, { type: 'WA_DELIVERED' })

  // hard failures: remember the address, flag the profile, fall back to SMS
  if (type === 'failed' || type === 'bounced' || type === 'complained') {
    if (type !== 'failed' && msg.to_address) await suppress(db, 'email', msg.to_address.toLowerCase(), type === 'complained' ? 'complaint' : 'hard_bounce')
    if (type === 'complained' && msg.customer_id) await recordConsent(db, msg.customer_id, 'email', 'opted_out', 'spam complaint')
    if (type === 'failed' && msg.channel === 'whatsapp') {
      const permanent = ['131026', '131021', '1013'].includes(String(opts.errorCode ?? ''))
      if (permanent && msg.customer_id) await db.update('customers', { id: msg.customer_id }, { whatsapp_valid: false })
      if (msg.order_id && (msg.purpose_tag === 'cod_confirm' || msg.purpose_tag === 'cod_reminder')) await applyEvent(env, db, msg.order_id, { type: 'WA_FAILED', at: new Date() })
      const text = (msg.payload as { sms_fallback_text?: string }).sms_fallback_text
      // the failed WhatsApp message will never be delivered: give its frequency slot back so the SMS fallback is not blocked by the cap
      await releaseSlot(db, msg, null, msg.sent_at ? new Date(msg.sent_at) : new Date())
      if (msg.fallback_to_sms && text && !msg.fallback_of) {
        await enqueueMessage(env, db, { idempotencyKey: `${msg.idempotency_key}:sms-fallback`, customerId: msg.customer_id, channel: 'sms', purpose: msg.purpose, payload: { text }, campaignId: msg.campaign_id, campaignVersionId: msg.campaign_version_id, journeyId: msg.journey_id, journeyNodeKey: msg.journey_node_key, orderId: msg.order_id, fallbackOf: msg.id, applyFrequencyCap: msg.apply_frequency_cap, applyQuietHours: msg.apply_quiet_hours })
      }
    }
  }
  if (type === 'replied' || type === 'button_reply') await emitOutgoing(db, `message.${type}`, { message_id: msg.id, customer_id: msg.customer_id, campaign_id: msg.campaign_id, journey_id: msg.journey_id, order_id: msg.order_id, ...(opts.detail ?? {}) })
}
