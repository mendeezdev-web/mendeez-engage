import { describe, expect, it } from 'vitest'
import { evaluateGroup, type CustomerFacts } from '../core/segments'
import { ATTRS, attr, ev, newAttrRule } from '@/features/audience/rules'
import type { Rule } from '@/features/audience/rules'
import { RuleError, SUPPORTED_ATTRS, fromStoredRules, referencedSegmentIds, storedRules, toEngineRules, uiRulesSchema, type UiRule } from './audience-rules'

const ui = (...r: Rule[]) => r as UiRule[]
const or = (r: Rule): Rule => ({ ...r, join: 'or' })
const NOW = new Date('2026-12-20T10:00:00Z')
const facts = (attrs: Record<string, unknown>, events: CustomerFacts['events'] = {}): CustomerFacts => ({ attrs, events, purchases: [], segments: new Set() })
const hit = (rules: Rule[], f: CustomerFacts) => evaluateGroup(toEngineRules(ui(...rules)), f, NOW)

describe('toEngineRules', () => {
  it('every attribute the builder offers translates, with every condition it offers', () => {
    for (const a of ATTRS) expect(SUPPORTED_ATTRS, a.key).toContain(a.key)
    for (const a of ATTRS) {
      const base = newAttrRule(a.key)
      expect(() => toEngineRules(ui(base)), a.key).not.toThrow()
    }
  })

  it('binds AND tighter than OR, like the builder', () => {
    // Lahore AND 2+ orders OR female  ==  (Lahore AND 2+) OR female
    const rules = [attr('city', 'is', 'Lahore'), attr('total_orders', '>=', '2'), or(attr('gender', 'is', 'female'))]
    expect(hit(rules, facts({ city: 'Karachi', gender: 'female', total_orders: 0 }))).toBe(true)
    expect(hit(rules, facts({ city: 'Lahore', gender: 'male', total_orders: 3 }))).toBe(true)
    expect(hit(rules, facts({ city: 'Lahore', gender: 'male', total_orders: 1 }))).toBe(false)
  })

  it('numbers, between, booleans, existence and "days" attributes', () => {
    expect(hit([attr('total_spent', 'between', '1000', '5000')], facts({ total_spent: 5000 }))).toBe(true)
    expect(hit([attr('total_spent', 'between', '5000', '1000')], facts({ total_spent: 999 }))).toBe(false)
    expect(hit([attr('optin_whatsapp', 'is', 'yes')], facts({ consent_whatsapp: true }))).toBe(true)
    expect(hit([attr('optin_sms', 'is', 'no')], facts({ consent_sms: false }))).toBe(true)
    expect(hit([attr('email', 'not_exists')], facts({ email: null }))).toBe(true)
    expect(hit([attr('last_order', 'older', '60')], facts({ last_order_at: '2026-09-01T00:00:00Z' }))).toBe(true)
    expect(hit([attr('last_order', 'within', '60')], facts({ last_order_at: '2026-09-01T00:00:00Z' }))).toBe(false)
    expect(hit([attr('first_order', 'never')], facts({ first_order_at: null }))).toBe(true)
    expect(hit([attr('city', 'is_not', 'Lahore')], facts({ city: 'Karachi' }))).toBe(true)
  })

  it('spend rank: top 10% means percentile >= 0.9 (as the ready-made VIP segment)', () => {
    expect(hit([attr('spend_rank', '<=', '10')], facts({ spent_percentile: 0.93 }))).toBe(true)
    expect(hit([attr('spend_rank', '<=', '10')], facts({ spent_percentile: 0.5 }))).toBe(false)
  })

  it('event rules: dates, property filters and "at least N times"', () => {
    const e = (daysAgo: number, properties: Record<string, unknown> = {}) => ({ at: new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString(), properties })
    const f = facts({}, { 'Complete Order': [e(3, { payment_method: 'COD' }), e(40, { payment_method: 'Prepaid' })] })
    expect(hit([ev('did', 'Complete Order', { kind: 'within', n: 7 })], f)).toBe(true)
    expect(hit([ev('didnt', 'Complete Order', { kind: 'within', n: 2 })], f)).toBe(true)
    expect(hit([ev('did', 'Complete Order', { kind: 'any' }, [{ prop: 'payment_method', op: 'is', value: 'cod' }])], f)).toBe(true)
    expect(hit([ev('did', 'Complete Order', { kind: 'any' }, [{ prop: 'payment_method', op: 'is not', value: 'COD' }])], f)).toBe(true)
    const twice = ev('did', 'Complete Order', { kind: 'within', n: 7 })
    twice.occurred = { op: '>=', n: 2 }
    expect(hit([twice], f)).toBe(false)
    expect(hit([ev('did', 'Complete Order', { kind: 'between', from: '2026-12-01', to: '2026-12-31' })], f)).toBe(true)
    expect(hit([ev('did', 'Complete Order', { kind: 'before', date: '2026-11-15' })], f)).toBe(true)
  })

  it('refuses rules the engine cannot evaluate instead of silently changing them', () => {
    expect(() => toEngineRules(ui(attr('last_order', 'exactly', '5')))).toThrow(RuleError)
    expect(() => toEngineRules(ui(attr('spend_rank', '=', '5')))).toThrow(RuleError)
    expect(() => toEngineRules(ui(attr('total_orders', '>=', '')))).toThrow(RuleError)
    expect(() => toEngineRules(ui({ ...attr('mystery', 'is', 'x') }))).toThrow(RuleError)
  })
})

