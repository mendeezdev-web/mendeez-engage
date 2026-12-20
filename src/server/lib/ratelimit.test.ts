import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryDb } from '../testing/memdb'
import { parseProviderRates, providerRate, reserveProviderCapacity, TokenBucket } from './ratelimit'

describe('provider rates', () => {
  it('defaults, and PROVIDER_RATES overrides', () => {
    expect(providerRate('whatsapp')).toBe(40)
    expect(providerRate('sms', 'sms=5, whatsapp=80')).toBe(5)
    expect(providerRate('whatsapp', 'sms=5, whatsapp=80')).toBe(80)
    expect(providerRate('unknown')).toBe(10)
    expect(parseProviderRates('sms=abc,=3,email=-1')).toEqual(parseProviderRates(''))
  })
})

describe('TokenBucket', () => {
  it('allows a burst then tells the caller how long to wait', () => {
    let t = 0
    const b = new TokenBucket(2, 2, () => t)
    expect([b.take(), b.take()]).toEqual([0, 0])
    expect(b.take()).toBe(500)
    t = 500
    expect(b.take()).toBe(0)
  })
})

describe('reserveProviderCapacity (shared per-second cap)', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-20T07:00:00.100Z')) })
  afterEach(() => vi.useRealTimers())

  it('grants up to the per-second limit across callers, then refills next second', async () => {
    const db = new MemoryDb()
    expect(await reserveProviderCapacity(db, 'sms', 15, 'sms=20')).toBe(15)
    expect(await reserveProviderCapacity(db, 'sms', 15, 'sms=20')).toBe(5)
    expect(await reserveProviderCapacity(db, 'sms', 1, 'sms=20')).toBe(0)
    expect(await reserveProviderCapacity(db, 'whatsapp', 1, 'sms=20')).toBe(1) // separate provider
    vi.setSystemTime(new Date('2026-12-20T07:00:01.100Z'))
    expect(await reserveProviderCapacity(db, 'sms', 20, 'sms=20')).toBe(20)
  })
})
