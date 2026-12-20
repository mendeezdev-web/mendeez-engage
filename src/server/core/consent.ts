// Consent per channel with date, time and source; opt-outs are immediate and global across sources.
import type { Channel } from '../types'
import type { Db } from '../db/rest'
import { normalizeEmail, normalizePkPhone } from '../lib/phone'

export type ConsentStatus = 'opted_in' | 'opted_out' | 'unknown'

export async function getConsent(db: Db, customerId: string, channel: Channel): Promise<ConsentStatus> {
  const rows = await db.select<{ status: ConsentStatus }>('consents', { where: { customer_id: customerId, channel }, limit: 1 })
  return rows[0]?.status ?? 'unknown'
}

/**
 * Record a consent change. Rules:
 *  - opt-out always wins immediately
 *  - opt-in never silently reverses an opt-out (e.g. CSV upload of an old list) unless `explicit` is true
 *    (the customer themself acted: pop-up form, checkout checkbox, replied START)
 */
export async function recordConsent(
  db: Db, customerId: string, channel: Channel, status: ConsentStatus, source: string,
  opts: { explicit?: boolean; detail?: Record<string, unknown>; at?: Date } = {},
): Promise<{ changed: boolean; status: ConsentStatus }> {
  const at = (opts.at ?? new Date()).toISOString()
  const current = await getConsent(db, customerId, channel)
  if (status === 'opted_in' && current === 'opted_out' && !opts.explicit) return { changed: false, status: current }
  if (status === current) return { changed: false, status }
  await db.insert('consents', {
    customer_id: customerId, channel, status, source, changed_at: at,
    ...(status === 'opted_in' ? { opted_in_at: at, opted_out_at: null } : status === 'opted_out' ? { opted_out_at: at } : {}),
  }, { onConflict: 'customer_id,channel' })
  await db.insert('consent_log', { customer_id: customerId, channel, status, source, detail: opts.detail ?? {}, at })
  return { changed: true, status }
}

/** STOP / UNSUBSCRIBE / START keyword detection (English, Roman Urdu, Urdu). */
export function parseOptKeyword(text: string | null | undefined): 'stop' | 'start' | null {
  const t = (text ?? '').trim().toLowerCase().replace(/[.!]+$/, '')
  if (['stop', 'unsubscribe', 'stop all', 'cancel subscription', 'optout', 'opt out', 'band', 'band karo', 'روکیں', 'بند'].includes(t)) return 'stop'
  if (['start', 'subscribe', 'unstop', 'shuru'].includes(t)) return 'start'
  return null
}

export async function isSuppressed(db: Db, phone: string | null, email: string | null): Promise<boolean> {
  if (phone) {
    const p = normalizePkPhone(phone) ?? phone
    if ((await db.select('suppression_list', { where: { type: 'phone', value: p }, limit: 1 })).length) return true
  }
  if (email) {
    const e = normalizeEmail(email) ?? email
    if ((await db.select('suppression_list', { where: { type: 'email', value: e }, limit: 1 })).length) return true
  }
  return false
}

export async function suppress(db: Db, type: 'phone' | 'email', value: string, reason: 'manual' | 'hard_bounce' | 'complaint' | 'invalid_number' | 'legal' | 'upload' | 'opt_out', addedBy?: string | null): Promise<void> {
  await db.insert('suppression_list', { type, value, reason, added_by: addedBy ?? null }, { onConflict: 'type,value', ignoreDuplicates: true })
}
