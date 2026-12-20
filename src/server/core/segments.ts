// Segment rule engine: AND/OR rule groups evaluated against a customer's "facts".
// Rules mirror the builder toolbar: Did Event, Did not do Event, Have Attribute, And, Or, Date, Property, Occurred, Time.

export type DateCond =
  | { type: 'exactly_days_ago'; n: number }
  | { type: 'in_last_days'; n: number }
  | { type: 'before'; date: string }
  | { type: 'after'; date: string }
  | { type: 'between'; from: string; to: string }

export type PropOp = 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains' | 'in' | 'exists'
export interface PropCond { field: string; op: PropOp; value?: unknown }
export type AttrOp = PropOp | 'not_exists' | 'within_days' | 'older_than_days'
export type Cmp = 'gte' | 'gt' | 'eq' | 'lte' | 'lt'

export type SegmentRule =
  | { kind: 'did_event'; event: string; properties?: PropCond[]; date?: DateCond; count?: { op: Cmp; value: number } }
  | { kind: 'not_event'; event: string; properties?: PropCond[]; date?: DateCond }
  | { kind: 'attribute'; field: string; op: AttrOp; value?: unknown }
  | { kind: 'bought'; product?: string; category?: string; collection?: string; channel?: 'online' | 'in-store'; date?: DateCond }
  | { kind: 'engaged'; channel: string; action: 'opened' | 'clicked' | 'replied'; within_days: number; negate?: boolean }
  | { kind: 'segment'; segmentId: string }
export type RuleItem = SegmentRule | RuleGroup
export interface RuleGroup { op: 'and' | 'or'; items: RuleItem[] }

export interface EventFact { at: string; properties: Record<string, unknown> }
export interface PurchaseFact { productId?: string; category?: string; collection?: string; channel: 'online' | 'in-store'; at: string }

/** Everything the engine needs about one customer. Loaded in bulk by jobs/segments.ts from customer_facts + events. */
export interface CustomerFacts {
  attrs: Record<string, unknown> // flat columns of the customer_facts view (+ derived)
  events: Record<string, EventFact[]> // event name -> occurrences (recent window)
  purchases: PurchaseFact[]
  segments: Set<string> // ids of saved segments the customer is in (for "+ Add Segment")
}

const DAY = 86_400_000

/** Calendar day (Pakistan time) as an integer for "exactly N days ago" comparisons. */
function pktDayNumber(ms: number): number {
  return Math.floor((ms + 5 * 3_600_000) / DAY)
}

export function matchDate(atIso: string, cond: DateCond | undefined, now: Date): boolean {
  if (!cond) return true
  const at = new Date(atIso).getTime()
  if (Number.isNaN(at)) return false
  switch (cond.type) {
    case 'exactly_days_ago': return pktDayNumber(now.getTime()) - pktDayNumber(at) === cond.n
    case 'in_last_days': return at <= now.getTime() && now.getTime() - at <= cond.n * DAY
    case 'before': return at < new Date(cond.date).getTime()
    case 'after': return at > new Date(cond.date).getTime()
    case 'between': return at >= new Date(cond.from).getTime() && at <= new Date(cond.to).getTime()
  }
}

function cmp(op: Cmp, a: number, b: number): boolean {
  return op === 'gte' ? a >= b : op === 'gt' ? a > b : op === 'eq' ? a === b : op === 'lte' ? a <= b : a < b
}

function compare(op: PropOp | 'not_exists', actual: unknown, expected: unknown): boolean {
  const exists = actual !== null && actual !== undefined && actual !== ''
  switch (op) {
    case 'exists': return exists
    case 'not_exists': return !exists
    case 'eq': return exists && String(actual).toLowerCase() === String(expected).toLowerCase()
    case 'neq': return !exists || String(actual).toLowerCase() !== String(expected).toLowerCase()
    case 'gt': return exists && Number(actual) > Number(expected)
    case 'gte': return exists && Number(actual) >= Number(expected)
    case 'lt': return exists && Number(actual) < Number(expected)
    case 'lte': return exists && Number(actual) <= Number(expected)
    case 'contains': return exists && String(actual).toLowerCase().includes(String(expected).toLowerCase())
    case 'in': return exists && Array.isArray(expected) && expected.map((x) => String(x).toLowerCase()).includes(String(actual).toLowerCase())
  }
}

