// Segment rules: the segment builder's rule list (UI model) <-> the rule tree the segment engine evaluates (src/server/core/segments.ts).
// A saved segment stores the engine tree in `segments.rules` plus the builder's own list under `ui`, so the builder
// reopens exactly as it was left and the nightly refresh (jobs/segments.ts) evaluates the same rules. Pure: no database.
import { z } from 'zod'
import type { AttrOp, Cmp, DateCond as EngineDate, PropCond, PropOp, RuleGroup, RuleItem, SegmentRule } from '../core/segments'

// ---------------------------------------------------------------- the builder's model (mirrors src/features/audience/rules.ts)
const dateCond = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('any') }),
  z.object({ kind: z.literal('exactly'), n: z.number().int().min(0).max(3650) }),
  z.object({ kind: z.literal('within'), n: z.number().int().min(0).max(3650) }),
  z.object({ kind: z.literal('before'), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
  z.object({ kind: z.literal('after'), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
  z.object({ kind: z.literal('between'), from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
])
const base = { id: z.string().max(40), join: z.enum(['and', 'or']) }
const eventRule = z.object({
  ...base,
  type: z.enum(['did', 'didnt']),
  event: z.string().min(1).max(80),
  date: dateCond,
  props: z.array(z.object({ prop: z.string().min(1).max(60), op: z.string().max(12), value: z.string().max(200) })).max(10),
  occurred: z.object({ op: z.enum(['>=', '=', '<=']), n: z.number().int().min(0).max(100000) }).optional(),
})
const attrRule = z.object({ ...base, type: z.literal('attr'), attr: z.string().min(1).max(40), op: z.string().max(12), value: z.string().max(200), value2: z.string().max(200).optional() })
const segRule = z.object({ ...base, type: z.literal('segment'), segmentId: z.string().min(1).max(60) })
export const uiRuleSchema = z.union([eventRule, attrRule, segRule])
export const uiRulesSchema = z.array(uiRuleSchema).min(1, 'add at least one rule').max(40)
export type UiRule = z.infer<typeof uiRuleSchema>
type UiEventRule = z.infer<typeof eventRule>
type UiAttrRule = z.infer<typeof attrRule>

/** A rule the engine cannot evaluate. The message is shown to the person building the segment. */
export class RuleError extends Error {}

// ---------------------------------------------------------------- attributes: builder key -> customer_facts column
type AttrType = 'exists' | 'enum' | 'number' | 'days' | 'bool'
const ATTRS: Record<string, { field: string; type: AttrType }> = {
  email: { field: 'email', type: 'exists' },
  phone: { field: 'phone', type: 'exists' },
  city: { field: 'city', type: 'enum' },
  gender: { field: 'gender', type: 'enum' },
  language: { field: 'language', type: 'enum' },
  signup: { field: 'signup_at', type: 'days' },
  pref_size: { field: 'custom.Preferred size', type: 'enum' },
  referral: { field: 'custom.Referral source', type: 'enum' },
  total_orders: { field: 'total_orders', type: 'number' },
  total_spent: { field: 'total_spent', type: 'number' },
  aov: { field: 'aov', type: 'number' },
  first_order: { field: 'first_order_at', type: 'days' },
  last_order: { field: 'last_order_at', type: 'days' },
  days_since_order: { field: 'days_since_last_order', type: 'number' },
  online_orders: { field: 'online_orders', type: 'number' },
  instore_orders: { field: 'instore_orders', type: 'number' },
  spend_rank: { field: 'spent_percentile', type: 'number' }, // special: "top N%" <-> percentile 0..1
  cod_orders: { field: 'cod_orders', type: 'number' },
  cod_bad: { field: 'cod_bad_orders', type: 'number' },
  cod_rate: { field: 'cod_return_rate', type: 'number' },
  rfm_r: { field: 'rfm_r', type: 'number' },
  rfm_f: { field: 'rfm_f', type: 'number' },
  rfm_m: { field: 'rfm_m', type: 'number' },
  lifecycle: { field: 'lifecycle', type: 'enum' },
  optin_whatsapp: { field: 'consent_whatsapp', type: 'bool' },
  optin_sms: { field: 'consent_sms', type: 'bool' },
  optin_email: { field: 'consent_email', type: 'bool' },
  optin_push: { field: 'consent_push', type: 'bool' },
}
export const SUPPORTED_ATTRS = Object.keys(ATTRS)

const NUM_OPS: Record<string, PropOp> = { '>=': 'gte', '>': 'gt', '=': 'eq', '<=': 'lte', '<': 'lt', '!=': 'neq' }
const PROP_OPS: Record<string, PropOp> = { is: 'eq', '=': 'eq', 'is not': 'neq', contains: 'contains', '>': 'gt', '>=': 'gte', '<': 'lt', '<=': 'lte' }
const CMP: Record<'>=' | '=' | '<=', Cmp> = { '>=': 'gte', '=': 'eq', '<=': 'lte' }

const num = (v: string | undefined, what: string): number => {
  const n = Number(v)
  if (v === undefined || v === '' || !Number.isFinite(n)) throw new RuleError(`${what}: enter a number`)
  return n
}
const attrRuleOut = (field: string, op: AttrOp, value?: unknown): SegmentRule => ({ kind: 'attribute', field, op, ...(value !== undefined ? { value } : {}) })

function attrToEngine(r: UiAttrRule): RuleItem {
  const def = ATTRS[r.attr]
  if (!def) throw new RuleError(`The attribute "${r.attr}" cannot be used in a segment`)
  const label = r.attr
  switch (def.type) {
    case 'exists': return attrRuleOut(def.field, r.op === 'not_exists' ? 'not_exists' : 'exists')
    case 'enum': return attrRuleOut(def.field, r.op === 'is_not' ? 'neq' : 'eq', r.value)
    case 'bool': return attrRuleOut(def.field, 'eq', r.value === 'yes')
    case 'days': {
      if (r.op === 'within') return attrRuleOut(def.field, 'within_days', num(r.value, label))
      if (r.op === 'older') return attrRuleOut(def.field, 'older_than_days', num(r.value, label))
      if (r.op === 'never') return attrRuleOut(def.field, 'not_exists')
      throw new RuleError(`"${label}" supports "in the last N days", "more than N days ago" and "is empty"`)
    }
    case 'number': {
      if (r.attr === 'spend_rank') {
        // "top N%" -> percentile >= 1 - N/100 (the VIP segment stores 0.9 for the top 10%)
        const n = num(r.value, label)
        const p = Math.round((1 - n / 100) * 10000) / 10000
        if (r.op === '<=') return attrRuleOut(def.field, 'gte', p)
        if (r.op === '<') return attrRuleOut(def.field, 'gt', p)
        if (r.op === '>=') return attrRuleOut(def.field, 'lte', p)
        if (r.op === '>') return attrRuleOut(def.field, 'lt', p)
        throw new RuleError('Spend rank supports ≤, <, ≥ and > only')
      }
      if (r.op === 'between') {
        const a = num(r.value, label)
        const b = num(r.value2, label)
        return { op: 'and', items: [attrRuleOut(def.field, 'gte', Math.min(a, b)), attrRuleOut(def.field, 'lte', Math.max(a, b))] }
      }
      const op = NUM_OPS[r.op]
      if (!op) throw new RuleError(`"${label}": unknown condition ${r.op}`)
      return attrRuleOut(def.field, op, num(r.value, label))
    }
  }
}

const PKT = '+05:00' // dates in the builder are Pakistan calendar days
function dateToEngine(d: UiEventRule['date']): EngineDate | undefined {
  switch (d.kind) {
    case 'any': return undefined
    case 'exactly': return { type: 'exactly_days_ago', n: d.n }
    case 'within': return { type: 'in_last_days', n: d.n }
    case 'before': return { type: 'before', date: `${d.date}T00:00:00${PKT}` }
    case 'after': return { type: 'after', date: `${d.date}T23:59:59${PKT}` }
    case 'between': return { type: 'between', from: `${d.from}T00:00:00${PKT}`, to: `${d.to}T23:59:59${PKT}` }
  }
}

function eventToEngine(r: UiEventRule): RuleItem {
  const properties: PropCond[] = r.props.map((p) => {
    const op = PROP_OPS[p.op]
    if (!op) throw new RuleError(`Property "${p.prop}": unknown condition ${p.op}`)
    return { field: p.prop, op, value: ['gt', 'gte', 'lt', 'lte'].includes(op) ? num(p.value, p.prop) : p.value }
  })
  const date = dateToEngine(r.date)
  const common = { event: r.event, ...(properties.length ? { properties } : {}), ...(date ? { date } : {}) }
  if (r.type === 'didnt') return { kind: 'not_event', ...common }
  const isDefault = !r.occurred || (r.occurred.op === '>=' && r.occurred.n === 1)
  return { kind: 'did_event', ...common, ...(isDefault ? {} : { count: { op: CMP[r.occurred!.op], value: r.occurred!.n } }) }
}

const ruleToEngine = (r: UiRule): RuleItem => (r.type === 'segment' ? { kind: 'segment', segmentId: r.segmentId } : r.type === 'attr' ? attrToEngine(r) : eventToEngine(r))

/** Builder list -> engine tree. AND binds tighter than OR (as in the builder): "a AND b OR c" is "(a AND b) OR c". */
export function toEngineRules(ui: UiRule[]): RuleGroup {
  const chunks: RuleItem[][] = []
  ui.forEach((r, i) => {
    const item = ruleToEngine(r)
    if (i === 0 || r.join === 'or') chunks.push([item])
    else chunks[chunks.length - 1]!.push(item)
  })
  if (chunks.length === 1) return { op: 'and', items: chunks[0]! }
  return { op: 'or', items: chunks.map((c): RuleItem => (c.length === 1 ? c[0]! : { op: 'and', items: c })) }
}

/** What goes into segments.rules: the engine tree plus the builder's list (the engine ignores extra keys). */
export const storedRules = (ui: UiRule[]): RuleGroup & { ui: UiRule[] } => ({ ...toEngineRules(ui), ui })

// ---------------------------------------------------------------- reading back
const FIELD_TO_ATTR = new Map(Object.entries(ATTRS).map(([k, v]) => [v.field, k]))
const OP_BACK: Record<string, string> = { gte: '>=', gt: '>', eq: '=', lte: '<=', lt: '<', neq: '!=' }
const PROP_BACK: Record<string, string> = { eq: 'is', neq: 'is not', contains: 'contains', gt: '>', gte: '>=', lt: '<', lte: '<=' }
let counter = 0
const rid = () => `s${(counter++).toString(36)}`

function dateBack(d: EngineDate | undefined): UiEventRule['date'] | null {
  if (!d) return { kind: 'any' }
  const day = (iso: string) => iso.slice(0, 10)
  switch (d.type) {
    case 'exactly_days_ago': return { kind: 'exactly', n: d.n }
    case 'in_last_days': return { kind: 'within', n: d.n }
    case 'before': return { kind: 'before', date: day(d.date) }
    case 'after': return { kind: 'after', date: day(d.date) }
    case 'between': return { kind: 'between', from: day(d.from), to: day(d.to) }
  }
}

function itemBack(i: RuleItem, join: 'and' | 'or'): UiRule | null {
  if ('items' in i) return null
  switch (i.kind) {
    case 'segment': return { id: rid(), join, type: 'segment', segmentId: i.segmentId }
    case 'did_event':
    case 'not_event': {
      const date = dateBack(i.date)
      if (!date) return null
      const props = []
      for (const p of i.properties ?? []) {
        const op = PROP_BACK[p.op]
        if (!op) return null
        props.push({ prop: p.field, op, value: String(p.value ?? '') })
      }
      const count = i.kind === 'did_event' ? i.count : undefined
      const occurred = i.kind === 'did_event' ? (count ? ({ op: ({ gte: '>=', eq: '=', lte: '<=' } as Record<string, '>=' | '=' | '<='>)[count.op], n: count.value }) : { op: '>=' as const, n: 1 }) : undefined
      if (occurred && !occurred.op) return null
      return { id: rid(), join, type: i.kind === 'did_event' ? 'did' : 'didnt', event: i.event, date, props, ...(occurred ? { occurred } : {}) }
    }
    case 'attribute': {
      const v = i.value
      if (i.field === 'has_instore_order' && i.op === 'eq') return { id: rid(), join, type: 'attr', attr: 'instore_orders', op: v ? '>=' : '=', value: v ? '1' : '0' }
      if (i.field === 'has_online_order' && i.op === 'eq') return { id: rid(), join, type: 'attr', attr: 'online_orders', op: v ? '>=' : '=', value: v ? '1' : '0' }
      const key = FIELD_TO_ATTR.get(i.field)
      if (!key) return null
      const def = ATTRS[key]!
      const mk = (op: string, value = '') => ({ id: rid(), join, type: 'attr' as const, attr: key, op, value })
      if (def.type === 'exists') return i.op === 'exists' || i.op === 'not_exists' ? mk(i.op) : null
      if (def.type === 'bool') return i.op === 'eq' ? mk('is', v ? 'yes' : 'no') : null
      if (def.type === 'enum') return i.op === 'eq' || i.op === 'neq' ? mk(i.op === 'eq' ? 'is' : 'is_not', String(v ?? '')) : null
      if (def.type === 'days') return i.op === 'within_days' ? mk('within', String(v)) : i.op === 'older_than_days' ? mk('older', String(v)) : i.op === 'not_exists' ? mk('never') : null
      if (key === 'spend_rank') {
        const back = ({ gte: '<=', gt: '<', lte: '>=', lt: '>' } as Record<string, string>)[i.op]
        return back ? mk(back, String(Math.round((1 - Number(v)) * 100))) : null
      }
      return OP_BACK[i.op] ? mk(OP_BACK[i.op]!, String(v ?? '')) : null
    }
    default: return null // 'bought' / 'engaged' rules have no builder equivalent
  }
}

/** Stored tree -> builder list. Uses the saved `ui` list when there is one; ready-made segments are converted. null = not representable. */
export function fromStoredRules(stored: unknown): UiRule[] | null {
  const g = stored as (Partial<RuleGroup> & { ui?: unknown }) | null
  if (!g || typeof g !== 'object') return null
  if (Array.isArray(g.ui)) {
    const ok = uiRulesSchema.safeParse(g.ui)
    if (ok.success) return ok.data
  }
  if (!Array.isArray(g.items) || !g.items.length) return null
  const out: UiRule[] = []
  const push = (i: RuleItem, join: 'and' | 'or') => { const r = itemBack(i, join); if (r) out.push(r); return !!r }
  if (g.op === 'and') return g.items.every((i) => push(i, 'and')) ? out : null
  for (const chunk of g.items) {
    if ('items' in chunk) {
      if (chunk.op !== 'and' || !chunk.items.length) return null
      for (let k = 0; k < chunk.items.length; k++) if (!push(chunk.items[k]!, k === 0 ? 'or' : 'and')) return null
    } else if (!push(chunk, 'or')) return null
  }
  if (out[0]) out[0] = { ...out[0], join: 'and' }
  return out
}

/** Segment ids a stored tree refers to ("In segment" rules), for delete protection and loop checks. */
export function referencedSegmentIds(stored: unknown): string[] {
  const out = new Set<string>()
  const walk = (i: unknown) => {
    const x = i as { items?: unknown[]; kind?: string; segmentId?: string } | null
    if (!x) return
    if (Array.isArray(x.items)) x.items.forEach(walk)
    else if (x.kind === 'segment' && x.segmentId) out.add(x.segmentId)
  }
  const g = stored as { items?: unknown[] } | null
  g?.items?.forEach(walk)
  return [...out]
}
