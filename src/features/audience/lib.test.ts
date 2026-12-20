import { describe, expect, it } from 'vitest'
import { csvEscape, toCsv } from '@/lib/csv'

describe('csvEscape', () => {
  it('neutralises spreadsheet formulas in text', () => {
    for (const f of ['=SUM(A1)', '+1', '-1+2', '@cmd', '\tx']) expect(csvEscape(f).startsWith("'")).toBe(true)
  })
  it('leaves numbers and plain text alone, and still quotes', () => {
    expect(csvEscape(-5)).toBe('-5')
    expect(csvEscape('Ayesha')).toBe('Ayesha')
    expect(toCsv([['a,b', 'say "hi"']])).toBe('"a,b","say ""hi"""')
  })
})
