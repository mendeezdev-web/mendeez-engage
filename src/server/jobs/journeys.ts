// Journey engine: enrollment (entry / re-entry rules), step runner (all node types), wait-for-event, exit conditions.
// Enrollments are pinned to the journey version they entered on, so publishing edits never drops customers in flight.
import type { CustomerRow, Env, JourneyJob } from '../types'
import { isUniqueViolation, one, selectAll, type Db } from '../db/rest'
import { addDays, addHours, addMinutes, parseHHMM, pktMinuteOfDay } from '../lib/time'
import { buildContent, type ContentSpec } from '../core/content'
import { enqueueMessage } from '../core/send'
import { evaluateGroup, eventNamesIn, type RuleGroup } from '../core/segments'
import { loadFactsBatch, segmentContains } from './segments'
import { notify } from '../core/notify'
import type { TriggerEvent } from '../core/triggers'
import { QUEUES, type Queue } from '../queue/queue'
import { PgmqQueue } from '../queue/pgmq'
import { httpFetch } from '../lib/http'

export interface JourneyRow {
  id: string; name: string; type: 'event' | 'one_time' | 'periodic'; status: string; trigger: { kind?: string; event?: string; where?: Record<string, unknown>; segment_id?: string }
  entry: { allow_while_in_other?: boolean; reentry?: { allowed?: boolean; after_days?: number } }; segment_id: string | null
  goal: { event?: string; window_days?: number }; exit_criteria: Array<{ event: string; properties?: Array<{ field: string; op: string; value: unknown }> }>
  schedule: { quiet_hours?: boolean }; published_version: number; periodic: { frequency?: string; time?: string } | null; next_run_at: string | null
}
export interface NodeRow { journey_id: string; version: number; key: string; type: string; config: Record<string, any> }
export interface EdgeRow { from_key: string; to_key: string; label: string }
interface EnrollmentRow {
  id: string; journey_id: string; version: number; customer_id: string; status: 'active' | 'waiting' | 'completed' | 'exited' | 'failed'
  current_node_key: string | null; next_run_at: string | null; wait_event: WaitEvent | null; context: Record<string, unknown>; entered_at: string; attempts: number
}
interface WaitEvent { event: string; timeout_at: string; on_event: string | null; on_timeout: string | null; properties?: Array<{ field: string; op: string; value: unknown }> }

// ---------------------------------------------------------------- graph helpers (pure, tested)
export function nextKey(edges: EdgeRow[], from: string, label = 'next'): string | null {
  return edges.find((e) => e.from_key === from && e.label === label)?.to_key ?? (label === 'next' ? edges.find((e) => e.from_key === from)?.to_key ?? null : null)
}

/** Deterministic A/B split: the same enrollment always lands on the same branch. weights e.g. {A:50,B:50}. */
export function pickBranch(seed: string, weights: Record<string, number>): string {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619) }
  const total = Object.values(weights).reduce((a, b) => a + b, 0) || 1
  let point = ((h >>> 0) % 1000) / 1000 * total
  for (const [label, w] of Object.entries(weights)) { if (point < w) return label; point -= w }
  return Object.keys(weights)[0] ?? 'A'
}

/** When does a Wait node release? Fixed time, or until a time of day (Pakistan time). */
export function waitUntil(cfg: { minutes?: number; hours?: number; days?: number; until_time?: string }, now: Date): Date {
  let t = addDays(addHours(addMinutes(now, cfg.minutes ?? 0), cfg.hours ?? 0), cfg.days ?? 0)
  if (cfg.until_time) {
    const target = parseHHMM(cfg.until_time)
    const cur = pktMinuteOfDay(t)
    const diff = (target - cur + 1440) % 1440
    t = addMinutes(t, diff === 0 && !(cfg.minutes || cfg.hours || cfg.days) ? 1440 : diff)
  }
  return t
}

