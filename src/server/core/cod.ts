// COD order confirmation state machine (requirements: "COD order confirmation linked to the OMS").
//
//   COD order placed (Pending Orders in OMS)
//     -> within 2 minutes: WhatsApp template (order no., items, total, address) with Confirm / Cancel / Change address
//     -> answer is written back to the OMS as a tag + time-stamped note
//     -> no answer after 4 hours: ONE reminder on WhatsApp (if WhatsApp was not delivered: SMS with confirmation link instead)
//     -> no answer after 24 hours: tag "Unconfirmed" so the team can call
//   Prepaid orders skip confirmation and only get the order-confirmed message.
//   High COD risk customers are flagged on the order (and optionally offered a prepaid discount).
//
// This module is PURE: it maps (context, event) -> (new context, actions). core/cod-runner.ts executes the actions.

export type CodState =
  | 'pending_send' | 'awaiting_reply' | 'reminded' | 'awaiting_address'
  | 'confirmed' | 'cancelled' | 'address_change_requested' | 'unconfirmed'
  | 'closed' | 'skipped_prepaid'

export const OMS_TAGS = {
  confirmed: 'Customer confirmed',
  cancelled: 'Customer cancelled',
  addressChange: 'Address change requested',
  unconfirmed: 'Unconfirmed',
  highRisk: 'High COD Risk',
} as const

export interface CodOptions {
  sendDelaySeconds: number // first message goes out within 2 minutes (default 60s)
  reminderAfterHours: number // 4
  unconfirmedAfterHours: number // 24
  smsFallback: boolean
  offerPrepaidDiscount: boolean
}

export const DEFAULT_COD_OPTIONS: CodOptions = {
  sendDelaySeconds: 60,
  reminderAfterHours: 4,
  unconfirmedAfterHours: 24,
  smsFallback: true,
  offerPrepaidDiscount: false,
}

export interface CodContext {
  state: CodState
  placedAt: Date
  highRisk: boolean
  waDelivered: boolean
  firstSentAt: Date | null
  reminderSentAt: Date | null
  smsFallbackSentAt: Date | null
  newAddress: string | null
  cancelReason: string | null
  /** The team already acted in the OMS (approved / cancelled): customer replies no longer change anything. */
  locked: boolean
}

export function newContext(placedAt: Date): CodContext {
  return {
    state: 'pending_send', placedAt, highRisk: false, waDelivered: false, firstSentAt: null,
    reminderSentAt: null, smsFallbackSentAt: null, newAddress: null, cancelReason: null, locked: false,
  }
}

export type CodEvent =
  | { type: 'ORDER_PLACED'; paymentMethod: 'cod' | 'prepaid'; highRisk: boolean }
  | { type: 'WA_SENT'; at: Date }
  | { type: 'WA_DELIVERED' }
  | { type: 'WA_FAILED'; at: Date }
  | { type: 'REPLY_CONFIRM' }
  | { type: 'REPLY_CANCEL' }
  | { type: 'REPLY_CHANGE_ADDRESS' }
  | { type: 'REPLY_TEXT'; text: string }
  | { type: 'TICK'; now: Date }
  | { type: 'OMS_STAGE'; stage: string }

export type CodAction =
  | { type: 'send_confirmation_template'; delaySeconds: number }
  | { type: 'send_order_confirmed' }
  | { type: 'send_reminder' }
  | { type: 'send_sms_link' }
  | { type: 'send_thank_you' }
  | { type: 'send_cancel_ack'; askReason: boolean }
  | { type: 'ask_new_address' }
  | { type: 'send_address_ack'; address: string }
  | { type: 'send_prepaid_offer' }
  | { type: 'oms_tag'; tag: string }
  | { type: 'oms_note'; text: string }

export interface Transition {
  ctx: CodContext
  actions: CodAction[]
}

