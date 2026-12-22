import { describe, expect, it } from 'vitest'
import { TODAY } from '@/lib/dates'
import { OPT_OUT_LINE, emptyDraft, mergeDraft, reachFor, scheduleLine, smsStats, validateContent, validateSchedule, validateStep, waVarsFromTemplate, type CampaignDraft } from './data'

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

describe('mergeDraft', () => {
  it('lays a stored draft over the defaults and keeps defaults for missing keys', () => {
    const base = emptyDraft('sms')
    const stored = { name: 'Saved', type: 'event', segment: { segmentId: 'abc' }, content: { sms: { text: 'Hello' } } }
    const d = mergeDraft(base, stored)
    expect(d.name).toBe('Saved')
    expect(d.type).toBe('event')
    expect(d.segment).toEqual({ segmentId: 'abc', smartSend: true })
    expect(d.content.sms).toEqual({ text: 'Hello', optOut: true, testNumbers: '' })
    expect(d.schedule.timeZone).toBe('Asia/Karachi')
  })
  it('replaces arrays instead of merging them', () => {
    const d = mergeDraft(emptyDraft('push'), { content: { push: { actions: [{ label: 'Shop', url: 'https://x.pk' }] } } })
    expect(d.content.push.actions).toHaveLength(1)
  })
})

describe('segments and templates come from the server', () => {
  const seg = { id: 's', name: 'VIP', description: '', rules: [], size: 100, reach: { email: 10, sms: 20, whatsapp: 30, push: 5 }, trend: [], updatedAt: '' }
  it('reach is per channel; pop-ups use the segment size; no segment means nobody', () => {
    expect(reachFor(seg, 'sms')).toBe(20)
    expect(reachFor(seg, 'popup')).toBe(100)
    expect(reachFor(undefined, 'email')).toBe(0)
  })
  it('step 0 needs a reachable segment', () => {
    const d = emptyDraft('sms')
    expect(validateStep(0, d, [seg], []).segment).toBeTruthy()
    d.segment.segmentId = 's'
    expect(validateStep(0, d, [seg], [])).toEqual({})
    expect(validateStep(0, d, [{ ...seg, reach: { ...seg.reach, sms: 0 } }], []).segment).toMatch(/no reachable/)
  })
  it('a WhatsApp template must exist and be approved', () => {
    const d = emptyDraft('whatsapp')
    expect(validateContent(d, []).template).toMatch(/No content/)
    d.content.whatsapp.templateId = 't1'
    expect(validateContent(d, []).template).toMatch(/no longer exists/)
    const t = { id: 't1', name: 'n', channel: 'whatsapp' as const, folder: '', language: 'English' as const, status: 'pending' as const, preview: '', updatedAt: '' }
    expect(validateContent(d, [t]).template).toMatch(/approved by Meta/)
    expect(validateContent(d, [{ ...t, status: 'approved' }]).template).toBeUndefined()
  })
  it('maps the variables stored on a WhatsApp template for the preview', () => {
    expect(waVarsFromTemplate({ variables: [{ key: '1', field: 'customer.name', fallback: 'there' }] })).toEqual({ '{{1}}': { field: 'Customer name', fallback: 'there' } })
    expect(waVarsFromTemplate(undefined)).toEqual({})
  })
})