/** Validation used by "check before publishing": blocks with missing settings or content. */
export function validateJourney(nodes: NodeRow[], edges: EdgeRow[]): string[] {
  const problems: string[] = []
  if (!nodes.some((n) => n.type === 'trigger')) problems.push('Journey needs a Trigger block')
  for (const n of nodes) {
    const c = n.config ?? {}
    if (n.type === 'send' && !c.channel) problems.push(`Send block "${n.key}": channel missing`)
    if (n.type === 'send' && !c.template_id && !c.content) problems.push(`Send block "${n.key}": content missing`)
    if (n.type === 'wait' && !(c.minutes || c.hours || c.days || c.until_time)) problems.push(`Wait block "${n.key}": duration missing`)
    if (n.type === 'wait_event' && !c.event) problems.push(`Wait-for-event block "${n.key}": event missing`)
    if (n.type === 'condition' && !c.rules) problems.push(`Condition block "${n.key}": rule missing`)
    if (n.type === 'condition' && !(edges.some((e) => e.from_key === n.key && e.label === 'yes') && edges.some((e) => e.from_key === n.key && e.label === 'no'))) problems.push(`Condition block "${n.key}": needs Yes and No branches`)
    if (n.type === 'webhook' && !c.url) problems.push(`Webhook block "${n.key}": URL missing`)
    if (n.type === 'update_profile' && !c.set && !c.tag) problems.push(`Update profile block "${n.key}": nothing to set`)
    if (n.type !== 'exit' && n.type !== 'condition' && n.type !== 'ab_split' && !edges.some((e) => e.from_key === n.key)) problems.push(`Block "${n.key}" has no next step (add an Exit block)`)
  }
  return problems
}

// ---------------------------------------------------------------- enrollment
function triggerMatches(j: JourneyRow, ev: TriggerEvent): boolean {
  if (j.trigger.kind && j.trigger.kind !== 'event') return false
  if (j.trigger.event !== ev.name) return false
  return Object.entries(j.trigger.where ?? {}).every(([k, v]) => String(ev.properties?.[k]).toLowerCase() === String(v).toLowerCase())
}

export async function enrollFromEvent(env: Env, db: Db, ev: TriggerEvent & { eventKey: string }): Promise<number> {
  const journeys = await db.select<JourneyRow>('journeys', { where: { status: 'active', type: 'event' } })
  let n = 0
  for (const j of journeys.filter((x) => x.published_version > 0 && triggerMatches(x, ev))) {
    if (await enrollCustomer(env, db, j, ev.customerId, { ...(ev.properties ?? {}), _event_key: ev.eventKey })) n++
  }
  return n
}

export async function enrollCustomer(_env: Env, db: Db, j: JourneyRow, customerId: string, context: Record<string, unknown> = {}): Promise<string | null> {
  if (j.status !== 'active' || j.published_version < 1) return null
  const history = await db.select<{ status: string; exited_at: string | null; entered_at: string; context?: { _event_key?: string } | null }>('journey_enrollments', { where: { journey_id: j.id, customer_id: customerId }, order: ['entered_at', 'desc'], limit: 1 })
  const last = history[0]
  if (last) {
    if (last.status === 'active' || last.status === 'waiting') return null
    if (context._event_key && last.context?._event_key === context._event_key) return null // this very event already enrolled the customer (redelivery / re-dispatch)
    const re = j.entry.reentry
    if (!re?.allowed) return null // no re-entry
    const since = new Date(last.exited_at ?? last.entered_at).getTime()
    if (re.after_days && Date.now() - since < re.after_days * 86_400_000) return null
  }
  if (j.entry.allow_while_in_other === false) {
    const other = await db.select('journey_enrollments', { where: { customer_id: customerId, status: { in: ['active', 'waiting'] } }, limit: 1 })
    if (other.length) return null
  }
  if (j.segment_id && !(await segmentContains(db, j.segment_id, customerId))) return null

  const nodes = await db.select<NodeRow>('journey_nodes', { where: { journey_id: j.id, version: j.published_version } })
  const trigger = nodes.find((n) => n.type === 'trigger')
  const edges = await db.select<EdgeRow>('journey_edges', { where: { journey_id: j.id, version: j.published_version } })
  const first = trigger ? nextKey(edges, trigger.key) : null
  const rows = await db.insert<{ id: string }>('journey_enrollments', {
    journey_id: j.id, version: j.published_version, customer_id: customerId, status: 'active', current_node_key: first, next_run_at: new Date().toISOString(), context,
  }).catch((e) => { if (isUniqueViolation(e)) return [] as Array<{ id: string }>; throw e }) // the unique index is partial (active/waiting only): lost a race to a concurrent enrollment
  const id = rows[0]?.id ?? null
  if (id && trigger) await db.insert('journey_node_visits', { enrollment_id: id, journey_id: j.id, node_key: trigger.key, outcome: 'moved', left_at: new Date().toISOString() })
  return id
}