const OPEN: CodState[] = ['pending_send', 'awaiting_reply', 'reminded', 'awaiting_address']
const ANSWERABLE: CodState[] = [...OPEN, 'unconfirmed', 'confirmed', 'cancelled', 'address_change_requested']
const hours = (h: number) => h * 3_600_000

export function codTransition(ctx: CodContext, ev: CodEvent, opts: CodOptions = DEFAULT_COD_OPTIONS): Transition {
  const actions: CodAction[] = []
  let c: CodContext = { ...ctx }
  const note = (text: string) => actions.push({ type: 'oms_note', text })
  const tag = (t: string) => actions.push({ type: 'oms_tag', tag: t })
  const same = (): Transition => ({ ctx: c, actions })

  switch (ev.type) {
    case 'ORDER_PLACED': {
      if (c.state !== 'pending_send' || c.firstSentAt) return same() // already started (webhook redelivery)
      c.highRisk = ev.highRisk
      if (ev.paymentMethod === 'prepaid') {
        c.state = 'skipped_prepaid'
        actions.push({ type: 'send_order_confirmed' })
        note('Prepaid order: COD confirmation skipped, order-confirmed message sent.')
        return { ctx: c, actions }
      }
      if (ev.highRisk) {
        tag(OMS_TAGS.highRisk)
        note('Customer is in the High COD risk segment (2 or more refused/returned COD orders). Please review before approving.')
        if (opts.offerPrepaidDiscount) actions.push({ type: 'send_prepaid_offer' })
      }
      actions.push({ type: 'send_confirmation_template', delaySeconds: opts.sendDelaySeconds })
      return { ctx: c, actions }
    }

    case 'WA_SENT': {
      if (c.state === 'pending_send') {
        c.state = 'awaiting_reply'
        c.firstSentAt = ev.at
        note('COD confirmation sent on WhatsApp.')
      }
      return same()
    }

    case 'WA_DELIVERED': {
      c.waDelivered = true
      return same()
    }

    case 'WA_FAILED': {
      // WhatsApp not delivered (number not on WhatsApp, template rejected, ...): SMS with a confirmation link instead.
      if (!OPEN.includes(c.state) || c.smsFallbackSentAt) return same()
      if (c.state === 'pending_send') {
        c.state = 'awaiting_reply'
        c.firstSentAt = ev.at // timers run from the first attempt
      }
      note('WhatsApp not delivered.' + (opts.smsFallback ? ' Sending an SMS with a confirmation link instead.' : ''))
      if (opts.smsFallback) {
        c.smsFallbackSentAt = ev.at
        actions.push({ type: 'send_sms_link' })
      }
      return { ctx: c, actions }
    }

    case 'REPLY_CONFIRM': {
      if (c.locked || !ANSWERABLE.includes(c.state)) return same()
      if (c.state === 'confirmed') return same() // idempotent: button tapped twice
      const changed = c.state === 'cancelled' || c.state === 'address_change_requested'
      c.state = 'confirmed'
      tag(OMS_TAGS.confirmed)
      note(changed ? 'Customer changed their answer: confirmed the order.' : 'Customer confirmed the order on WhatsApp. Team can now press Approve.')
      actions.push({ type: 'send_thank_you' })
      return { ctx: c, actions }
    }

    case 'REPLY_CANCEL': {
      if (c.locked || !ANSWERABLE.includes(c.state)) return same()
      if (c.state === 'cancelled') return same()
      const changed = c.state === 'confirmed'
      c.state = 'cancelled'
      tag(OMS_TAGS.cancelled)
      note(changed ? 'Customer changed their answer: wants to cancel. Ready for the team to press Cancel.' : 'Customer cancelled on WhatsApp. Ready for the team to press Cancel.')
      actions.push({ type: 'send_cancel_ack', askReason: true })
      return { ctx: c, actions }
    }

    case 'REPLY_CHANGE_ADDRESS': {
      if (c.locked || !ANSWERABLE.includes(c.state)) return same()
      if (c.state === 'awaiting_address') return same()
      c.state = 'awaiting_address'
      note('Customer asked to change the delivery address; waiting for the new address.')
      actions.push({ type: 'ask_new_address' })
      return { ctx: c, actions }
    }

    case 'REPLY_TEXT': {
      const text = ev.text.trim()
      if (!text || c.locked) return same()
      if (c.state === 'awaiting_address') {
        c.state = 'address_change_requested'
        c.newAddress = text
        tag(OMS_TAGS.addressChange)
        note(`Customer requested a new delivery address: ${text}`)
        actions.push({ type: 'send_address_ack', address: text })
      } else if (c.state === 'cancelled' && !c.cancelReason) {
        c.cancelReason = text
        note(`Cancellation reason from customer: ${text}`)
      }
      return { ctx: c, actions }
    }

    case 'TICK': {
      if (!c.firstSentAt) {
        // the first send never happened (queue down?) - after the deadline hand over to the team
        if (c.state === 'pending_send' && ev.now.getTime() - c.placedAt.getTime() >= hours(opts.unconfirmedAfterHours)) {
          c.state = 'unconfirmed'
          tag(OMS_TAGS.unconfirmed)
          note('No confirmation could be requested within 24 hours. Please call the customer.')
        }
        return { ctx: c, actions }
      }
      const age = ev.now.getTime() - c.firstSentAt.getTime()
      if (OPEN.includes(c.state) && age >= hours(opts.unconfirmedAfterHours)) {
        c.state = 'unconfirmed'
        tag(OMS_TAGS.unconfirmed)
        note('No answer in 24 hours. Please call the customer to confirm.')
        return { ctx: c, actions }
      }
      if (c.state === 'awaiting_reply' && !c.reminderSentAt && age >= hours(opts.reminderAfterHours)) {
        c.state = 'reminded'
        c.reminderSentAt = ev.now
        if (!c.waDelivered && opts.smsFallback && !c.smsFallbackSentAt) {
          c.smsFallbackSentAt = ev.now
          note('No answer after 4 hours and WhatsApp not delivered: sent SMS with confirmation link.')
          actions.push({ type: 'send_sms_link' })
        } else {
          note('No answer after 4 hours: sent one WhatsApp reminder.')
          actions.push({ type: 'send_reminder' })
        }
      }
      return { ctx: c, actions }
    }

    case 'OMS_STAGE': {
      // The team moved the order in the OMS. Stop automation; keep the customer's answer for reporting.
      if (['approved', 'booked', 'dispatched', 'delivered', 'returned', 'cancelled', 'refused'].includes(ev.stage)) {
        c.locked = true
        if (OPEN.includes(c.state) || c.state === 'unconfirmed') c.state = 'closed'
      }
      return same()
    }
  }
}

/** Parse a WhatsApp button payload: "cod:<orderId>:confirm|cancel|change_address". */
export function parseCodPayload(payload: string | null | undefined): { orderId: string; answer: 'confirm' | 'cancel' | 'change_address' } | null {
  const m = /^cod:([^:]+):(confirm|cancel|change_address)$/.exec(payload ?? '')
  return m ? { orderId: m[1]!, answer: m[2] as 'confirm' | 'cancel' | 'change_address' } : null
}

export const codPayload = (orderId: string, answer: 'confirm' | 'cancel' | 'change_address') => `cod:${orderId}:${answer}`

export function answerToEvent(a: 'confirm' | 'cancel' | 'change_address'): CodEvent {
  return a === 'confirm' ? { type: 'REPLY_CONFIRM' } : a === 'cancel' ? { type: 'REPLY_CANCEL' } : { type: 'REPLY_CHANGE_ADDRESS' }
}

/** High COD risk = refused/returned >= N COD orders (default 2). */
export function isHighCodRisk(refused: number, returned: number, minBad = 2): boolean {
  return refused + returned >= minBad
}
