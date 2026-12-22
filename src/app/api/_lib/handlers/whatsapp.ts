// WhatsApp Cloud API webhook processing: delivery / read statuses, inbound replies, button replies, STOP opt-out, shared inbox.
import { one, type Db } from '@/server/db/rest'
import type { Env } from '@/server/types'
import { normalizePkPhone } from '@/server/lib/phone'
import { once } from '@/server/lib/webhook'
import { resolveCustomer } from '@/server/core/identity'
import { parseOptKeyword, recordConsent } from '@/server/core/consent'
import { applyDeliveryEvent, findMessage } from '@/server/core/messages'
import { handleCodReply } from '@/server/core/cod-runner'
import { enqueueMessage } from '@/server/core/send'
import { emitOutgoing } from '@/server/core/webhooks-out'

interface WaStatus { id: string; status: 'sent' | 'delivered' | 'read' | 'failed'; timestamp: string; recipient_id: string; errors?: Array<{ code: number; title?: string }> }
interface WaMessage {
  from: string; id: string; timestamp: string; type: string
  text?: { body: string }; button?: { payload: string; text: string }
  interactive?: { type: string; button_reply?: { id: string; title: string }; list_reply?: { id: string; title: string } }
  image?: { id: string; caption?: string }; document?: { id: string; filename?: string }; audio?: { id: string }
  context?: { id?: string }
}
interface WaValue { messages?: WaMessage[]; statuses?: WaStatus[]; contacts?: Array<{ profile?: { name?: string }; wa_id: string }> }
export interface WaPayload { entry?: Array<{ changes?: Array<{ field: string; value: WaValue }> }> }

/** Every status / message is processed exactly once (Meta redelivers); a throw rolls the marker back and the route answers 500 so Meta retries. */
export async function handleWhatsAppPayload(env: Env, db: Db, body: WaPayload): Promise<void> {
  for (const entry of body.entry ?? []) {
    for (const ch of entry.changes ?? []) {
      if (ch.field !== 'messages') continue
      for (const st of ch.value.statuses ?? []) await once(db, 'whatsapp-status', `${st.id}:${st.status}`, () => handleStatus(env, db, st))
      for (const m of ch.value.messages ?? []) await once(db, 'whatsapp-in', m.id, () => handleInbound(env, db, m, ch.value.contacts?.[0]?.profile?.name))
    }
  }
}

async function handleStatus(env: Env, db: Db, st: WaStatus): Promise<void> {
  const msg = await findMessage(db, null, st.id)
  if (!msg) return // not one of ours (e.g. sent by the chatbot from the same number)
  const at = new Date(Number(st.timestamp) * 1000)
  if (st.status === 'sent') return // we already recorded sent when the API accepted it
  if (st.status === 'failed') {
    await applyDeliveryEvent(env, db, msg, 'failed', { at, errorCode: st.errors?.[0]?.code, detail: { errors: st.errors ?? [] } })
    return
  }
  await applyDeliveryEvent(env, db, msg, st.status, { at })
}

async function handleInbound(env: Env, db: Db, m: WaMessage, profileName?: string): Promise<void> {
  const phone = normalizePkPhone(m.from)
  const text = m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? m.image?.caption ?? null
  const payload = m.button?.payload ?? m.interactive?.button_reply?.id ?? null
  const at = new Date(Number(m.timestamp) * 1000)

  const res = phone ? await resolveCustomer(db, { phone, name: profileName ?? null, chatbotId: m.from, source: 'whatsapp' }) : null
  const customerId = res?.customer.id ?? null
  if (customerId) await db.update('customers', { id: customerId }, { whatsapp_last_inbound_at: at.toISOString(), whatsapp_valid: true }) // opens the 24h service window

  // opt-out / opt-in keywords. STOP takes effect immediately.
  const kw = parseOptKeyword(text)
  if (customerId && kw === 'stop' && !payload) {
    await recordConsent(db, customerId, 'whatsapp', 'opted_out', 'whatsapp reply STOP', { at })
    await enqueueMessage(env, db, { idempotencyKey: `wa-stop-ack:${m.id}`, customerId, channel: 'whatsapp', purpose: 'transactional', payload: { kind: 'text', text: 'You have been unsubscribed from Mendeez marketing messages. Reply START to subscribe again. Order updates will still reach you.' }, applyFrequencyCap: false, applyQuietHours: false })
  } else if (customerId && kw === 'start' && !payload) {
    await recordConsent(db, customerId, 'whatsapp', 'opted_in', 'whatsapp reply START', { at, explicit: true })
  }

  // link the reply to the message it answers (campaign / journey attribution of replies)
  const replied = m.context?.id ? await findMessage(db, null, m.context.id) : null
  if (replied) await applyDeliveryEvent(env, db, replied, payload ? 'button_reply' : 'replied', { at, detail: { text, payload } }).then(() => payload ? applyDeliveryEvent(env, db, replied, 'replied', { at, detail: { text, payload } }) : undefined)

  // COD confirmation: button taps and the typed new address / cancellation reason
  const handledByCod = kw ? false : await handleCodReply(env, db, customerId, { buttonPayload: payload, text })

  // shared inbox (linked to the customer profile and order history)
  const convo = await upsertConversation(env, db, { customerId, phone: phone ?? m.from, campaignId: replied?.campaign_id ?? null, at })
  await db.insert('conversation_messages', {
    conversation_id: convo.id, direction: 'in', sender: 'customer', body: text, button_payload: payload, wa_message_id: m.id, message_id: replied?.id ?? null,
    media: m.image || m.document || m.audio ? { type: m.type, id: (m.image ?? m.document ?? m.audio)?.id } : null, created_at: at.toISOString(),
  }, { onConflict: 'wa_message_id', ignoreDuplicates: true })
  if (!handledByCod && !kw) await emitOutgoing(db, 'message.inbound', { customer_id: customerId, conversation_id: convo.id, text, payload })
}

async function upsertConversation(env: Env, db: Db, a: { customerId: string | null; phone: string; campaignId: string | null; at: Date }): Promise<{ id: string }> {
  const open = await db.select<{ id: string; unread: number; status: string }>('conversations', { where: { channel: 'whatsapp', external_id: a.phone, status: { neq: 'closed' } }, limit: 1 })
  if (open[0]) {
    await db.update('conversations', { id: open[0].id }, { last_message_at: a.at.toISOString(), last_inbound_at: a.at.toISOString(), unread: open[0].unread + 1, ...(a.customerId ? { customer_id: a.customerId } : {}) })
    return open[0]
  }
  const rows = await db.insert<{ id: string }>('conversations', {
    customer_id: a.customerId, wa_phone: a.phone, external_id: a.phone, channel: 'whatsapp', status: env.CHATBOT_FORWARD_URL ? 'bot' : 'open', campaign_id: a.campaignId,
    last_message_at: a.at.toISOString(), last_inbound_at: a.at.toISOString(), unread: 1,
  }).catch(() => [] as Array<{ id: string }>) // a concurrent webhook may have created it first (unique open conversation per channel + external_id)
  return rows[0] ?? (await one<{ id: string }>(db, 'conversations', { channel: 'whatsapp', external_id: a.phone, status: { neq: 'closed' } }))!
}