/** Wake enrollments that wait for this event (Wait for event block). */
export async function resumeWaitingForEvent(_env: Env, db: Db, ev: TriggerEvent): Promise<void> {
  const waiting = await db.select<EnrollmentRow>('journey_enrollments', { where: { customer_id: ev.customerId, status: 'waiting' } })
  for (const e of waiting) {
    const w = e.wait_event
    if (!w || w.event !== ev.name) continue
    const ok = (w.properties ?? []).every((p) => String(ev.properties?.[p.field]).toLowerCase() === String(p.value).toLowerCase())
    if (!ok) continue
    await db.update('journey_enrollments', { id: e.id, status: 'waiting' }, { status: 'active', current_node_key: w.on_event, wait_event: null, next_run_at: new Date().toISOString() })
  }
}

// ---------------------------------------------------------------- runner
// Cron (every minute) -> enqueueDueEnrollments puts {enrollmentId} on the pgmq `journey_step` queue; the drain loop calls
// processEnrollment per message. The claim inside processEnrollment makes duplicate queue entries harmless.
export const ENROLLMENT_LEASE_SECONDS = 120

export async function enqueueDueEnrollments(db: Db, limit = 500, queue: Queue = new PgmqQueue(db)): Promise<number> {
  const nowIso = new Date().toISOString()
  const cutoff = new Date(Date.now() - ENROLLMENT_LEASE_SECONDS * 1000).toISOString()
  // Only rows not enqueued during the last lease: with a backlog the same rows are NOT re-enqueued every minute (queue_stamp, migration 0012).
  // A lost queue entry is picked up again once the stamp is older than the lease.
  const base = { status: { in: ['active', 'waiting'] }, next_run_at: { lte: nowIso } }
  const fresh = await db.select<{ id: string }>('journey_enrollments', { where: { ...base, queue_stamp: null }, columns: 'id', order: ['next_run_at', 'asc'], limit })
  const stale = fresh.length < limit ? await db.select<{ id: string }>('journey_enrollments', { where: { ...base, queue_stamp: { lt: cutoff } }, columns: 'id', order: ['next_run_at', 'asc'], limit: limit - fresh.length }) : []
  const due = [...fresh, ...stale]
  if (!due.length) return 0
  await queue.sendBatch(QUEUES.journeyStep, due.map((e) => ({ enrollmentId: e.id }) satisfies JourneyJob))
  await db.update('journey_enrollments', { id: { in: due.map((e) => e.id) } }, { queue_stamp: nowIso })
  return due.length
}

/** Runs one enrollment's due step(s). Returns 'skipped' when someone else holds the claim or it is no longer due. */
export async function processEnrollment(env: Env, db: Db, enrollmentId: string): Promise<'processed' | 'skipped' | 'paused' | 'error'> {
  // claim: push next_run_at forward so concurrent copies of this job skip; every path below sets the real next_run_at
  const now = new Date()
  const claimed = await db.update<EnrollmentRow>('journey_enrollments', { id: enrollmentId, status: { in: ['active', 'waiting'] }, next_run_at: { lte: now.toISOString() } }, { next_run_at: new Date(now.getTime() + ENROLLMENT_LEASE_SECONDS * 1000).toISOString() })
  const e = claimed[0]
  if (!e) return 'skipped'
  const journey = await one<JourneyRow>(db, 'journeys', { id: e.journey_id })
  if (!journey) return 'skipped'
  if (journey.status === 'paused') { await db.update('journey_enrollments', { id: e.id }, { next_run_at: new Date(Date.now() + 5 * 60_000).toISOString() }); return 'paused' } // frozen, not lost
  const nodes = await db.select<NodeRow>('journey_nodes', { where: { journey_id: e.journey_id, version: e.version } })
  const edges = await db.select<EdgeRow>('journey_edges', { where: { journey_id: e.journey_id, version: e.version } })
  try {
    await advance(env, db, e, journey, nodes, edges)
    return 'processed'
  } catch (err) {
    const attempts = e.attempts + 1
    await db.update('journey_enrollments', { id: e.id }, {
      attempts, last_error: String(err instanceof Error ? err.message : err).slice(0, 300),
      next_run_at: new Date(Date.now() + Math.min(60, 2 ** attempts) * 60_000).toISOString(), ...(attempts >= 8 ? { status: 'failed' } : {}),
    })
    if (attempts >= 8) await notify(env, db, { type: 'journey_paused', title: `Journey "${journey.name}" has a stuck customer`, body: String(err).slice(0, 300), severity: 'warning' }).catch(() => undefined)
    return 'error'
  }
}