describe('stored rules', () => {
  it('keep the builder list, so it reopens as it was left', () => {
    const rules = ui(attr('city', 'is', 'Lahore'), or(ev('didnt', 'Complete Order', { kind: 'within', n: 30 })))
    const stored = storedRules(rules)
    expect(stored.op).toBe('or')
    expect(fromStoredRules(JSON.parse(JSON.stringify(stored)))).toEqual(rules)
  })

  it('ready-made segments from the database open in the builder', () => {
    const vip = fromStoredRules({ op: 'and', items: [{ kind: 'attribute', field: 'spent_percentile', op: 'gte', value: 0.9 }, { kind: 'attribute', field: 'total_orders', op: 'gte', value: 1 }] })!
    expect(vip.map((r) => (r.type === 'attr' ? [r.attr, r.op, r.value] : null))).toEqual([['spend_rank', '<=', '10'], ['total_orders', '>=', '1']])
    const atRisk = fromStoredRules({ op: 'and', items: [{ kind: 'attribute', field: 'days_since_last_order', op: 'gte', value: 60 }, { kind: 'attribute', field: 'days_since_last_order', op: 'lte', value: 120 }] })!
    expect(atRisk).toHaveLength(2)
    const cart = fromStoredRules({ op: 'and', items: [{ kind: 'did_event', event: 'Added to Cart', date: { type: 'in_last_days', n: 7 } }, { kind: 'not_event', event: 'Complete Order', date: { type: 'in_last_days', n: 7 } }] })!
    expect(cart.map((r) => r.type)).toEqual(['did', 'didnt'])
    const inStore = fromStoredRules({ op: 'and', items: [{ kind: 'attribute', field: 'has_instore_order', op: 'eq', value: true }, { kind: 'attribute', field: 'has_online_order', op: 'eq', value: false }] })!
    expect(inStore.map((r) => (r.type === 'attr' ? [r.attr, r.op, r.value] : null))).toEqual([['instore_orders', '>=', '1'], ['online_orders', '=', '0']])
  })

  it('rules with no builder equivalent are reported as view only (null)', () => {
    expect(fromStoredRules({ op: 'and', items: [{ kind: 'bought', category: 'Kurta' }] })).toBeNull()
    expect(fromStoredRules({ op: 'and', items: [] })).toBeNull()
    expect(fromStoredRules(null)).toBeNull()
  })

  it('finds the segments a rule tree depends on', () => {
    expect(referencedSegmentIds(storedRules(ui(attr('city', 'is', 'Lahore'), { id: 'z', join: 'and', type: 'segment', segmentId: 's-9' })))).toEqual(['s-9'])
  })

  it('validates what the browser sends', () => {
    expect(uiRulesSchema.safeParse([]).success).toBe(false)
    expect(uiRulesSchema.safeParse([{ id: 'a', join: 'and', type: 'attr', attr: 'city', op: 'is', value: 'x' }]).success).toBe(true)
    expect(uiRulesSchema.safeParse([{ id: 'a', join: 'maybe', type: 'attr', attr: 'city', op: 'is', value: 'x' }]).success).toBe(false)
  })
})
