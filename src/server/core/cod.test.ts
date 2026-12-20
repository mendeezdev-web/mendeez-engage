import { describe, expect, it } from 'vitest'
import { codPayload, codTransition, DEFAULT_COD_OPTIONS, isHighCodRisk, newContext, OMS_TAGS, parseCodPayload, type CodAction, type CodContext, type CodEvent } from './cod'

const T0 = new Date('2026-12-21T10:00:00Z')
const hrs = (h: number, from = T0) => new Date(from.getTime() + h * 3_600_000)

/** run a script of events through the machine, collecting actions */
function run(events: CodEvent[], start: CodContext = newContext(T0)) {
  let ctx = start
  const actions: CodAction[] = []
  for (const e of events) { const r = codTransition(ctx, e); ctx = r.ctx; actions.push(...r.actions) }
  return { ctx, actions }
}
const tags = (a: CodAction[]) => a.filter((x): x is Extract<CodAction, { type: 'oms_tag' }> => x.type === 'oms_tag').map((x) => x.tag)
const notes = (a: CodAction[]) => a.filter((x): x is Extract<CodAction, { type: 'oms_note' }> => x.type === 'oms_note').map((x) => x.text)
const has = (a: CodAction[], type: CodAction['type']) => a.some((x) => x.type === type)

const placed: CodEvent = { type: 'ORDER_PLACED', paymentMethod: 'cod', highRisk: false }
const sent: CodEvent = { type: 'WA_SENT', at: hrs(0.02) }

describe('COD confirmation: start', () => {
  it('sends the WhatsApp template within 2 minutes (delay <= 120s)', () => {
    const r = codTransition(newContext(T0), placed)
    const send = r.actions.find((a) => a.type === 'send_confirmation_template') as Extract<CodAction, { type: 'send_confirmation_template' }>
    expect(send).toBeTruthy()
    expect(send.delaySeconds).toBeLessThanOrEqual(120)
    expect(DEFAULT_COD_OPTIONS.sendDelaySeconds).toBeLessThanOrEqual(120)
    expect(r.ctx.state).toBe('pending_send')
  })
  it('moves to awaiting_reply once the template is sent', () => expect(run([placed, sent]).ctx.state).toBe('awaiting_reply'))
  it('prepaid orders skip confirmation and only get the order-confirmed message', () => {
    const r = run([{ type: 'ORDER_PLACED', paymentMethod: 'prepaid', highRisk: false }])
    expect(r.ctx.state).toBe('skipped_prepaid')
    expect(has(r.actions, 'send_order_confirmed')).toBe(true)
    expect(has(r.actions, 'send_confirmation_template')).toBe(false)
  })
  it('flags high-risk customers on the order in the OMS (tag + note)', () => {
    const r = run([{ type: 'ORDER_PLACED', paymentMethod: 'cod', highRisk: true }])
    expect(tags(r.actions)).toContain(OMS_TAGS.highRisk)
    expect(notes(r.actions).join(' ')).toMatch(/High COD risk/i)
    expect(has(r.actions, 'send_prepaid_offer')).toBe(false) // optional, off by default
  })
  it('optionally offers high-risk customers a discount to switch to prepaid', () => {
    const r = codTransition(newContext(T0), { type: 'ORDER_PLACED', paymentMethod: 'cod', highRisk: true }, { ...DEFAULT_COD_OPTIONS, offerPrepaidDiscount: true })
    expect(has(r.actions, 'send_prepaid_offer')).toBe(true)
  })
  it('ignores a redelivered ORDER_PLACED', () => {
    const r = run([placed, sent, placed])
    expect(r.actions.filter((a) => a.type === 'send_confirmation_template')).toHaveLength(1)
  })
})

describe('COD confirmation: customer answers -> OMS tag + note + reply', () => {
  it('Confirm -> "Customer confirmed" + thank-you', () => {
    const r = run([placed, sent, { type: 'REPLY_CONFIRM' }])
    expect(r.ctx.state).toBe('confirmed')
    expect(tags(r.actions)).toContain('Customer confirmed')
    expect(notes(r.actions).length).toBeGreaterThan(0)
    expect(has(r.actions, 'send_thank_you')).toBe(true)
  })
  it('Cancel -> "Customer cancelled" + acknowledgement that asks for an optional reason', () => {
    const r = run([placed, sent, { type: 'REPLY_CANCEL' }])
    expect(r.ctx.state).toBe('cancelled')
    expect(tags(r.actions)).toContain('Customer cancelled')
    expect(r.actions.find((a) => a.type === 'send_cancel_ack')).toMatchObject({ askReason: true })
  })
  it('records the cancellation reason as a note when the customer replies', () => {
    const r = run([placed, sent, { type: 'REPLY_CANCEL' }, { type: 'REPLY_TEXT', text: 'Ordered by mistake' }])
    expect(r.ctx.cancelReason).toBe('Ordered by mistake')
    expect(notes(r.actions).join(' ')).toContain('Ordered by mistake')
    // a second message does not overwrite the reason
    expect(codTransition(r.ctx, { type: 'REPLY_TEXT', text: 'other' }).ctx.cancelReason).toBe('Ordered by mistake')
  })
  it('Change address -> asks for it; the typed address -> "Address change requested" with the address + confirmation', () => {
    const a = run([placed, sent, { type: 'REPLY_CHANGE_ADDRESS' }])
    expect(a.ctx.state).toBe('awaiting_address')
    expect(has(a.actions, 'ask_new_address')).toBe(true)
    expect(tags(a.actions)).not.toContain('Address change requested') // not until the address arrives
    const b = codTransition(a.ctx, { type: 'REPLY_TEXT', text: 'House 12, Street 4, DHA Phase 5, Lahore' })
    expect(b.ctx.state).toBe('address_change_requested')
    expect(b.ctx.newAddress).toContain('DHA Phase 5')
    expect(tags(b.actions)).toEqual(['Address change requested'])
    expect(notes(b.actions)[0]).toContain('DHA Phase 5')
    expect(b.actions.find((x) => x.type === 'send_address_ack')).toMatchObject({ address: 'House 12, Street 4, DHA Phase 5, Lahore' })
  })
  it('tapping Confirm twice is idempotent (no duplicate tag)', () => {
    const r = run([placed, sent, { type: 'REPLY_CONFIRM' }, { type: 'REPLY_CONFIRM' }])
    expect(tags(r.actions)).toEqual(['Customer confirmed'])
  })
  it('the latest answer wins until the team acts', () => {
    expect(run([placed, sent, { type: 'REPLY_CONFIRM' }, { type: 'REPLY_CANCEL' }]).ctx.state).toBe('cancelled')
  })
  it('replies after the team acted in the OMS change nothing', () => {
    const r = run([placed, sent, { type: 'REPLY_CONFIRM' }, { type: 'OMS_STAGE', stage: 'approved' }, { type: 'REPLY_CANCEL' }])
    expect(r.ctx.state).toBe('confirmed')
    expect(r.ctx.locked).toBe(true)
  })
})