async function leave(db: Db, e: EnrollmentRow, key: string, outcome: string): Promise<void> {
  await db.update('journey_node_visits', { enrollment_id: e.id, node_key: key, left_at: null }, { left_at: new Date().toISOString(), outcome })
}
async function arrive(db: Db, e: EnrollmentRow, key: string): Promise<void> {
  await db.insert('journey_node_visits', { enrollment_id: e.id, journey_id: e.journey_id, node_key: key })
}

/** Exit criteria, e.g. leave the cart journey as soon as the customer orders. */
async function exitCriteriaMet(db: Db, j: JourneyRow, e: EnrollmentRow): Promise<string | null> {
  for (const c of j.exit_criteria ?? []) {
    const evs = await db.select<{ properties: Record<string, unknown> }>('events', { where: { customer_id: e.customer_id, name: c.event, occurred_at: { gte: e.entered_at } }, columns: 'properties', limit: 50 })
    if (evs.some((x) => (c.properties ?? []).every((p) => String(x.properties?.[p.field]).toLowerCase() === String(p.value).toLowerCase()))) return c.event
  }
  return null
}

async function advance(env: Env, db: Db, e: EnrollmentRow, j: JourneyRow, nodes: NodeRow[], edges: EdgeRow[]): Promise<void> {
  const exitEvent = await exitCriteriaMet(db, j, e)
  if (exitEvent) {
    await db.update('journey_enrollments', { id: e.id }, { status: 'exited', exited_at: new Date().toISOString(), exit_reason: `exit criteria: ${exitEvent}`, next_run_at: null, wait_event: null })
    if (e.current_node_key) await leave(db, e, e.current_node_key, 'exited')
    return
  }
  const customer = await one<CustomerRow>(db, 'customers', { id: e.customer_id })
  if (!customer || customer.merged_into) { await db.update('journey_enrollments', { id: e.id }, { status: 'exited', exited_at: new Date().toISOString(), exit_reason: 'customer_removed', next_run_at: null }); return }

  // a waiting enrollment that reached its time limit takes the "timeout" path
  let key = e.current_node_key
  if (e.status === 'waiting' && e.wait_event) {
    if (new Date(e.wait_event.timeout_at).getTime() > Date.now()) { await db.update('journey_enrollments', { id: e.id }, { next_run_at: e.wait_event.timeout_at }); return }
    key = e.wait_event.on_timeout
    await db.update('journey_enrollments', { id: e.id }, { status: 'active', wait_event: null })
  }

  for (let step = 0; step < 25 && key; step++) {
    const node = nodes.find((n) => n.key === key)
    if (!node) break
    await arrive(db, e, node.key)
    const c = node.config ?? {}
    let next: string | null = null
    switch (node.type) {
      case 'trigger': next = nextKey(edges, node.key); break
      case 'send': {
        const spec: ContentSpec = { channel: c.channel, templateId: c.template_id, inline: c.content, discount: c.discount, fallbackToSms: c.fallback_sms }
        const order = e.context?.order_id ? await loadOrderVars(db, String(e.context.order_id)) : undefined
        const built = await buildContent(env, db, spec, customer, order)
        const purpose = c.purpose === 'transactional' ? 'transactional' : 'marketing'
        await enqueueMessage(env, db, {
          idempotencyKey: `j:${e.id}:${node.key}`, customerId: customer.id, channel: c.channel, purpose, payload: built.payload, templateId: built.templateId,
          journeyId: j.id, journeyNodeKey: node.key, enrollmentId: e.id, orderId: e.context?.order_id ? String(e.context.order_id) : null,
          applyQuietHours: purpose === 'marketing' && j.schedule?.quiet_hours !== false, fallbackToSms: !!c.fallback_sms,
        })
        next = nextKey(edges, node.key)
        break
      }
      case 'wait': {
        const until = waitUntil(c, new Date())
        const after = nextKey(edges, node.key)
        await leave(db, e, node.key, 'waiting')
        await db.update('journey_enrollments', { id: e.id }, { status: 'waiting', current_node_key: after, next_run_at: until.toISOString(), attempts: 0 })
        return
      }
      case 'wait_event': {
        const timeout = waitUntil({ minutes: c.timeout?.minutes, hours: c.timeout?.hours ?? 24, days: c.timeout?.days }, new Date())
        const w: WaitEvent = { event: c.event, timeout_at: timeout.toISOString(), on_event: nextKey(edges, node.key, 'event') ?? nextKey(edges, node.key, 'next'), on_timeout: nextKey(edges, node.key, 'timeout'), properties: c.properties }
        await db.update('journey_enrollments', { id: e.id }, { status: 'waiting', current_node_key: node.key, wait_event: w, next_run_at: timeout.toISOString(), attempts: 0 })
        return
      }
      case 'condition': {
        const rules = c.rules as RuleGroup
        const facts = (await loadFactsBatch(db, [customer.id], eventNamesIn(rules), [], new Date())).get(customer.id)
        if (facts) for (const [k, v] of Object.entries(e.context ?? {})) facts.attrs[`ctx.${k}`] = v // e.g. ctx.payment_method
        next = nextKey(edges, node.key, facts && evaluateGroup(rules, facts, new Date()) ? 'yes' : 'no')
        break
      }
      case 'ab_split': next = nextKey(edges, node.key, pickBranch(e.id + node.key, c.weights ?? { A: 50, B: 50 })); break
      case 'update_profile': {
        const patch: Record<string, unknown> = {}
        const custom = { ...(customer.custom as Record<string, unknown>) }
        for (const [field, value] of Object.entries((c.set ?? {}) as Record<string, unknown>)) {
          if (['city', 'language', 'gender'].includes(field)) patch[field] = value
          else custom[field] = value
        }
        if (c.tag) custom.tags = [...new Set([...((custom.tags as string[] | undefined) ?? []), String(c.tag)])]
        patch.custom = custom
        await db.update('customers', { id: customer.id }, patch)
        next = nextKey(edges, node.key)
        break
      }
      case 'webhook': {
        const res = await httpFetch(String(c.url), { method: c.method ?? 'POST', headers: { 'Content-Type': 'application/json', ...(c.headers ?? {}) }, body: JSON.stringify({ journey_id: j.id, customer_id: customer.id, context: e.context, ...(c.body ?? {}) }) })
        if (!res.ok && res.status >= 500) throw new Error(`webhook ${res.status}`) // retried with backoff
        next = nextKey(edges, node.key)
        break
      }
      case 'exit':
        await leave(db, e, node.key, 'exited')
        await db.update('journey_enrollments', { id: e.id }, { status: 'completed', exited_at: new Date().toISOString(), exit_reason: 'exit block', next_run_at: null, current_node_key: node.key })
        return
    }
    await leave(db, e, node.key, next ? 'moved' : 'dropped')
    key = next
  }
  await db.update('journey_enrollments', { id: e.id }, { status: 'completed', exited_at: new Date().toISOString(), exit_reason: 'end of flow', next_run_at: null })
}

