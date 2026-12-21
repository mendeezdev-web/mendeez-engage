"use client"

// Tiny in-memory stores shared by the audience pages (saved segments, merge log, upload history).
import { useSyncExternalStore } from 'react'
import { segments as mockSegments } from '@/data/collections'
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

const nowStamp = () => { const d = new Date(), p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}` }

registerSegments(initialDefs)
export const segmentStore = createStore<SegmentDef[]>(initialDefs)
export const useSegmentDefs = () => useStore(segmentStore)

export function saveSegment(def: Omit<SegmentDef, 'id' | 'updatedAt' | 'trend' | 'createdBy'> & { id?: string }): SegmentDef {
  const id = def.id ?? `u${Date.now().toString(36)}`
  const existing = segmentStore.get().find((s) => s.id === id)
  const saved: SegmentDef = {
    ...def, id,
    updatedAt: new Date().toISOString().slice(0, 10),
    trend: [],
    createdBy: existing?.createdBy ?? 'You',
  }
  segmentStore.set((list) => (existing ? list.map((s) => (s.id === id ? saved : s)) : [...list, saved]))
  registerSegments(segmentStore.get())
  return saved
}

export function deleteSegment(id: string) {
  segmentStore.set((list) => list.filter((s) => s.id !== id))
  registerSegments(segmentStore.get())
}

export interface SegmentStats extends Audience { trend: number[] }
export function segmentStats(def: SegmentDef): SegmentStats {
  // Size history is not recorded yet, so the trend stays empty until real snapshots exist.
  return { ...computeAudience(def.rules), trend: def.trend }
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
  const at = nowStamp()
  mergeStore.set((l) => [{ ...rec, id: `m${l.length + 1}`, at, by: 'You' }, ...l])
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
export const uploadStore = createStore<UploadRecord[]>([])
export const useUploads = () => useStore(uploadStore)

// ---------------------------------------------------------------------------------------------
// Export log ("exports are logged")
export interface ExportLogEntry { id: string; what: string; rows: number; at: string; by: string }
export const exportStore = createStore<ExportLogEntry[]>([])
export function logExport(what: string, rows: number) {
  exportStore.set((l) => [{ id: `x${l.length + 1}`, what, rows, at: nowStamp(), by: 'You' }, ...l])
}
