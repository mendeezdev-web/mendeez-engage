// Segment evaluation against real customer data (never estimates): live counts, membership refresh, reach per channel.
import type { Env } from '../types'
import { one, selectAll, type Db } from '../db/rest'
import {
  evaluateGroup, eventNamesIn, referencedSegments, type CustomerFacts, type EventFact, type PurchaseFact, type RuleGroup,
} from '../core/segments'

const FACT_BATCH = 150
const EVENT_WINDOW_DAYS = 400

/** One query per source for a batch of customers (not per customer). */
export async function loadFactsBatch(db: Db, ids: string[], eventNames: string[], segmentIds: string[], now = new Date()): Promise<Map<string, CustomerFacts>> {
  const out = new Map<string, CustomerFacts>()
  if (!ids.length) return out
  const rows = await db.select<Record<string, unknown> & { id: string }>('customer_facts', { where: { id: { in: ids } } })
  for (const r of rows) out.set(r.id, { attrs: r, events: {}, purchases: [], segments: new Set() })

  const since = new Date(now.getTime() - EVENT_WINDOW_DAYS * 86_400_000).toISOString()
  for (const name of eventNames) {
    const evs = await selectAll<{ customer_id: string; occurred_at: string; properties: Record<string, unknown> }>(db, 'events', {
      where: { name, customer_id: { in: ids }, occurred_at: { gte: since } }, columns: 'customer_id,occurred_at,properties',
    }, 1000, 20_000)
    for (const e of evs) {
      const f = out.get(e.customer_id)
      if (!f) continue
      ;(f.events[name] ??= []).push({ at: e.occurred_at, properties: e.properties } satisfies EventFact)
    }
  }

  // purchases (for "bought a product / category / collection, online or in-store")
  const orders = await selectAll<{ id: string; customer_id: string; source: 'online' | 'in-store'; placed_at: string }>(db, 'orders', {
    where: { customer_id: { in: ids }, oms_stage: { neq: 'cancelled' } }, columns: 'id,customer_id,source,placed_at',
  }, 1000, 20_000)
  if (orders.length) {
    const byOrder = new Map(orders.map((o) => [o.id, o]))
    const items: Array<{ order_id: string; product_id: string | null; category: string | null; collection: string | null }> = []
    for (let i = 0; i < orders.length; i += 100) {
      items.push(...await selectAll<{ order_id: string; product_id: string | null; category: string | null; collection: string | null }>(db, 'order_items', { where: { order_id: { in: orders.slice(i, i + 100).map((o) => o.id) } }, columns: 'order_id,product_id,category,collection' }, 1000, 20_000))
    }
    for (const it of items) {
      const o = byOrder.get(it.order_id)
      const f = o ? out.get(o.customer_id) : undefined
      f?.purchases.push({ productId: it.product_id ?? undefined, category: it.category ?? undefined, collection: it.collection ?? undefined, channel: o!.source, at: o!.placed_at } satisfies PurchaseFact)
    }
  }

  if (segmentIds.length) {
    const members = await selectAll<{ segment_id: string; customer_id: string }>(db, 'segment_members', { where: { segment_id: { in: segmentIds }, customer_id: { in: ids } } }, 1000, 20_000)
    for (const m of members) out.get(m.customer_id)?.segments.add(m.segment_id)
  }
  return out
}

export interface Reach { whatsapp: number; sms: number; email: number; push: number }
export const emptyReach = (): Reach => ({ whatsapp: 0, sms: 0, email: 0, push: 0 })

async function reachFor(db: Db, matched: Map<string, CustomerFacts>): Promise<Reach> {
  const r = emptyReach()
  const pushOwners = matched.size
    ? new Set((await db.select<{ customer_id: string }>('push_subscriptions', { where: { customer_id: { in: [...matched.keys()] }, active: true }, columns: 'customer_id' })).map((x) => x.customer_id))
    : new Set<string>()
  for (const [id, f] of matched) {
    const a = f.attrs
    if (a.consent_whatsapp && a.phone && a.whatsapp_valid !== false) r.whatsapp++
    if (a.consent_sms && a.phone) r.sms++
    if (a.consent_email && a.email) r.email++
    if (a.consent_push && pushOwners.has(id)) r.push++
  }
  return r
}

/** Exact live count + reach for a rule tree (the builder's "live count before saving"). Bounded per call. */
export async function previewSegment(db: Db, rules: RuleGroup, opts: { maxBatches?: number } = {}): Promise<{ size: number; total: number; reach: Reach; complete: boolean }> {
  const events = eventNamesIn(rules)
  const segs = referencedSegments(rules)
  const now = new Date()
  let cursor = ''
  let size = 0
  let total = 0
  const reach = emptyReach()
  for (let b = 0; b < (opts.maxBatches ?? 100); b++) {
    const page = await db.select<{ id: string }>('customer_facts', { where: cursor ? { id: { gt: cursor } } : {}, columns: 'id', order: ['id', 'asc'], limit: FACT_BATCH })
    if (!page.length) return { size, total, reach, complete: true }
    cursor = page[page.length - 1]!.id
    const facts = await loadFactsBatch(db, page.map((p) => p.id), events, segs, now)
    const matched = new Map([...facts].filter(([, f]) => evaluateGroup(rules, f, now)))
    total += page.length
    size += matched.size
    const r = await reachFor(db, matched)
    ;(Object.keys(r) as Array<keyof Reach>).forEach((k) => (reach[k] += r[k]))
    if (page.length < FACT_BATCH) return { size, total, reach, complete: true }
  }
  return { size, total, reach, complete: false }
}

