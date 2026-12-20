import { describe, expect, it } from 'vitest'
import { blankWa, checkWa } from './model'

describe('checkWa', () => {
  it('reports out-of-order variables once, however many are wrong', () => {
    const t = { ...blankWa(), body: 'Hi there {{3}}, your order {{5}} ships on {{7}} from our store.' }
    expect(checkWa(t).findings.filter((f) => f.id === 'seq')).toHaveLength(1)
  })
  it('stays quiet when variables are in order', () => {
    const t = { ...blankWa(), body: 'Hi {{1}}, use code {{2}} for 10% off this week.', vars: { 1: { field: 'first_name', fallback: 'there' }, 2: { field: 'discount_code', fallback: 'X' } } }
    expect(checkWa(t).findings.some((f) => f.id === 'seq')).toBe(false)
  })
})
