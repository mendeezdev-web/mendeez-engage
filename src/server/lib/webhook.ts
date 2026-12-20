import type { Db } from '../db/rest'

/** Process a provider webhook delivery exactly once (providers redeliver). If processing throws, the marker is removed so the retry runs. */
export async function once<T>(db: Db, provider: string, eventId: string | null | undefined, fn: () => Promise<T>): Promise<T | 'duplicate'> {
  if (!eventId) return fn()
  const ins = await db.insert('webhook_events', { provider, event_id: eventId }, { onConflict: 'provider,event_id', ignoreDuplicates: true })
  if (!ins.length) return 'duplicate'
  try {
    return await fn()
  } catch (e) {
    await db.delete('webhook_events', { provider, event_id: eventId }).catch(() => undefined)
    throw e
  }
}
