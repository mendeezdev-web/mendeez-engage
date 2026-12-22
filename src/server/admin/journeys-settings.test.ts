import { describe, expect, it } from 'vitest'
import { defaultSettings } from './journeys'
import { firstRunAt, pktTimeOfDay, ruleGroupsToSegment, settingsProblems, settingsSchema, settingsToColumns, utcToZoned, zonedToUtc } from './journeys-settings'

const NOW = new Date('2026-12-23T07:00:00Z') // 12:00 in Karachi, a Wednesday

describe('time helpers', () => {
  it('converts between a zone and UTC', () => {
    expect(zonedToUtc('2026-12-26', '12:00', 'Asia/Karachi')?.toISOString()).toBe('2026-12-26T07:00:00.000Z')
    expect(zonedToUtc('2026-12-26', '12:00', 'Asia/Dubai')?.toISOString()).toBe('2026-12-26T08:00:00.000Z')
    expect(utcToZoned(new Date('2026-12-26T07:00:00Z'), 'Asia/Karachi')).toBe('2026-12-26 12:00')
    expect(zonedToUtc('nope', '12:00', 'UTC')).toBeNull()
    expect(pktTimeOfDay('12:00', 'Asia/Dubai')).toBe('13:00')
    expect(pktTimeOfDay('00:30', 'UTC')).toBe('05:30')
  })
})

describe('firstRunAt', () => {
  const base = defaultSettings('one-time', NOW)
  it('one-time: the chosen moment, never one in the past', () => {
    expect(firstRunAt({ ...base, oneTimeDate: '2026-12-26', oneTimeTime: '12:00' }, NOW)?.toISOString()).toBe('2026-12-26T07:00:00.000Z')
    expect(firstRunAt({ ...base, oneTimeDate: '2026-12-22', oneTimeTime: '12:00' }, NOW)).toBeNull()
  })
  it('periodic: next daily / weekly occurrence', () => {
    const p = { ...defaultSettings('periodic', NOW), periodicTime: '15:00', startDate: '2026-12-01' }
    expect(firstRunAt({ ...p, periodicFreq: 'daily' }, NOW)?.toISOString()).toBe('2026-12-23T10:00:00.000Z')
    expect(firstRunAt({ ...p, periodicFreq: 'daily', periodicTime: '09:00' }, NOW)?.toISOString()).toBe('2026-12-24T04:00:00.000Z')
    expect(firstRunAt({ ...p, periodicFreq: 'weekly', periodicDay: 'Monday' }, NOW)?.toISOString()).toBe('2026-12-28T10:00:00.000Z')
    expect(firstRunAt({ ...p, periodicFreq: 'monthly' }, NOW)).toBeNull()
  })
})

describe('settingsToColumns', () => {
  it('writes what the engine reads', () => {
    const s = { ...defaultSettings('event', NOW), event: 'Cart Abandoned', allowReentry: true, reentryAmount: 2, reentryUnit: 'weeks', goalWindowAmount: 48, goalWindowUnit: 'hours', exitEvents: ['Complete Order', 'Signed Up'] }
    const c = settingsToColumns({ settings: s, wizardStep: 3, segmentId: null })
    expect(c).toMatchObject({
      type: 'event', trigger: { kind: 'event', event: 'Cart Abandoned', where: {} }, segment_id: null, periodic: null,
      entry: { allow_while_in_other: true, reentry: { allowed: true, after_days: 14 } },
      goal: { event: 'Complete Order', window_days: 2 }, exit_criteria: [{ event: 'Complete Order' }, { event: 'Signed Up' }],
      schedule: { quiet_hours: true, timezone: 'Asia/Karachi' },
    })
    expect((c.trigger as { ui: { settings: unknown; wizardStep: number } }).ui.wizardStep).toBe(3)
  })
  it('periodic journeys carry frequency and the time of day in Pakistan time; birthday triggers use the date scanner', () => {
    const p = { ...defaultSettings('periodic', NOW), periodicFreq: 'weekly' as const, periodicDay: 'Friday', periodicTime: '12:00', timezone: 'Asia/Dubai' }
    expect(settingsToColumns({ settings: p, wizardStep: 1, segmentId: 'seg' })).toMatchObject({ type: 'periodic', segment_id: 'seg', periodic: { frequency: 'weekly', time: '13:00', day: 'Friday' } })
    expect(settingsToColumns({ settings: p, wizardStep: 1, segmentId: null, triggerBlock: { kind: 'date', dateField: 'Birthday', offsetDays: 7 } }).trigger).toMatchObject({ kind: 'date', field: 'birthday' })
  })
  it('adds the goal event to the exit criteria when "exit on goal" is on', () => {
    const s = { ...defaultSettings('event', NOW), exitEvents: [], exitOnGoal: true, goalEvent: 'Complete Order' }
    expect(settingsToColumns({ settings: s, wizardStep: 0, segmentId: null }).exit_criteria).toEqual([{ event: 'Complete Order' }])
  })
})

describe('rule builder rows', () => {
  it('turns groups into one OR of AND/OR groups', () => {
    const r = ruleGroupsToSegment([
      { id: 'g1', join: 'AND', rows: [{ id: 'a', kind: 'did', subject: 'Complete Order', op: 'is', value: '', window: '30d' }, { id: 'b', kind: 'attr', subject: 'City', op: 'is', value: 'Lahore', window: '' }] },
      { id: 'g2', join: 'OR', rows: [{ id: 'c', kind: 'didnt', subject: 'Added to Cart', op: 'is', value: '', window: 'ever' }] },
    ])
    expect(r).toEqual({ op: 'or', items: [
      { op: 'and', items: [{ kind: 'did_event', event: 'Complete Order', date: { type: 'in_last_days', n: 30 } }, { kind: 'attribute', field: 'city', op: 'eq', value: 'Lahore' }] },
      { op: 'or', items: [{ kind: 'not_event', event: 'Added to Cart' }] },
    ] })
    expect(ruleGroupsToSegment([])).toMatch(/at least one/)
    expect(typeof ruleGroupsToSegment([{ id: 'g', join: 'AND', rows: [{ id: 'a', kind: 'attr', subject: 'City', op: 'is', value: '', window: '' }] }])).toBe('string')
  })
})

describe('settingsProblems', () => {
  it('blocks scheduled journeys without a segment, past one-time dates and monthly runs', () => {
    const one = { ...defaultSettings('one-time', NOW), oneTimeDate: '2026-12-22' }
    expect(settingsProblems(one, NOW, false).length).toBe(2)
    expect(settingsProblems({ ...defaultSettings('periodic', NOW), periodicFreq: 'monthly' }, NOW, true).join()).toMatch(/Monthly/)
    expect(settingsProblems(defaultSettings('event', NOW), NOW, false)).toEqual([])
  })
  it('the default settings satisfy the schema', () => {
    expect(settingsSchema.safeParse(defaultSettings('event', NOW)).success).toBe(true)
  })
})
