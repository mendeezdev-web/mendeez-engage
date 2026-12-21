import { describe, expect, it } from 'vitest'
import { blankWa, checkWa, waForTemplate } from './model'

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

describe('starter templates', () => {
  it('are drafts: approval only exists after Meta reviews a submission', () => {
    for (const id of ['tp1', 'tp2', 'tp3', 'tp13', 'tp14']) {
      const t = waForTemplate(id)
      expect(t.status).toBe('draft')
      expect(t.submittedAt).toBeUndefined()
      expect(JSON.stringify(t)).not.toMatch(/placehold|\d+% off/)
    }
  })
})
