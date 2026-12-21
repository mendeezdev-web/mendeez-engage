import { describe, expect, it } from 'vitest'
import { TODAY } from '@/lib/dates'
import { OPT_OUT_LINE, emptyDraft, scheduleLine, smsStats, validateSchedule, type CampaignDraft } from './data'

const parts = (t: string) => smsStats(t, false).parts

const iso = (n: number) => new Date(TODAY + n * 86_400_000).toISOString().slice(0, 10)

describe('smsStats', () => {
  it('splits GSM text at 160/161 and 306/307', () => {
    expect(parts('a'.repeat(160))).toBe(1)
    expect(parts('a'.repeat(161))).toBe(2)
    expect(parts('a'.repeat(306))).toBe(2)
    expect(parts('a'.repeat(307))).toBe(3)
  })
  it('uses 70/67 for Urdu, emoji and curly quotes', () => {
    expect(parts('ا'.repeat(70))).toBe(1)
    expect(parts('ا'.repeat(71))).toBe(2)
    expect(smsStats('Don\u2019t miss out', false).unicode).toBe(true)
    expect(parts('a'.repeat(70) + '\u2014')).toBe(2)
  })
  it('measures after merge-tag fill and counts the opt-out line', () => {
    expect(smsStats('{{link}}', false).chars).toBe('mdz.pk/w3Kd'.length)
    expect(smsStats('Hi', true).full).toBe(`Hi ${OPT_OUT_LINE}`)
  })
})

const draft = (type: CampaignDraft['type'], patch: Partial<CampaignDraft['schedule']> = {}): CampaignDraft => {
  const d = emptyDraft('sms')
  d.type = type
  d.schedule = { ...d.schedule, ...patch }
  return d
}

describe('schedule', () => {
  it('validates one-time dates', () => {
    expect(validateSchedule(draft('one-time')).date).toBeTruthy()
    expect(validateSchedule(draft('one-time', { date: iso(-1) })).date).toMatch(/past/)
    expect(validateSchedule(draft('one-time', { date: iso(0) })).date).toBeUndefined()
  })
  it('scheduleLine never says Invalid date', () => {
    for (const type of ['one-time', 'periodic', 'event'] as const) {
      for (const bad of ['', '2026-13-45', 'nope']) {
        expect(scheduleLine(draft(type, { date: bad, startDate: bad, endDate: bad }))).not.toMatch(/Invalid date/)
      }
    }
  })
})

describe('attribution defaults', () => {
  it('is 1 day after view and 7 after click', () => {
    const g = emptyDraft('email').goals
    expect([g.viewDays, g.clickDays]).toEqual([1, 7])
  })
})
