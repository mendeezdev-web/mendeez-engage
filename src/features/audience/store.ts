"use client"

// Tiny in-memory stores shared by the audience pages (saved segments, merge log, upload history).
import { useSyncExternalStore } from 'react'
import { segments as mockSegments } from '@/data/mock'
import { clearAudienceCache, computeAudience, registerSegments, attr, ev } from './rules'
import type { Audience, Rule } from './rules'
import { buildTimeline, getProfile } from './pool'
import type { Profile } from './pool'
import type { TimelineItem } from '@/data/types'

function createStore<T>(initial: T) {
  let state = initial
  const subs = new Set<() => void>()
  return {
    get: () => state,
    set: (fn: (p: T) => T) => { state = fn(state); subs.forEach((s) => s()) },
    subscribe: (cb: () => void) => { subs.add(cb); return () => { subs.delete(cb) } },
  }
}
function useStore<T>(st: ReturnType<typeof createStore<T>>) {
  return useSyncExternalStore(st.subscribe, st.get, st.get)
}

// ---------------------------------------------------------------------------------------------
// Segments

export interface SegmentDef {
  id: string
  name: string
  description: string
  rules: Rule[]
  prebuilt?: boolean
  updatedAt: string
  trend: number[]
  createdBy: string
}

const days = (n: number) => ({ kind: 'within' as const, n })
const prebuiltRules: Record<string, Rule[]> = {
  s1: [attr('first_order', 'within', '30')],
  s2: [attr('total_orders', '>=', '2')],
  s3: [attr('spend_rank', '<=', '10')],
  s4: [ev('did', 'Complete Order', { kind: 'range', from: 60, to: 120 }), ev('didnt', 'Complete Order', days(59))],
  s5: [attr('total_orders', '>=', '1'), ev('didnt', 'Complete Order', days(120))],
  s6: [ev('did', 'Added to Cart', days(7)), ev('didnt', 'Complete Order', days(7))],
  s7: [attr('cod_bad', '>=', '2')],
  s8: [attr('instore_orders', '>=', '1'), attr('online_orders', '=', '0')],
  s9: [ev('did', 'Signed Up'), ev('didnt', 'Complete Order')],
  s10: [attr('total_orders', '>=', '1'), ev('didnt', 'Complete Order', days(60))],
}

const initialDefs: SegmentDef[] = mockSegments.map((s) => ({
  id: s.id, name: s.name, description: s.description, rules: prebuiltRules[s.id] ?? [], prebuilt: true,
  updatedAt: s.updatedAt, trend: s.trend, createdBy: 'System',
}))

registerSegments(initialDefs)
export const segmentStore = createStore<SegmentDef[]>(initialDefs)
export const useSegmentDefs = () => useStore(segmentStore)

export function saveSegment(def: Omit<SegmentDef, 'id' | 'updatedAt' | 'trend' | 'createdBy'> & { id?: string }): SegmentDef {
  const size = computeAudience(def.rules).total
  const id = def.id ?? `u${Date.now().toString(36)}`
  const existing = segmentStore.get().find((s) => s.id === id)
  const saved: SegmentDef = {
    ...def, id,
    updatedAt: '2026-12-20',
    trend: genTrend(size, id),
    createdBy: existing?.createdBy ?? 'Sameer',
  }
  segmentStore.set((list) => (existing ? list.map((s) => (s.id === id ? saved : s)) : [...list, saved]))
  registerSegments(segmentStore.get())
  return saved
}

export function deleteSegment(id: string) {
  segmentStore.set((list) => list.filter((s) => s.id !== id))
  registerSegments(segmentStore.get())
}

export function genTrend(size: number, seed: string): number[] {
  let h = 0
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) | 0
  const f = [0.8, 0.85, 0.89, 0.93, 0.97, 1]
  return f.map((x, i) => {
    h = (Math.imul(h, 1103515245) + 12345) | 0
    const noise = ((h >>> 8) % 400) / 10000 - 0.02
    return i === f.length - 1 ? size : Math.round(size * (x + noise))
  })
}

export interface SegmentStats extends Audience { trend: number[] }
export function segmentStats(def: SegmentDef): SegmentStats {
  const a = computeAudience(def.rules)
  let trend = def.trend
  if (def.prebuilt) {
    const last = trend[trend.length - 1] || 1
    trend = trend.map((v, i) => (i === trend.length - 1 ? a.total : Math.round((v / last) * a.total)))
  }
  return { ...a, trend }
}

// ---------------------------------------------------------------------------------------------
// Merge log

export interface MergeRecord {
  id: string
  primaryId: string
  secondaryId: string
  secondaryName: string
  secondaryPhone: string
  secondaryEmail?: string
  at: string
  by: string
  note: string
  choices: Record<string, 'primary' | 'secondary'>
  overrides: Partial<Pick<Profile, 'phone' | 'email' | 'city' | 'name'>>
}
export const mergeStore = createStore<MergeRecord[]>([])
export const useMerges = () => useStore(mergeStore)

