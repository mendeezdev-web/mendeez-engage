import { describe, expect, it } from 'vitest'
import { DEFAULT_RULES, evaluateGate, inQuietHours, quietHoursEnd, serviceWindowOpen, type GateInput } from './gate'

// 2026-12-21 is a Monday. Pakistan time = UTC+5.
const pkt = (h: number, m = 0, day = 21) => new Date(Date.UTC(2026, 11, day, h - 5, m))

const base = (over: Partial<GateInput> = {}): GateInput => ({
  now: pkt(14), channel: 'whatsapp', purpose: 'marketing', address: '+923001234567', consent: 'opted_in', suppressed: false, hasOrder: true,
  whatsappValid: true, sentToday: 0, sentThisWeek: 0, applyFrequencyCap: true, applyQuietHours: true, smartSend: false, lastMarketingAt: null, rules: DEFAULT_RULES, ...over,
})

describe('quiet hours 22:00-09:00 Pakistan time', () => {
  it.each([[22, 0, true], [23, 59, true], [0, 0, true], [8, 59, true], [9, 0, false], [14, 0, false], [21, 59, false]])('%i:%i -> %s', (h, m, expected) => {
    expect(inQuietHours(pkt(h, m), DEFAULT_RULES.quiet_hours)).toBe(expected)
  })
  it('ends at 09:00 the next morning', () => {
    expect(quietHoursEnd(pkt(23), DEFAULT_RULES.quiet_hours).toISOString()).toBe(pkt(9, 0, 22).toISOString())
    expect(quietHoursEnd(pkt(3), DEFAULT_RULES.quiet_hours).toISOString()).toBe(pkt(9, 0, 21).toISOString())
  })
  it('can be switched off', () => expect(inQuietHours(pkt(23), { ...DEFAULT_RULES.quiet_hours, enabled: false })).toBe(false))
})

describe('send gate: marketing', () => {
  it('allows an opted-in customer in daytime', () => expect(evaluateGate(base())).toEqual({ action: 'allow' }))
  it('blocks customers who never opted in or opted out', () => {
    expect(evaluateGate(base({ consent: 'unknown' }))).toEqual({ action: 'block', reason: 'not_opted_in' })
    expect(evaluateGate(base({ consent: null }))).toEqual({ action: 'block', reason: 'not_opted_in' })
    expect(evaluateGate(base({ consent: 'opted_out' }))).toEqual({ action: 'block', reason: 'opted_out' })
  })
  it('blocks suppressed addresses and missing addresses', () => {
    expect(evaluateGate(base({ suppressed: true }))).toEqual({ action: 'block', reason: 'suppressed' })
    expect(evaluateGate(base({ address: null }))).toEqual({ action: 'block', reason: 'no_address' })
  })
  it('blocks numbers known not to be on WhatsApp (SMS fallback takes over)', () => {
    expect(evaluateGate(base({ whatsappValid: false }))).toEqual({ action: 'block', reason: 'whatsapp_unavailable' })
    expect(evaluateGate(base({ whatsappValid: false, channel: 'sms' }))).toEqual({ action: 'allow' })
  })
  it('enforces the frequency cap: 1 per day and 3 per week across channels', () => {
    expect(evaluateGate(base({ sentToday: 1 }))).toEqual({ action: 'block', reason: 'frequency_cap' })
    expect(evaluateGate(base({ sentThisWeek: 3 }))).toEqual({ action: 'block', reason: 'frequency_cap' })
    expect(evaluateGate(base({ sentToday: 0, sentThisWeek: 2 }))).toEqual({ action: 'allow' })
  })
  it('the cap is adjustable and can be switched off per campaign', () => {
    const rules = { ...DEFAULT_RULES, frequency_cap: { per_day: 2, per_week: 5 } }
    expect(evaluateGate(base({ rules, sentToday: 1 }))).toEqual({ action: 'allow' })
    expect(evaluateGate(base({ sentToday: 5, sentThisWeek: 9, applyFrequencyCap: false }))).toEqual({ action: 'allow' })
  })
  it('defers (does not drop) during quiet hours, until 09:00', () => {
    const d = evaluateGate(base({ now: pkt(23, 30) }))
    expect(d).toMatchObject({ action: 'defer', reason: 'quiet_hours' })
    expect((d as { until: Date }).until.toISOString()).toBe(pkt(9, 0, 22).toISOString())
    expect(evaluateGate(base({ now: pkt(23, 30), applyQuietHours: false }))).toEqual({ action: 'allow' })
  })
  it('Smart Send skips customers who got a marketing message recently', () => {
    const recent = new Date(pkt(14).getTime() - 3_600_000 * 5)
    const old = new Date(pkt(14).getTime() - 3_600_000 * 72)
    expect(evaluateGate(base({ smartSend: true, lastMarketingAt: recent }))).toEqual({ action: 'block', reason: 'smart_send' })
    expect(evaluateGate(base({ smartSend: true, lastMarketingAt: old }))).toEqual({ action: 'allow' })
    expect(evaluateGate(base({ smartSend: false, lastMarketingAt: recent }))).toEqual({ action: 'allow' })
  })
})

describe('send gate: transactional (order updates)', () => {
  const tx = (over: Partial<GateInput> = {}) => base({ purpose: 'transactional', ...over })
  it('goes to every customer with an order, regardless of consent, caps and quiet hours', () => {
    expect(evaluateGate(tx({ consent: 'unknown', sentToday: 9, sentThisWeek: 99, now: pkt(23) }))).toEqual({ action: 'allow' })
    expect(evaluateGate(tx({ consent: 'opted_out' }))).toEqual({ action: 'allow' })
  })
  it('does not go to customers without an order', () => expect(evaluateGate(tx({ hasOrder: false }))).toEqual({ action: 'block', reason: 'no_order' }))
  it('still never messages the suppression list', () => expect(evaluateGate(tx({ suppressed: true }))).toEqual({ action: 'block', reason: 'suppressed' }))
})

describe('WhatsApp 24-hour service window', () => {
  const now = pkt(12)
  it('is open within 24h of the last inbound message', () => expect(serviceWindowOpen(new Date(now.getTime() - 23 * 3_600_000), now)).toBe(true))
  it('is closed after 24h or with no inbound message', () => {
    expect(serviceWindowOpen(new Date(now.getTime() - 25 * 3_600_000), now)).toBe(false)
    expect(serviceWindowOpen(null, now)).toBe(false)
  })
})
