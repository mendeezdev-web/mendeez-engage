import type { Db } from '../db/rest'
import { DEFAULT_RULES, type SendingRules } from '../core/gate'

const cache = new Map<string, { at: number; value: unknown }>()
const TTL_MS = 30_000

export async function getSetting<T>(db: Db, key: string, fallback: T): Promise<T> {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as T
  const rows = await db.select<{ value: T }>('settings', { where: { key }, limit: 1 })
  const value = rows[0] ? { ...(fallback as object), ...(rows[0].value as object) } as T : fallback
  cache.set(key, { at: Date.now(), value })
  return value
}

export function clearSettingsCache(): void {
  cache.clear()
}

export const getSendingRules = (db: Db): Promise<SendingRules> => getSetting(db, 'sending_rules', DEFAULT_RULES)