export function mergeProfiles(rec: Omit<MergeRecord, 'id' | 'at' | 'by'>) {
  const sec = getProfile(rec.secondaryId)
  const pri = getProfile(rec.primaryId)
  if (!sec || !pri) return
  // Apply the merge to the pool profile itself so segment counts, exports and the detail page agree
  // (and later merges build on the already-merged profile, so chains stay recursive).
  const orders = [...pri.orders, ...sec.orders].sort((a, b) => a.d - b.d)
  const totalSpent = pri.totalSpent + sec.totalSpent
  const delivered = Math.max(1, orders.filter((o) => !o.refused && !o.returned).length)
  const min = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.min(a, b))
  Object.assign(pri, rec.overrides, {
    orders, ev: [...pri.ev, ...sec.ev],
    totalOrders: pri.totalOrders + sec.totalOrders, totalSpent, aov: Math.round(totalSpent / delivered),
    onlineOrders: pri.onlineOrders + sec.onlineOrders, instoreOrders: pri.instoreOrders + sec.instoreOrders,
    firstD: min(pri.firstD, sec.firstD), lastD: min(pri.lastD, sec.lastD),
    codOrders: pri.codOrders + sec.codOrders, codRefused: pri.codRefused + sec.codRefused,
    codRefusedReturned: pri.codRefusedReturned + sec.codRefusedReturned,
    consent: {
      whatsapp: mergeConsent(pri.consent.whatsapp, sec.consent.whatsapp),
      sms: mergeConsent(pri.consent.sms, sec.consent.sms),
      email: mergeConsent(pri.consent.email, sec.consent.email),
      push: mergeConsent(pri.consent.push, sec.consent.push),
      popup: mergeConsent(pri.consent.popup, sec.consent.popup),
    },
  })
  sec.mergedInto = rec.primaryId
  clearAudienceCache()
  const at = `2026-12-20 ${new Date().toTimeString().slice(0, 5)}`
  mergeStore.set((l) => [{ ...rec, id: `m${l.length + 1}`, at, by: 'Sameer' }, ...l])
}

/** Opt-outs win: the merged customer is opted in on a channel only if both profiles are. */
function mergeConsent<T extends { optedIn: boolean }>(a: T, b: T): T {
  if (!a.optedIn) return a
  if (!b.optedIn) return b
  return a
}

export type EffectiveProfile = Profile & { mergedFrom: Profile[] }
/** The pool profile already carries its merges; this only lists the profiles folded into it. */
export function effectiveProfile(p: Profile, merges: MergeRecord[]): EffectiveProfile {
  const mergedFrom = merges.filter((m) => m.primaryId === p.id).flatMap((m) => getProfile(m.secondaryId) ?? [])
  return { ...p, mergedFrom }
}

export function effectiveTimeline(p: EffectiveProfile, merges: MergeRecord[]): TimelineItem[] {
  const base = buildTimeline(getProfile(p.id) ?? p) // already includes merged-in orders and events
  const extra: TimelineItem[] = []
  for (const m of merges.filter((x) => x.primaryId === p.id)) extra.push({ id: `merge-${m.id}`, at: m.at, kind: 'event', title: `Profile merged: ${m.secondaryName}`, detail: `Merged by ${m.by}${m.note ? ' · ' + m.note : ''}` })
  return [...base, ...extra].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
}

// ---------------------------------------------------------------------------------------------
// Upload history

export interface UploadRecord {
  id: string
  file: string
  by: string
  at: string
  rows: number
  created: number
  updated: number
  skipped: number
  errors: number
  source: string
  status: 'completed' | 'completed with errors'
}
export const uploadStore = createStore<UploadRecord[]>([
  { id: 'u5', file: 'eid_outlet_signups_dec.csv', by: 'Hira', at: '2026-12-16 15:20', rows: 1240, created: 1011, updated: 148, skipped: 61, errors: 20, source: 'Outlet sign-up', status: 'completed with errors' },
  { id: 'u4', file: 'gulberg_outlet_customers.xlsx', by: 'Sameer', at: '2026-12-02 11:05', rows: 860, created: 702, updated: 0, skipped: 158, errors: 0, source: 'GTECH export', status: 'completed' },
  { id: 'u3', file: 'ramadan_giveaway_entries.csv', by: 'Hira', at: '2026-11-18 18:42', rows: 5120, created: 4390, updated: 520, skipped: 0, errors: 210, source: 'Giveaway', status: 'completed with errors' },
  { id: 'u2', file: 'old_crm_export_2023.csv', by: 'Sameer', at: '2026-10-05 09:31', rows: 18340, created: 12980, updated: 4102, skipped: 0, errors: 1258, source: 'Old CRM', status: 'completed with errors' },
  { id: 'u1', file: 'karachi_expo_leads.csv', by: 'Hira', at: '2026-09-12 20:10', rows: 640, created: 628, updated: 0, skipped: 0, errors: 12, source: 'Expo', status: 'completed with errors' },
])
export const useUploads = () => useStore(uploadStore)

// ---------------------------------------------------------------------------------------------
// Export log ("exports are logged")
export interface ExportLogEntry { id: string; what: string; rows: number; at: string; by: string }
export const exportStore = createStore<ExportLogEntry[]>([])
export function logExport(what: string, rows: number) {
  exportStore.set((l) => [{ id: `x${l.length + 1}`, what, rows, at: `2026-12-20 ${new Date().toTimeString().slice(0, 5)}`, by: 'Sameer' }, ...l])
}
