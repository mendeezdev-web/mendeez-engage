// The single send gate. EVERY message (campaign, journey, COD, test) passes through `evaluateGate`
// before a provider is called. Pure function -> fully unit tested.
//
// Rules (requirements: "Consent, sending limits and compliance"):
//  * suppression list: never message (marketing AND transactional)
//  * marketing -> only customers opted in on that channel; opt-out takes effect immediately
//  * transactional (order updates) -> every customer with an order; ignores consent, caps and quiet hours
//  * frequency cap (default 1/day and 3/week across channels) applies to marketing only
//  * quiet hours 22:00-09:00 Pakistan time apply to marketing only: the message is DEFERRED, not dropped
//  * Smart Send skips customers who received a marketing message recently
//  * WhatsApp: customers known not to be on WhatsApp are blocked (SMS fallback handles them)
import type { Channel, Purpose } from '../types'
import { parseHHMM, pktMinuteOfDay, toPkt } from '../lib/time'

export interface SendingRules {
  frequency_cap: { per_day: number; per_week: number }
  quiet_hours: { enabled: boolean; start: string; end: string }
  timezone: string
  smart_send_window_hours: number
  throttle_per_hour: number
  approval_audience_threshold: number
}

export const DEFAULT_RULES: SendingRules = {
  frequency_cap: { per_day: 1, per_week: 3 },
  quiet_hours: { enabled: true, start: '22:00', end: '09:00' },
  timezone: 'Asia/Karachi',
  smart_send_window_hours: 48,
  throttle_per_hour: 5000,
  approval_audience_threshold: 20000,
}

export interface GateInput {
  now: Date
  channel: Channel
  purpose: Purpose
  /** Address for the channel (phone / email / push token). Missing -> blocked. */
  address: string | null
  consent: 'opted_in' | 'opted_out' | 'unknown' | null
  suppressed: boolean
  /** Customer has at least one order (required for transactional sends). */
  hasOrder: boolean
  whatsappValid?: boolean | null
  /** Marketing messages already counted for the customer in the current Karachi day / week. */
  sentToday: number
  sentThisWeek: number
  /** Per-message switches (campaign step "Schedule": frequency capping / do-not-disturb on or off). */
  applyFrequencyCap: boolean
  applyQuietHours: boolean
  smartSend: boolean
  lastMarketingAt: Date | null
  rules: SendingRules
}

export type GateDecision =
  | { action: 'allow' }
  | { action: 'block'; reason: GateReason }
  | { action: 'defer'; reason: 'quiet_hours'; until: Date }

export type GateReason =
  | 'no_address' | 'suppressed' | 'not_opted_in' | 'opted_out' | 'no_order'
  | 'frequency_cap' | 'smart_send' | 'whatsapp_unavailable'

/** Is `now` inside quiet hours (a window that may wrap midnight, e.g. 22:00-09:00)? */
export function inQuietHours(now: Date, q: { enabled: boolean; start: string; end: string }): boolean {
  if (!q.enabled) return false
  const m = pktMinuteOfDay(now)
  const s = parseHHMM(q.start)
  const e = parseHHMM(q.end)
  return s === e ? false : s < e ? m >= s && m < e : m >= s || m < e
}

/** Next instant (UTC) at which quiet hours end, i.e. the next `end` time in Pakistan time. */
export function quietHoursEnd(now: Date, q: { start: string; end: string }): Date {
  const e = parseHHMM(q.end)
  const p = toPkt(now)
  const midnightPkt = Date.UTC(p.getUTCFullYear(), p.getUTCMonth(), p.getUTCDate())
  let target = midnightPkt + e * 60_000 - 5 * 3_600_000 // back to UTC
  if (target <= now.getTime()) target += 86_400_000
  return new Date(target)
}

export function evaluateGate(i: GateInput): GateDecision {
  if (!i.address) return { action: 'block', reason: 'no_address' }
  if (i.suppressed) return { action: 'block', reason: 'suppressed' }
  if (i.channel === 'whatsapp' && i.whatsappValid === false) return { action: 'block', reason: 'whatsapp_unavailable' }

  if (i.purpose === 'transactional') {
    // order updates go to every customer with an order; they never count toward the cap
    return i.hasOrder ? { action: 'allow' } : { action: 'block', reason: 'no_order' }
  }

  // ---- marketing
  if (i.consent === 'opted_out') return { action: 'block', reason: 'opted_out' }
  if (i.consent !== 'opted_in') return { action: 'block', reason: 'not_opted_in' }

  if (i.smartSend && i.lastMarketingAt) {
    const windowMs = i.rules.smart_send_window_hours * 3_600_000
    if (i.now.getTime() - i.lastMarketingAt.getTime() < windowMs) return { action: 'block', reason: 'smart_send' }
  }

  if (i.applyFrequencyCap) {
    if (i.sentToday >= i.rules.frequency_cap.per_day || i.sentThisWeek >= i.rules.frequency_cap.per_week) {
      return { action: 'block', reason: 'frequency_cap' }
    }
  }

  if (i.applyQuietHours && inQuietHours(i.now, i.rules.quiet_hours)) {
    return { action: 'defer', reason: 'quiet_hours', until: quietHoursEnd(i.now, i.rules.quiet_hours) }
  }
  return { action: 'allow' }
}

/** WhatsApp free-form (non-template) messages are only allowed inside the 24h customer-service window. */
export function serviceWindowOpen(lastInboundAt: Date | string | null | undefined, now: Date, hours = 24): boolean {
  if (!lastInboundAt) return false
  return now.getTime() - new Date(lastInboundAt).getTime() < hours * 3_600_000
}