describe('COD confirmation: timers', () => {
  const afterSend = () => run([placed, sent]).ctx
  it('no reminder before 4 hours', () => expect(codTransition(afterSend(), { type: 'TICK', now: hrs(3.9) }).actions).toEqual([]))
  it('sends ONE WhatsApp reminder after 4 hours', () => {
    const delivered = codTransition(afterSend(), { type: 'WA_DELIVERED' }).ctx
    const r1 = codTransition(delivered, { type: 'TICK', now: hrs(4.1) })
    expect(has(r1.actions, 'send_reminder')).toBe(true)
    expect(r1.ctx.state).toBe('reminded')
    const r2 = codTransition(r1.ctx, { type: 'TICK', now: hrs(5) })
    expect(r2.actions).toEqual([]) // never a second reminder
  })
  it('if WhatsApp was not delivered, the 4h reminder is an SMS with a confirmation link instead', () => {
    const r = codTransition(afterSend(), { type: 'TICK', now: hrs(4.1) })
    expect(has(r.actions, 'send_sms_link')).toBe(true)
    expect(has(r.actions, 'send_reminder')).toBe(false)
    const delivered = codTransition(afterSend(), { type: 'WA_DELIVERED' }).ctx
    expect(has(codTransition(delivered, { type: 'TICK', now: hrs(4.1) }).actions, 'send_reminder')).toBe(true)
  })
  it('sends the SMS fallback link immediately when WhatsApp fails (number not on WhatsApp)', () => {
    const r = run([placed, { type: 'WA_FAILED', at: hrs(0.05) }])
    expect(has(r.actions, 'send_sms_link')).toBe(true)
    expect(r.ctx.state).toBe('awaiting_reply')
    // only once
    expect(codTransition(r.ctx, { type: 'WA_FAILED', at: hrs(0.1) }).actions).toEqual([])
  })
  it('no SMS fallback when it is switched off', () => {
    const r = codTransition(newContext(T0), { type: 'WA_FAILED', at: hrs(0.05) }, { ...DEFAULT_COD_OPTIONS, smsFallback: false })
    expect(has(r.actions, 'send_sms_link')).toBe(false)
  })
  it('marks the order Unconfirmed after 24 hours without an answer', () => {
    const r = codTransition(codTransition(afterSend(), { type: 'TICK', now: hrs(4.1) }).ctx, { type: 'TICK', now: hrs(24.1) })
    expect(r.ctx.state).toBe('unconfirmed')
    expect(tags(r.actions)).toEqual(['Unconfirmed'])
    expect(notes(r.actions)[0]).toMatch(/24 hours/)
  })
  it('does not mark Unconfirmed when the customer answered', () => {
    const c = run([placed, sent, { type: 'REPLY_CONFIRM' }]).ctx
    expect(codTransition(c, { type: 'TICK', now: hrs(30) }).actions).toEqual([])
  })
  it('a late answer after Unconfirmed is still accepted', () => {
    const late = run([placed, sent], afterSend())
    const un = codTransition(late.ctx, { type: 'TICK', now: hrs(25) }).ctx
    expect(codTransition(un, { type: 'REPLY_CONFIRM' }).ctx.state).toBe('confirmed')
  })
  it('hands over to the team when the first message was never sent', () => {
    const r = codTransition(newContext(T0), { type: 'TICK', now: hrs(25) })
    expect(r.ctx.state).toBe('unconfirmed')
  })
  it('team acting in the OMS before an answer closes the automation without tagging', () => {
    const r = codTransition(afterSend(), { type: 'OMS_STAGE', stage: 'cancelled' })
    expect(r.ctx.state).toBe('closed')
    expect(codTransition(r.ctx, { type: 'TICK', now: hrs(30) }).actions).toEqual([])
  })
})

describe('COD helpers', () => {
  it('round-trips button payloads', () => {
    expect(parseCodPayload(codPayload('o-1', 'change_address'))).toEqual({ orderId: 'o-1', answer: 'change_address' })
    expect(parseCodPayload('qr:other')).toBeNull()
    expect(parseCodPayload(null)).toBeNull()
  })
  it('high COD risk = refused/returned 2 or more COD orders', () => {
    expect(isHighCodRisk(1, 0)).toBe(false)
    expect(isHighCodRisk(1, 1)).toBe(true)
    expect(isHighCodRisk(2, 0)).toBe(true)
    expect(isHighCodRisk(0, 0)).toBe(false)
  })
})