async function loadOrderVars(db: Db, orderId: string) {
  const o = await one<{ order_number: string | null; total: number; tracking_url: string | null; courier: string | null; shipping_address: Record<string, unknown>; city: string | null }>(db, 'orders', { id: orderId })
  if (!o) return undefined
  const items = await db.select<{ title: string | null; quantity: number }>('order_items', { where: { order_id: orderId }, columns: 'title,quantity' })
  return { number: o.order_number, total: Number(o.total), items: items.map((i) => `${i.quantity} x ${i.title}`).join(', '), tracking_link: o.tracking_url, courier: o.courier, address: [o.shipping_address?.address1, o.city].filter(Boolean).join(', '), last_product: items[0]?.title ?? null }
}

// ---------------------------------------------------------------- scheduled entry (one-time / periodic / date triggers)
/** One Time + Periodic journeys: take in whoever matches the segment at that moment. */
export async function runScheduledJourneys(env: Env, db: Db): Promise<number> {
  const now = new Date()
  const due = await db.select<JourneyRow>('journeys', { where: { status: 'active', next_run_at: { lte: now.toISOString() } } })
  let entered = 0
  for (const j of due) {
    if (!j.segment_id) continue
    // (re)evaluate membership first so entries use fresh data
    const members = await selectAll<{ customer_id: string }>(db, 'segment_members', { where: { segment_id: j.segment_id }, columns: 'customer_id' }, 1000, 100_000)
    for (const m of members) if (await enrollCustomer(env, db, j, m.customer_id, { run: now.toISOString() })) entered++
    const next = j.type === 'periodic' ? nextPeriodic(j.periodic, now) : null
    await db.update('journeys', { id: j.id }, { next_run_at: next?.toISOString() ?? null })
  }
  // date triggers (birthday: 7 days before) are enrolled daily by the birthday scanner
  return entered
}