function getAttr(facts: CustomerFacts, field: string): unknown {
  if (field.startsWith('custom.')) return (facts.attrs.custom as Record<string, unknown> | undefined)?.[field.slice(7)]
  if (field === 'cod_bad_orders') return Number(facts.attrs.cod_refused ?? 0) + Number(facts.attrs.cod_returned ?? 0)
  if (field.startsWith('consent.')) return facts.attrs[`consent_${field.slice(8)}`]
  return facts.attrs[field]
}

function eventMatches(e: EventFact, properties: PropCond[] | undefined): boolean {
  return (properties ?? []).every((p) => compare(p.op, e.properties[p.field], p.value))
}

export function evaluateRule(rule: SegmentRule, f: CustomerFacts, now: Date): boolean {
  switch (rule.kind) {
    case 'did_event': {
      const hits = (f.events[rule.event] ?? []).filter((e) => eventMatches(e, rule.properties) && matchDate(e.at, rule.date, now))
      return rule.count ? cmp(rule.count.op, hits.length, rule.count.value) : hits.length > 0
    }
    case 'not_event': {
      const hits = (f.events[rule.event] ?? []).filter((e) => eventMatches(e, rule.properties) && matchDate(e.at, rule.date, now))
      return hits.length === 0
    }
    case 'attribute': {
      const actual = getAttr(f, rule.field)
      if (rule.op === 'within_days') return actual != null && matchDate(String(actual), { type: 'in_last_days', n: Number(rule.value) }, now)
      if (rule.op === 'older_than_days') return actual != null && now.getTime() - new Date(String(actual)).getTime() > Number(rule.value) * DAY
      if (typeof actual === 'boolean' && (rule.op === 'eq' || rule.op === 'neq')) return rule.op === 'eq' ? actual === Boolean(rule.value) : actual !== Boolean(rule.value)
      return compare(rule.op, actual, rule.value)
    }
    case 'bought': {
      return f.purchases.some((p) =>
        (!rule.product || p.productId === rule.product) &&
        (!rule.category || p.category?.toLowerCase() === rule.category.toLowerCase()) &&
        (!rule.collection || p.collection?.toLowerCase() === rule.collection.toLowerCase()) &&
        (!rule.channel || p.channel === rule.channel) &&
        matchDate(p.at, rule.date, now))
    }
    case 'engaged': {
      const eng = (f.attrs.last_engagement as Record<string, Record<string, string | undefined>> | undefined)?.[rule.channel]
      const at = eng?.[`${rule.action}_at`]
      const did = !!at && matchDate(at, { type: 'in_last_days', n: rule.within_days }, now)
      return rule.negate ? !did : did
    }
    case 'segment':
      return f.segments.has(rule.segmentId)
  }
}

export function isGroup(i: RuleItem): i is RuleGroup {
  return (i as RuleGroup).items !== undefined
}

/** An empty group matches nobody (a segment must be explicit). */
export function evaluateGroup(group: RuleGroup, f: CustomerFacts, now: Date): boolean {
  if (!group.items.length) return false
  const test = (i: RuleItem) => (isGroup(i) ? evaluateGroup(i, f, now) : evaluateRule(i, f, now))
  return group.op === 'and' ? group.items.every(test) : group.items.some(test)
}

/** All event names a rule tree references (so the loader fetches only those). */
export function eventNamesIn(group: RuleGroup): string[] {
  const out = new Set<string>()
  const walk = (i: RuleItem) => {
    if (isGroup(i)) i.items.forEach(walk)
    else if (i.kind === 'did_event' || i.kind === 'not_event') out.add(i.event)
  }
  walk(group)
  return [...out]
}

export function referencedSegments(group: RuleGroup): string[] {
  const out = new Set<string>()
  const walk = (i: RuleItem) => {
    if (isGroup(i)) i.items.forEach(walk)
    else if (i.kind === 'segment') out.add(i.segmentId)
  }
  walk(group)
  return [...out]
}

/** Reach per channel from facts (marketing consent + address + channel specific validity). */
export function reachOf(attrs: Record<string, unknown>, pushTokens = 0): Record<string, number> {
  const has = (k: string) => (attrs[k] ? 1 : 0)
  return {
    whatsapp: attrs.consent_whatsapp && attrs.phone && attrs.whatsapp_valid !== false ? 1 : 0,
    sms: has('consent_sms') && has('phone'),
    email: has('consent_email') && has('email'),
    push: attrs.consent_push && pushTokens > 0 ? 1 : 0,
  }
}