interface RefreshState { cursor: string; size: number; reach: Reach; startedAt: string }

/**
 * Resumable membership refresh (stays inside one cron call's time budget): each call handles up to `maxBatches`
 * batches and stores a cursor in sync_state. Dynamic segments are refreshed daily and on demand.
 */
export async function refreshSegment(_env: Env, db: Db, segmentId: string, maxBatches = 40): Promise<{ done: boolean; size?: number }> {
  const seg = await one<{ id: string; rules: RuleGroup; kind: string }>(db, 'segments', { id: segmentId })
  if (!seg || seg.kind !== 'dynamic') return { done: true }
  const key = `seg_refresh:${segmentId}`
  const saved = await one<{ value: RefreshState }>(db, 'sync_state', { key })
  let st: RefreshState = saved?.value?.cursor !== undefined && saved.value.startedAt ? saved.value : { cursor: '', size: 0, reach: emptyReach(), startedAt: new Date().toISOString() }
  const events = eventNamesIn(seg.rules)
  const segs = referencedSegments(seg.rules).filter((s) => s !== segmentId)
  const now = new Date()

  for (let b = 0; b < maxBatches; b++) {
    const page = await db.select<{ id: string }>('customer_facts', { where: st.cursor ? { id: { gt: st.cursor } } : {}, columns: 'id', order: ['id', 'asc'], limit: FACT_BATCH })
    if (!page.length) break
    const ids = page.map((p) => p.id)
    const facts = await loadFactsBatch(db, ids, events, segs, now)
    const matched = new Map([...facts].filter(([, f]) => evaluateGroup(seg.rules, f, now)))
    const matchedIds = [...matched.keys()]
    const rest = ids.filter((id) => !matched.has(id))
    if (matchedIds.length) await db.insert('segment_members', matchedIds.map((customer_id) => ({ segment_id: segmentId, customer_id })), { onConflict: 'segment_id,customer_id', ignoreDuplicates: true })
    if (rest.length) await db.delete('segment_members', { segment_id: segmentId, customer_id: { in: rest } })
    const r = await reachFor(db, matched)
    st = { ...st, cursor: ids[ids.length - 1]!, size: st.size + matchedIds.length, reach: { whatsapp: st.reach.whatsapp + r.whatsapp, sms: st.reach.sms + r.sms, email: st.reach.email + r.email, push: st.reach.push + r.push } }
    if (page.length < FACT_BATCH) {
      // merged / deleted customers no longer appear in customer_facts, so drop their stale membership
      await db.update('segments', { id: segmentId }, { size: st.size, reach: st.reach, last_refreshed_at: new Date().toISOString() })
      await db.delete('sync_state', { key })
      return { done: true, size: st.size }
    }
  }
  await db.insert('sync_state', { key, value: st, updated_at: new Date().toISOString() }, { onConflict: 'key' })
  return { done: false }
}

/** Cron: continue in-flight refreshes, then start the stalest dynamic segments. */
export async function runSegmentRefresh(env: Env, db: Db, opts: { staleMinutes?: number; limit?: number } = {}): Promise<number> {
  const inflight = await db.select<{ key: string }>('sync_state', { where: { key: { like: 'seg_refresh:%' } }, columns: 'key' })
  const ids = inflight.map((r) => r.key.split(':')[1]!)
  const stale = new Date(Date.now() - (opts.staleMinutes ?? 60 * 24) * 60_000).toISOString()
  const all = await db.select<{ id: string; last_refreshed_at: string | null }>('segments', { where: { kind: 'dynamic' }, columns: 'id,last_refreshed_at' })
  for (const s of all) if (!ids.includes(s.id) && (!s.last_refreshed_at || s.last_refreshed_at < stale)) ids.push(s.id)
  let n = 0
  for (const id of ids.slice(0, opts.limit ?? 3)) { await refreshSegment(env, db, id); n++ }
  return n
}

/** Is this customer in the segment right now? (event triggers / journey entry). Evaluates the rules live. */
export async function segmentContains(db: Db, segmentId: string, customerId: string): Promise<boolean> {
  const seg = await one<{ rules: RuleGroup; kind: string }>(db, 'segments', { id: segmentId })
  if (!seg) return false
  if (seg.kind === 'static') return (await db.select('segment_members', { where: { segment_id: segmentId, customer_id: customerId }, limit: 1 })).length > 0
  const facts = await loadFactsBatch(db, [customerId], eventNamesIn(seg.rules), referencedSegments(seg.rules).filter((s) => s !== segmentId))
  const f = facts.get(customerId)
  return !!f && evaluateGroup(seg.rules, f, new Date())
}

export async function snapshotSegmentSizes(db: Db): Promise<void> {
  await db.rpc('refresh_segment_size_history')
}
