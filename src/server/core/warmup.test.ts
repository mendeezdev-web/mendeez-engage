import { describe, expect, it } from 'vitest'
import { allowedThisMinute, assessReputation, DEFAULT_STAGES, estimateDurationMinutes, stageFor, warmupStatus } from './warmup'

describe('IP warm-up throttle', () => {
  it('starts slow and raises the limit as volume builds', () => {
    expect(stageFor(0).per_minute).toBe(50)
    expect(stageFor(4_999).per_minute).toBe(50)
    expect(stageFor(5_000).per_minute).toBe(100)
    expect(stageFor(100_000).per_minute).toBe(300)
    expect(stageFor(10_000_000).per_minute).toBe(2000)
    const limits = DEFAULT_STAGES.map((s) => s.per_minute)
    expect(limits).toEqual([...limits].sort((a, b) => a - b))
  })
  it('reports how many more emails are needed before the next step', () => {
    const s = warmupStatus(60_000)
    expect(s.stage.per_minute).toBe(200)
    expect(s.nextStage?.per_minute).toBe(300)
    expect(s.remainingToNext).toBe(40_000)
    expect(s.message).toContain('up to 200 emails a minute')
    expect(s.message).toContain('40,000 more until 300/min')
  })
  it('has no next step at full speed', () => {
    const s = warmupStatus(5_000_000)
    expect(s.nextStage).toBeNull()
    expect(s.remainingToNext).toBeNull()
    expect(s.message).toContain('Full speed')
  })
  it('queues what is above the limit: only the remaining capacity is allowed this minute', () => {
    expect(allowedThisMinute(200, 0, 5000)).toBe(200)
    expect(allowedThisMinute(200, 150, 5000)).toBe(50)
    expect(allowedThisMinute(200, 200, 10)).toBe(0)
    expect(allowedThisMinute(200, 250, 10)).toBe(0)
    expect(allowedThisMinute(200, 0, 30)).toBe(30)
  })
  it('estimates how long a campaign takes at the current speed', () => {
    expect(estimateDurationMinutes(10_000, 200)).toBe(50)
    expect(estimateDurationMinutes(1, 200)).toBe(1)
    expect(estimateDurationMinutes(100, 0)).toBe(Infinity)
  })
  it('slows down when bounce / complaint rates rise, pauses when they are too high', () => {
    expect(assessReputation(0.5, 0.01)).toMatchObject({ slowdownFactor: 1, paused: false, alert: false })
    expect(assessReputation(2.5, 0.01)).toMatchObject({ slowdownFactor: 0.5, paused: false, alert: true })
    expect(assessReputation(4.5, 0.01)).toMatchObject({ slowdownFactor: 0.25, alert: true })
    expect(assessReputation(0.5, 0.15)).toMatchObject({ slowdownFactor: 0.5, alert: true })
    expect(assessReputation(5.5, 0)).toMatchObject({ paused: true, slowdownFactor: 0, alert: true })
    expect(assessReputation(0, 0.4)).toMatchObject({ paused: true })
  })
  it('applies the slowdown to the effective limit', () => {
    expect(warmupStatus(60_000, { slowdownFactor: 0.5 }).effectiveLimitPerMinute).toBe(100)
    expect(warmupStatus(60_000, { paused: true }).effectiveLimitPerMinute).toBe(0)
    expect(warmupStatus(60_000, { paused: true }).message).toMatch(/paused/i)
  })
})
