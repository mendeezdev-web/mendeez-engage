// Event triggers: when an event arrives, enroll customers into matching journeys, advance journeys that are waiting
// for that event, and send event-triggered campaigns. Also fans the event out to outgoing webhooks.
import type { Env } from '../types'
import type { Db } from '../db/rest'
import { enrollFromEvent, resumeWaitingForEvent } from '../jobs/journeys'
import { sendEventCampaigns } from '../jobs/campaigns'
import { emitOutgoing } from './webhooks-out'

export interface TriggerEvent {
  name: string
  customerId: string
  properties?: Record<string, unknown>
  /** Unique per occurrence (event id / webhook id) so re-deliveries never double-enroll or double-send. */
  eventKey?: string
}

/**
 * Runs every trigger step even when one fails, then (by default) throws so the ingest path answers 5xx / the webhook is retried:
 * swallowing the error would drop the journey enrollment / event campaign for good. Re-running is safe (unique active enrollment,
 * `_event_key` check on re-entry, message idempotency keys). Pass `{ strict: false }` for best-effort fan-out (engagement events).
 */
export async function dispatchTriggers(env: Env, db: Db, ev: TriggerEvent, opts: { strict?: boolean } = {}): Promise<void> {
  const key = ev.eventKey ?? `${ev.name}:${ev.customerId}:${Math.floor(Date.now() / 60_000)}`
  const errors: unknown[] = []
  const run = async (label: string, fn: () => Promise<unknown>) => {
    try { await fn() } catch (e) { errors.push(e); console.error(`trigger ${label} failed`, e instanceof Error ? e.message : e) }
  }
  await run('journeys.resume', () => resumeWaitingForEvent(env, db, ev))
  await run('journeys.enroll', () => enrollFromEvent(env, db, { ...ev, eventKey: key }))
  await run('campaigns.event', () => sendEventCampaigns(env, db, { ...ev, eventKey: key }))
  await run('webhooks.out', () => emitOutgoing(db, `event.${ev.name.toLowerCase().replace(/\s+/g, '_')}`, { customer_id: ev.customerId, name: ev.name, properties: ev.properties ?? {} }))
  if (errors.length && opts.strict !== false) throw errors[0] instanceof Error ? errors[0] : new Error(`trigger dispatch failed: ${String(errors[0])}`)
}
