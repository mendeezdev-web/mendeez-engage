// Per-channel circuit breaker for provider outages (5xx / 429 / network). While a provider is known to be down, queued
// messages are deferred WITHOUT consuming their retry budget, instead of each message burning attempts independently.
// State lives in provider_health (provider = 'send:<channel>'), so every drain invocation shares it; a short in-process cache
// keeps it to ~one read per few seconds per channel.
import type { Db } from '../db/rest'

const KEY = (channel: string) => `send:${channel}`
const CACHE_MS = 5_000
const MIN_OPEN_S = 15
const MAX_OPEN_S = 600

interface Row { ok: boolean; checked_at: string; detail: { until?: string; failures?: number } }
const cache = new WeakMap<Db, Map<string, { at: number; until: number; failures: number }>>()
const slot = (db: Db) => { let m = cache.get(db); if (!m) { m = new Map(); cache.set(db, m) } return m }

async function latest(db: Db, channel: string): Promise<{ until: number; failures: number }> {
  const hit = slot(db).get(channel)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit
  const [row] = await db.select<Row>('provider_health', { where: { provider: KEY(channel) }, order: ['checked_at', 'desc'], limit: 1 })
  const state = { at: Date.now(), until: !row || row.ok ? 0 : new Date(row.detail?.until ?? 0).getTime(), failures: !row || row.ok ? 0 : Number(row.detail?.failures ?? 1) }
  slot(db).set(channel, state)
  return state
}

/** Epoch ms until which the breaker is open for this channel, or null when closed. */
export async function circuitOpenUntil(db: Db, channel: string): Promise<number | null> {
  try {
    const s = await latest(db, channel)
    return s.until > Date.now() ? s.until : null
  } catch {
    return null // never let a health-table error block sending
  }
}

/** A provider outage was observed: open (or extend) the breaker with exponential back-off (15s ... 10min). Returns the reopen time. */
export async function recordOutage(db: Db, channel: string, error: string): Promise<number> {
  const prev = await latest(db, channel).catch(() => ({ until: 0, failures: 0 }))
  const recent = prev.until > Date.now() - 30 * 60_000 // consecutive outage = previous open window ended less than 30 min ago
  const failures = recent ? prev.failures + 1 : 1
  const until = Date.now() + Math.min(MAX_OPEN_S, MIN_OPEN_S * 2 ** (failures - 1)) * 1000
  slot(db).set(channel, { at: Date.now(), until, failures })
  await db.insert('provider_health', { provider: KEY(channel), ok: false, detail: { until: new Date(until).toISOString(), failures, error: error.slice(0, 200) } }).catch(() => undefined)
  return until
}

/** A send succeeded: close the breaker if it was open (one write per recovery, none while healthy). */
export async function recordRecovery(db: Db, channel: string): Promise<void> {
  const s = slot(db).get(channel)
  if (s && s.failures === 0 && Date.now() - s.at < CACHE_MS) return
  const cur = await latest(db, channel).catch(() => null)
  if (!cur || cur.failures === 0) return
  slot(db).set(channel, { at: Date.now(), until: 0, failures: 0 })
  await db.insert('provider_health', { provider: KEY(channel), ok: true, detail: { recovered: true } }).catch(() => undefined)
}

/** Is this failure an outage of the provider (as opposed to a problem with the one message)? */
export function isOutage(r: { retriable: boolean; code?: string | number; error: string }): boolean {
  if (!r.retriable) return false
  if (r.error.startsWith('internal:')) return false
  if (r.error.startsWith('network:')) return true
  const c = Number(r.code)
  return c === 429 || c === 408 || (c >= 500 && c <= 599) // Meta / aggregator error codes (131xxx ...) are not HTTP statuses
}
