import { describe, expect, it } from 'vitest'
import { cumulative, dayLabel, formatDuration, hasValues, rate, sumCounts, toPoints } from './data'

const days = (n: number, start = '2026-12-01') => Array.from({ length: n }, (_, i) => ({ day: new Date(Date.parse(`${start}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10), v: i + 1, total: (i + 1) * 10 }))

describe('toPoints', () => {
  it('keeps one point per day up to a month', () => {
    const p = toPoints(days(31), ['v'])
    expect(p).toHaveLength(31)
    expect(p[0]).toEqual({ label: '1 Dec', v: 1 })
    expect(p[30]).toEqual({ label: '31 Dec', v: 31 })
  })

  it('sums weekly after a month, ending on the last day, and takes the last value of running totals', () => {
    const rows = days(35) // 1 Dec .. 4 Jan
    const p = toPoints(rows, ['v'], ['total'])
    expect(p).toHaveLength(5)
    expect(p[4].label).toBe('4 Jan')
    expect(p[4].v).toBe(29 + 30 + 31 + 32 + 33 + 34 + 35)
    expect(p[4].total).toBe(350)
    expect(p.reduce((s, x) => s + Number(x.v), 0)).toBe(rows.reduce((s, r) => s + r.v, 0)) // nothing lost or double counted
  })

  it('puts a short first bucket at the start when the range is not a multiple of 7', () => {
    const p = toPoints(days(32), ['v'])
    expect(p).toHaveLength(5)
    expect(p[0].v).toBe(1 + 2 + 3 + 4) // 32 days = 4 + 4 x 7
  })

  it('is empty for no rows', () => expect(toPoints([] as Array<{ day: string }>, [])).toEqual([]))
})

describe('helpers', () => {
  it('cumulates from a base', () => expect(cumulative(100, [1, 0, 4])).toEqual([101, 101, 105]))
  it('detects real values and ignores labels', () => {
    expect(hasValues([{ label: 'x', a: 0 }])).toBe(false)
    expect(hasValues([{ label: 'x', a: 0 }, { label: 'y', a: 2 }])).toBe(true)
    expect(hasValues([{ day: '2026-12-01', a: 0 }])).toBe(false)
  })
  it('gives NaN, not zero, when a rate has nothing to divide', () => {
    expect(rate(1, 0)).toBeNaN()
    expect(rate(1, 4)).toBe(25)
  })
  it('formats days and durations', () => {
    expect(dayLabel('2026-12-05')).toBe('5 Dec')
    expect(formatDuration(0.2)).toBe('< 1 min')
    expect(formatDuration(75)).toBe('1 h 15 min')
    expect(formatDuration(2880)).toBe('2.0 days')
    expect(formatDuration(NaN)).toBe('\u2013')
  })
  it('adds up channel counts', () => {
    const c = { sent: 1, delivered: 1, read: 1, clicked: 1, replied: 1, failed: 1, conversions: 1, revenue: 5 }
    expect(sumCounts([c, c])).toEqual({ sent: 2, delivered: 2, read: 2, clicked: 2, replied: 2, failed: 2, conversions: 2, revenue: 10 })
    expect(sumCounts([]).revenue).toBe(0)
  })
})