export function nextPeriodic(p: { frequency?: string; time?: string } | null, from: Date): Date | null {
  if (!p) return null
  const step = p.frequency === 'weekly' ? 7 : p.frequency === 'hourly' ? 0 : 1
  if (p.frequency === 'hourly') return addHours(from, 1)
  const t = new Date(from.getTime() + step * 86_400_000)
  if (p.time) {
    const m = parseHHMM(p.time)
    const cur = pktMinuteOfDay(t)
    return addMinutes(t, m - cur)
  }
  return t
}

/** Birthday journey: enroll customers whose birthday is in exactly 7 days (runs daily). */
export async function enrollBirthdays(env: Env, db: Db, daysBefore = 7): Promise<number> {
  const journeys = (await db.select<JourneyRow>('journeys', { where: { status: 'active' } })).filter((j) => j.trigger.kind === 'date' && (j.trigger as { field?: string }).field === 'birthday')
  if (!journeys.length) return 0
  const target = addDays(new Date(), daysBefore)
  const mmdd = `${String(new Date(target.getTime() + 5 * 3_600_000).getUTCMonth() + 1).padStart(2, '0')}-${String(new Date(target.getTime() + 5 * 3_600_000).getUTCDate()).padStart(2, '0')}`
  const people = await selectAll<{ id: string; birthday: string }>(db, 'customers', { where: { birthday: { notNull: true }, merged_into: null }, columns: 'id,birthday' }, 1000, 200_000)
  let n = 0
  for (const p of people.filter((x) => x.birthday.slice(5) === mmdd)) for (const j of journeys) if (await enrollCustomer(env, db, j, p.id, { birthday: p.birthday })) n++
  return n
}

/** Cart / checkout abandonment: no checkout within the delay -> emit the trigger events. */
export async function scanAbandonedCarts(_env: Env, db: Db, trigger: (customerId: string, name: string, props: Record<string, unknown>, key: string) => Promise<void>): Promise<number> {
  const now = Date.now()
  const cutoff = (min: number) => new Date(now - min * 60_000).toISOString()
  let n = 0
  // carts idle 60 min = "Abandoned Cart" (added to cart, no checkout in 1 hour); checkouts idle 30 min = "Abandoned Checkout"
  for (const [kind, minutes, name] of [['cart', 60, 'Cart Abandoned'], ['checkout', 30, 'Checkout Abandoned']] as const) {
    const carts = await db.select<{ id: string; customer_id: string | null; total: number; items: unknown; recovery_url: string | null }>('carts', { where: { kind, status: 'open', updated_at: { lte: cutoff(minutes) } }, limit: 200 })
    for (const c of carts) {
      await db.update('carts', { id: c.id, status: 'open' }, { status: 'abandoned' })
      if (c.customer_id) { await trigger(c.customer_id, name, { cart_id: c.id, total: c.total, items: c.items, recovery_url: c.recovery_url }, `cart:${c.id}:${kind}`); n++ }
    }
  }
  return n
}

