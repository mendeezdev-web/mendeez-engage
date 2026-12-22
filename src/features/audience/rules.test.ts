import { describe, expect, it } from 'vitest'
import { ATTRS, ATTR_OPS, attr, ev, newAttrRule, ruleText } from './rules'
import { narrowSuggestions, interpret } from './ai'

describe('ruleText', () => {
  it('"at least 0 times" keeps the clause, the default "at least 1" does not', () => {
    const r = ev('did', 'Complete Order')
    r.occurred = { op: '>=', n: 0 }
    expect(ruleText(r)).toContain('Occurred: at least 0 times')
    r.occurred = { op: '>=', n: 1 }
    expect(ruleText(r)).not.toContain('Occurred')
  })

  it('describes attribute rules in words', () => {
    expect(ruleText(attr('total_orders', '>=', '2'))).toBe('Have Attribute: Total orders, Value: ≥ 2')
    expect(ruleText(attr('last_order', 'older', '120'))).toContain('more than 120 days ago')
    expect(ruleText({ id: 'x', join: 'and', type: 'segment', segmentId: 's1' }, () => 'VIP')).toBe('In Segment: VIP')
  })
})

describe('builder catalogue', () => {
  it('every attribute starts with a valid condition', () => {
    for (const a of ATTRS) {
      const r = newAttrRule(a.key)
      expect(ATTR_OPS[a.type].some((o) => o.op === r.op)).toBe(true)
    }
  })
})

describe('assistant', () => {
  it('turns plain words into rules and leaves counting to the server', () => {
    const reply = interpret('women in Lahore who spent over Rs 20,000', [])
    expect(reply.rules?.map((r) => ruleText(r))).toEqual(expect.arrayContaining(['Have Attribute: City, Value: is Lahore', 'Have Attribute: Gender, Value: is female']))
    expect(Object.keys(reply).sort()).toEqual(['rules', 'steps', 'suggestions', 'text']) // no audience size: only the server counts
    expect(reply.text).not.toMatch(/\d+ customers/)
  })
  it('says so when nothing is recognised', () => {
    expect(interpret('xyzzy', []).rules).toBeNull()
  })
  it('suggestions skip what the rules already cover', () => {
    const labels = narrowSuggestions([attr('city', 'is', 'Lahore')]).map((s) => s.label)
    expect(labels).not.toContain('In Lahore')
  })
})
