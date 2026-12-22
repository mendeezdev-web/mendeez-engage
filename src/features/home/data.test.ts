import { describe, expect, it } from 'vitest'
import { countdownLabel, daysUntil, fmtDate, fmtWhen } from './data'

describe('home dates', () => {
  it('counts days from the server date, not the browser clock', () => {
    expect(daysUntil('2026-12-25', '2026-12-23')).toBe(2)
    expect(daysUntil('2026-12-23', '2026-12-23')).toBe(0)
    expect(daysUntil('2027-01-01', '2026-12-23')).toBe(9)
  })
  it('labels countdowns', () => {
    expect(countdownLabel(0)).toBe('Today')
    expect(countdownLabel(1)).toBe('Tomorrow')
    expect(countdownLabel(5)).toBe('5 days')
  })
  it('formats dates and Pakistan times', () => {
    expect(fmtDate('2026-12-25')).toBe('Fri 25 Dec 2026')
    expect(fmtWhen('2026-12-24T10:00:00Z')).toBe('Thu 24 Dec, 3:00 pm')
    expect(fmtWhen('2026-12-24T19:30:00Z')).toBe('Fri 25 Dec, 12:30 am')
  })
})
