// Provider throughput limits.
//  * TokenBucket: pure, in-process fast path (one bucket per provider per process / drain invocation).
//  * reserveProviderCapacity: global per-second cap shared by every drain invocation, through the SQL function
//    reserve_provider_capacity (same pattern as reserve_email_capacity).
import type { Db } from '../db/rest'
import { sql } from '../queue/rpc'

export class TokenBucket {
  private tokens: number
  private last: number
  constructor(private ratePerSecond: number, private burst = ratePerSecond, private now: () => number = Date.now) {
    this.tokens = burst
    this.last = this.now()
  }
  /** Take one token. Returns 0 when allowed, otherwise the milliseconds to wait. */
  take(): number {
    const t = this.now()
    this.tokens = Math.min(this.burst, this.tokens + ((t - this.last) / 1000) * this.ratePerSecond)
    this.last = t
    if (this.tokens >= 1) { this.tokens -= 1; return 0 }
    return Math.ceil(((1 - this.tokens) / this.ratePerSecond) * 1000)
  }
}

/** Default provider limits (messages per second). Override with PROVIDER_RATES="whatsapp=40,sms=10". */
export const DEFAULT_PROVIDER_RATES: Record<string, number> = { whatsapp: 40, sms: 20, email: 30, push: 200 }

export function parseProviderRates(raw: string | undefined | null): Record<string, number> {
  const out = { ...DEFAULT_PROVIDER_RATES }
  for (const part of (raw ?? '').split(',')) {
    const [k, v] = part.split('=').map((x) => x.trim())
    const n = Number(v)
    if (k && Number.isFinite(n) && n > 0) out[k] = n
  }
  return out
}

export const providerRate = (provider: string, raw?: string | null): number => parseProviderRates(raw)[provider] ?? 10

const buckets = new Map<string, TokenBucket>()
/** Milliseconds to wait before this process may call the provider again (0 = go). */
export function providerWaitMs(provider: string, rawRates?: string | null): number {
  let b = buckets.get(provider)
  if (!b) { b = new TokenBucket(providerRate(provider, rawRates)); buckets.set(provider, b) }
  return b.take()
}

export function resetProviderBuckets(): void {
  buckets.clear()
}

/** Reserve up to `n` send slots in the current second across all workers. Returns how many were granted (0..n). */
export async function reserveProviderCapacity(db: Db, provider: string, n = 1, rawRates?: string | null): Promise<number> {
  return sql.reserveProviderCapacity(db, provider, n, providerRate(provider, rawRates))
}
