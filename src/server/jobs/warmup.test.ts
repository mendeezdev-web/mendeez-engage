import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryDb } from '../testing/memdb'
import { testEnv } from '../testing/env'
import { runWarmupRamp } from './warmup'
import { DEFAULT_STAGES } from '../core/warmup'

let db: MemoryDb
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-20T07:00:00Z'))
  db = new MemoryDb()
  db.rows('ip_warmup_stages').push(...DEFAULT_STAGES.map((s) => ({ ...s })))
  db.rows('ip_warmup_state').push({ id: 1, total_sent: 0, paused: false, slowdown_factor: 1, current_stage: 0 })
})
afterEach(() => vi.useRealTimers())

describe('warm-up ramp job', () => {
  it('advances the persisted stage when total_sent crosses a threshold, and notifies once', async () => {
    const env = testEnv()
    expect((await runWarmupRamp(env, db)).stageAdvancedTo).toBeNull() // still stage 0
    db.rows('ip_warmup_state')[0]!.total_sent = 5200
    expect((await runWarmupRamp(env, db)).stageAdvancedTo).toBe(1)
    expect(db.rows('notifications').filter((n) => n.type === 'email_warmup_advanced')).toHaveLength(1)
    expect((await runWarmupRamp(env, db)).stageAdvancedTo).toBeNull() // no repeat
    expect(db.rows('notifications')).toHaveLength(1)
  })

  it('slows down or pauses sending when bounces / complaints are high (email reputation)', async () => {
    const env = testEnv()
    const since = new Date(Date.now() - 3600_000).toISOString()
    for (let i = 0; i < 300; i++) db.rows('messages').push({ channel: 'email', status: 'sent', sent_at: since, is_test: false })
    for (let i = 0; i < 20; i++) db.rows('message_events').push({ type: 'bounced', at: since }) // 6.7% > 5% pause threshold
    await runWarmupRamp(env, db)
    const st = db.rows('ip_warmup_state')[0]!
    expect(st.paused).toBe(true)
    expect(st.slowdown_reason).toMatch(/bounce rate/)
  })
})
