import { describe, expect, it } from 'vitest'
import { attributeOrder, DEFAULT_WINDOW, inWindow, revenueOf, roas, type Touch } from './attribution'

const day = 86_400_000
const orderAt = new Date('2026-12-20T12:00:00Z')
const order = { id: 'o1', placedAt: orderAt, total: 8500, subtotal: 7900 }
const touch = (over: Partial<Touch> & { ago: number }): Touch => ({
  messageId: 'm' + Math.random(), campaignId: 'c1', channel: 'whatsapp', type: 'click', at: new Date(orderAt.getTime() - over.ago), ...over,
})

describe('attribution windows (default 7-day click / 1-day view)', () => {
  it('counts an order within 7 days of a click', () => {
    expect(inWindow(touch({ ago: 6.9 * day }), orderAt, DEFAULT_WINDOW)).toBe(true)
    expect(inWindow(touch({ ago: 7.1 * day }), orderAt, DEFAULT_WINDOW)).toBe(false)
  })
  it('counts an order within 1 day of a view / read', () => {
    expect(inWindow(touch({ type: 'view', ago: 0.9 * day }), orderAt, DEFAULT_WINDOW)).toBe(true)
    expect(inWindow(touch({ type: 'view', ago: 1.1 * day }), orderAt, DEFAULT_WINDOW)).toBe(false)
  })
  it('ignores touches after the order', () => expect(inWindow(touch({ ago: -1000 }), orderAt, DEFAULT_WINDOW)).toBe(false))
  it('windows are changeable per campaign', () => {
    const wide = { clickDays: 14, viewDays: 3 }
    expect(inWindow(touch({ ago: 10 * day }), orderAt, wide)).toBe(true)
    expect(inWindow(touch({ type: 'view', ago: 2 * day }), orderAt, wide)).toBe(true)
  })
})

describe('attributeOrder', () => {
  it('returns null when nothing is in window', () => {
    expect(attributeOrder(order, [touch({ ago: 8 * day }), touch({ type: 'view', ago: 2 * day })])).toBeNull()
    expect(attributeOrder(order, [])).toBeNull()
  })
  it('credits the order total as revenue to the message', () => {
    const t = touch({ messageId: 'mA', ago: 2 * day })
    expect(attributeOrder(order, [t])).toMatchObject({ messageId: 'mA', revenue: 8500, touchType: 'click', campaignId: 'c1' })
  })
  it('a click beats a more recent view', () => {
    const click = touch({ messageId: 'click', ago: 5 * day })
    const view = touch({ messageId: 'view', type: 'view', ago: 0.2 * day })
    expect(attributeOrder(order, [view, click])?.messageId).toBe('click')
  })
  it('the most recent click wins among clicks', () => {
    const a = touch({ messageId: 'old', ago: 6 * day })
    const b = touch({ messageId: 'new', ago: 1 * day })
    expect(attributeOrder(order, [a, b])?.messageId).toBe('new')
  })
  it('uses each campaign\'s own window', () => {
    const t = touch({ messageId: 'x', ago: 10 * day, campaignId: 'long' })
    const win = (x: Touch) => (x.campaignId === 'long' ? { clickDays: 14, viewDays: 1 } : DEFAULT_WINDOW)
    expect(attributeOrder(order, [t], win)?.messageId).toBe('x')
    expect(attributeOrder(order, [{ ...t, campaignId: 'short' }], win)).toBeNull()
  })
  it('revenue field is configurable (total or subtotal)', () => {
    expect(revenueOf(order)).toBe(8500)
    expect(revenueOf(order, 'subtotal')).toBe(7900)
    expect(attributeOrder(order, [touch({ ago: day })], undefined, 'subtotal')?.revenue).toBe(7900)
  })
  it('keeps journey and version ids for reporting', () => {
    const r = attributeOrder(order, [touch({ ago: day, campaignId: null, journeyId: 'j1', campaignVersionId: 'vB' })])
    expect(r).toMatchObject({ journeyId: 'j1', campaignId: null, campaignVersionId: 'vB' })
  })
  it('computes return on spend', () => {
    expect(roas(8500, 1700)).toBe(5)
    expect(roas(100, 0)).toBeNull()
  })
})
