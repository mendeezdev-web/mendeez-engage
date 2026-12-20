import { describe, expect, it } from 'vitest'
import { attr, ev, matchRules, registerSegments, ruleText } from './rules'
import type { Rule, SegRule } from './rules'
import type { Profile } from './pool'

const person = (p: Record<string, unknown> = {}) => ({ city: 'Karachi', gender: 'female', totalOrders: 0, ev: [], ...p }) as unknown as Profile
const or = (r: Rule): Rule => ({ ...r, join: 'or' })

describe('matchRules', () => {
  it('binds AND tighter than OR', () => {
    // city Lahore AND orders >= 2 OR female  ==  (Lahore AND 2+) OR female
    const rules = [attr('city', 'is', 'Lahore'), attr('total_orders', '>=', '2'), or(attr('gender', 'is', 'female'))]
    expect(matchRules(rules, person())).toBe(true)
    expect(matchRules(rules, person({ gender: 'male' }))).toBe(false)
  })

  it('"at least 0 times" counts zero, and the label keeps the clause', () => {
    const r = ev('did', 'Complete Order')
    r.occurred = { op: '>=', n: 0 }
    expect(matchRules([r], person())).toBe(true)
    expect(ruleText(r)).toContain('Occurred: at least 0 times')
    r.occurred = { op: '>=', n: 1 }
    expect(ruleText(r)).not.toContain('Occurred')
  })

  it('a time window with from === to matches that hour only', () => {
    const r = ev('did', 'Page Viewed')
    r.time = { from: 9, to: 9 }
    const at = (h: number) => person({ ev: [{ n: 'Page Viewed', d: 1, h, p: {} }] })
    expect(matchRules([r], at(9))).toBe(true)
    expect(matchRules([r], at(10))).toBe(false)
  })

  it('stops a segment that references itself', () => {
    const self: SegRule = { id: 'r', join: 'and', type: 'segment', segmentId: 'loop' }
    registerSegments([{ id: 'loop', rules: [self] }])
    expect(matchRules([self], person())).toBe(false)
    registerSegments([])
  })
})
