// Rule model, labels and the evaluation engine for segments.
import { CATEGORIES, CITIES, COLLECTIONS, PRODUCTS, REFERRALS, getPool, isoToDaysAgo, fmtDate } from './pool'
import type { EvInst, Profile } from './pool'

// ---------------------------------------------------------------------------------------------
// Types

export type DateCond =
  | { kind: 'any' }
  | { kind: 'exactly'; n: number }
  | { kind: 'within'; n: number }
  | { kind: 'before'; date: string }
  | { kind: 'after'; date: string }
  | { kind: 'between'; from: string; to: string }
  | { kind: 'range'; from: number; to: number } // between N and M days ago

export interface PropFilter { prop: string; op: string; value: string }
export interface OccurredCond { op: '>=' | '=' | '<='; n: number }
export interface TimeCond { from: number; to: number }

interface RuleBase { id: string; join: 'and' | 'or' }
export interface EventRule extends RuleBase {
  type: 'did' | 'didnt'
  event: string
  date: DateCond
  props: PropFilter[]
  occurred?: OccurredCond
  time?: TimeCond
}
export interface AttrRule extends RuleBase { type: 'attr'; attr: string; op: string; value: string; value2?: string }
export interface SegRule extends RuleBase { type: 'segment'; segmentId: string }
export type Rule = EventRule | AttrRule | SegRule

let ridCounter = 0
export const rid = () => `r${(ridCounter++).toString(36)}`

// ---------------------------------------------------------------------------------------------
// Event + attribute catalogues

export interface PropDef { key: string; label: string; type: 'text' | 'number' | 'enum'; options?: string[] }
export interface EventDefn { name: string; props: PropDef[] }

const channelOpts = ['whatsapp', 'sms', 'email', 'push']
const messageProps: PropDef[] = [{ key: 'channel', label: 'Channel', type: 'enum', options: channelOpts }, { key: 'ref', label: 'Campaign / journey id', type: 'text' }]
const productTitles = PRODUCTS.map((p) => p.title)

export const EVENT_DEFS: EventDefn[] = [
  { name: 'Complete Order', props: [
    { key: 'payment_method', label: 'Payment method', type: 'enum', options: ['COD', 'Prepaid'] },
    { key: 'total', label: 'Order total', type: 'number' },
    { key: 'category', label: 'Category', type: 'enum', options: CATEGORIES },
    { key: 'product', label: 'Product', type: 'enum', options: productTitles },
    { key: 'collection', label: 'Collection', type: 'enum', options: COLLECTIONS },
    { key: 'store', label: 'Bought', type: 'enum', options: ['Online', 'In-store'] },
    { key: 'city', label: 'City', type: 'enum', options: CITIES },
    { key: 'discount', label: 'Discount %', type: 'number' },
  ] },
  { name: 'Page Viewed', props: [
    { key: 'page_type', label: 'Page type', type: 'enum', options: ['Home', 'Collection', 'Product', 'Cart', 'Blog'] },
    { key: 'device', label: 'Device', type: 'enum', options: ['Mobile', 'Desktop', 'Tablet'] },
    { key: 'traffic_source', label: 'Traffic source', type: 'enum', options: ['Instagram', 'Google', 'Direct', 'WhatsApp', 'Facebook'] },
  ] },
  { name: 'Product Viewed', props: [
    { key: 'product', label: 'Product', type: 'enum', options: productTitles },
    { key: 'category', label: 'Category', type: 'enum', options: CATEGORIES },
    { key: 'collection', label: 'Collection', type: 'enum', options: COLLECTIONS },
    { key: 'price', label: 'Price', type: 'number' },
  ] },
  { name: 'Collection Viewed', props: [{ key: 'collection', label: 'Collection', type: 'enum', options: COLLECTIONS }] },
  { name: 'Searched', props: [{ key: 'search_term', label: 'Search term', type: 'text' }, { key: 'results', label: 'Number of results', type: 'number' }] },
  { name: 'Added to Cart', props: [
    { key: 'product', label: 'Product', type: 'enum', options: productTitles },
    { key: 'category', label: 'Category', type: 'enum', options: CATEGORIES },
    { key: 'collection', label: 'Collection', type: 'enum', options: COLLECTIONS },
    { key: 'price', label: 'Price', type: 'number' },
    { key: 'cart_total', label: 'Cart total', type: 'number' },
  ] },
  { name: 'Removed from Cart', props: [{ key: 'product', label: 'Product', type: 'enum', options: productTitles }] },
  { name: 'Checkout Started', props: [{ key: 'cart_total', label: 'Cart total', type: 'number' }] },
  { name: 'Order Stage Changed', props: [{ key: 'stage', label: 'Stage', type: 'enum', options: ['approved', 'cancelled', 'dispatched', 'delivered', 'returned', 'refused'] }] },
  { name: 'Signed Up', props: [{ key: 'source', label: 'Source', type: 'enum', options: ['Website pop-up', 'Checkout', 'Outlet'] }] },
  { name: 'Message Sent', props: messageProps },
  { name: 'Message Delivered', props: messageProps },
  { name: 'Message Opened', props: messageProps },
  { name: 'Message Clicked', props: messageProps },
  { name: 'Message Replied', props: messageProps },
  { name: 'Message Unsubscribed', props: messageProps },
]
export const eventDef = (name: string) => EVENT_DEFS.find((e) => e.name === name) ?? EVENT_DEFS[0]

export type AttrType = 'exists' | 'enum' | 'number' | 'days' | 'bool'
type AttrVal = string | number | boolean | null | undefined
export interface AttrDef { key: string; label: string; group: string; type: AttrType; options?: string[]; get: (c: Profile) => AttrVal }

export const ATTRS: AttrDef[] = [
  { key: 'email', label: 'Email', group: 'Profile', type: 'exists', get: (c) => c.email },
  { key: 'phone', label: 'Phone', group: 'Profile', type: 'exists', get: (c) => c.phone },
  { key: 'city', label: 'City', group: 'Profile', type: 'enum', options: CITIES, get: (c) => c.city },
  { key: 'gender', label: 'Gender', group: 'Profile', type: 'enum', options: ['female', 'male', 'other'], get: (c) => c.gender },
  { key: 'language', label: 'Language', group: 'Profile', type: 'enum', options: ['English', 'Urdu'], get: (c) => c.language },
  { key: 'signup', label: 'Signup date', group: 'Profile', type: 'days', get: (c) => c.signupD },
  { key: 'pref_size', label: 'Custom: Preferred size', group: 'Profile', type: 'enum', options: ['S', 'M', 'L', 'XL'], get: (c) => c.custom['Preferred size'] },
  { key: 'referral', label: 'Custom: Referral source', group: 'Profile', type: 'enum', options: REFERRALS, get: (c) => c.custom['Referral source'] },
  { key: 'total_orders', label: 'Total orders', group: 'Purchases', type: 'number', get: (c) => c.totalOrders },
  { key: 'total_spent', label: 'Total spent (Rs)', group: 'Purchases', type: 'number', get: (c) => c.totalSpent },
  { key: 'aov', label: 'Average order value (Rs)', group: 'Purchases', type: 'number', get: (c) => c.aov },
  { key: 'first_order', label: 'First order date', group: 'Purchases', type: 'days', get: (c) => c.firstD },
  { key: 'last_order', label: 'Last order date', group: 'Purchases', type: 'days', get: (c) => c.lastD },
  { key: 'online_orders', label: 'Online orders', group: 'Purchases', type: 'number', get: (c) => c.onlineOrders },
  { key: 'instore_orders', label: 'In-store orders', group: 'Purchases', type: 'number', get: (c) => c.instoreOrders },
  { key: 'spend_rank', label: 'Spend rank (top % of customers)', group: 'Purchases', type: 'number', get: (c) => c.spendPct },
  { key: 'cod_orders', label: 'COD orders', group: 'COD behaviour', type: 'number', get: (c) => c.codOrders },
  { key: 'cod_bad', label: 'COD refused + returned', group: 'COD behaviour', type: 'number', get: (c) => c.codRefusedReturned },
  { key: 'cod_rate', label: 'COD return/refusal rate (%)', group: 'COD behaviour', type: 'number', get: (c) => c.codReturnRate },
  { key: 'rfm_r', label: 'RFM recency score (1-5)', group: 'Calculated', type: 'number', get: (c) => c.rfm.r },
  { key: 'rfm_f', label: 'RFM frequency score (1-5)', group: 'Calculated', type: 'number', get: (c) => c.rfm.f },
  { key: 'rfm_m', label: 'RFM monetary score (1-5)', group: 'Calculated', type: 'number', get: (c) => c.rfm.m },
  { key: 'rfm_total', label: 'RFM total (3-15)', group: 'Calculated', type: 'number', get: (c) => c.rfm.r + c.rfm.f + c.rfm.m },
  { key: 'lifecycle', label: 'Lifecycle stage', group: 'Calculated', type: 'enum', options: ['new', 'active', 'at-risk', 'lapsed'], get: (c) => c.lifecycle },
  { key: 'optin_whatsapp', label: 'Opted in: WhatsApp', group: 'Consent', type: 'bool', get: (c) => c.consent.whatsapp.optedIn },
  { key: 'optin_sms', label: 'Opted in: SMS', group: 'Consent', type: 'bool', get: (c) => c.consent.sms.optedIn },
  { key: 'optin_email', label: 'Opted in: Email', group: 'Consent', type: 'bool', get: (c) => c.consent.email.optedIn },
  { key: 'optin_push', label: 'Opted in: Web push', group: 'Consent', type: 'bool', get: (c) => c.consent.push.optedIn },
]
export const attrDef = (key: string) => ATTRS.find((a) => a.key === key) ?? ATTRS[0]

export const ATTR_OPS: Record<AttrType, { op: string; label: string }[]> = {
  exists: [{ op: 'exists', label: 'Exists' }, { op: 'not_exists', label: 'Does not exist' }],
  enum: [{ op: 'is', label: 'is' }, { op: 'is_not', label: 'is not' }],
  number: [{ op: '>=', label: '≥' }, { op: '>', label: '>' }, { op: '=', label: '=' }, { op: '<=', label: '≤' }, { op: '<', label: '<' }, { op: '!=', label: '≠' }, { op: 'between', label: 'between' }],
  days: [{ op: 'within', label: 'in the last N days' }, { op: 'older', label: 'more than N days ago' }, { op: 'exactly', label: 'exactly N days ago' }, { op: 'before', label: 'before date' }, { op: 'after', label: 'after date' }, { op: 'between', label: 'between dates' }, { op: 'never', label: 'is empty (never)' }],
  bool: [{ op: 'is', label: 'is' }],
}
export const PROP_OPS = { text: ['is', 'is not', 'contains'], enum: ['is', 'is not'], number: ['=', '>', '>=', '<', '<='] } as const

export const DATE_KINDS: { kind: DateCond['kind']; label: string }[] = [
  { kind: 'any', label: 'At any time' },
  { kind: 'exactly', label: 'Exactly N days ago' },
  { kind: 'within', label: 'In the last N days' },
  { kind: 'range', label: 'Between N and M days ago' },
  { kind: 'before', label: 'Before a date' },
  { kind: 'after', label: 'After a date' },
  { kind: 'between', label: 'Between two dates' },
]

// ---------------------------------------------------------------------------------------------
// Labels

export function dateText(d: DateCond): string {
  switch (d.kind) {
    case 'any': return ''
    case 'exactly': return `was exactly ${d.n} days ago`
    case 'within': return `in the last ${d.n} days`
    case 'before': return `before ${fmtDate(d.date)}`
    case 'after': return `after ${fmtDate(d.date)}`
    case 'between': return `between ${fmtDate(d.from)} and ${fmtDate(d.to)}`
    case 'range': return `between ${d.from} and ${d.to} days ago`
  }
}
export const hh = (n: number) => `${String(n).padStart(2, '0')}:00`
export function propText(p: PropFilter) {
  return `${p.prop} ${p.op} ${p.value}`
}

export function attrValueText(r: AttrRule): string {
  const def = attrDef(r.attr)
  switch (def.type) {
    case 'exists': return r.op === 'exists' ? 'Exists' : 'Does not exist'
    case 'enum': return `${r.op === 'is' ? 'is' : 'is not'} ${r.value}`
    case 'bool': return r.value === 'yes' ? 'Yes' : 'No'
    case 'number': {
      if (r.op === 'between') return `between ${r.value} and ${r.value2}`
      const sym = ATTR_OPS.number.find((o) => o.op === r.op)?.label ?? r.op
      return `${sym} ${Number(r.value).toLocaleString('en-PK')}`
    }
    case 'days':
      switch (r.op) {
        case 'within': return `in the last ${r.value} days`
        case 'older': return `more than ${r.value} days ago`
        case 'exactly': return `exactly ${r.value} days ago`
        case 'before': return `before ${fmtDate(r.value)}`
        case 'after': return `after ${fmtDate(r.value)}`
        case 'between': return `between ${fmtDate(r.value)} and ${fmtDate(r.value2)}`
        default: return 'is empty (never)'
      }
  }
}

export function ruleText(r: Rule, resolveName?: (id: string) => string): string {
  if (r.type === 'segment') return `In Segment: ${resolveName?.(r.segmentId) ?? r.segmentId}`
  if (r.type === 'attr') return `Have Attribute: ${attrDef(r.attr).label}, Value: ${attrValueText(r)}`
  const parts = [`${r.type === 'did' ? 'Did Event' : 'Did not do Event'}: ${r.event}`]
  const dt = dateText(r.date)
  if (dt) parts.push(`Date: ${dt}`)
  if (r.props.length) parts.push(`Property: ${r.props.map(propText).join(' & ')}`)
  if (r.type === 'did' && r.occurred && !(r.occurred.op === '>=' && r.occurred.n === 1)) {
    const w = r.occurred.op === '>=' ? 'at least' : r.occurred.op === '<=' ? 'at most' : 'exactly'
    parts.push(`Occurred: ${w} ${r.occurred.n} times`)
  }
  if (r.time) parts.push(`Time: ${hh(r.time.from)}–${hh(r.time.to)}`)
  return parts.join(', ')
}

// ---------------------------------------------------------------------------------------------
// Evaluation

const cmp = (op: string, a: number, b: number) => op === '>=' ? a >= b : op === '>' ? a > b : op === '<=' ? a <= b : op === '<' ? a < b : op === '!=' ? a !== b : a === b

function dateOk(c: DateCond, d: number): boolean {
  switch (c.kind) {
    case 'any': return true
    case 'exactly': return d === c.n
    case 'within': return d >= 0 && d <= c.n
    case 'before': return d > isoToDaysAgo(c.date)
    case 'after': return d < isoToDaysAgo(c.date)
    case 'between': { const a = isoToDaysAgo(c.to), b = isoToDaysAgo(c.from); return d >= Math.min(a, b) && d <= Math.max(a, b) }
    case 'range': return d >= Math.min(c.from, c.to) && d <= Math.max(c.from, c.to)
  }
}
function timeOk(t: TimeCond | undefined, h: number) {
  if (!t) return true
  if (t.from === t.to) return h === t.from
  return t.from < t.to ? h >= t.from && h < t.to : h >= t.from || h < t.to
}
function propOk(f: PropFilter, e: EvInst): boolean {
  const v = e.p[f.prop]
  if (v === undefined) return f.op === 'is not'
  if (typeof v === 'number') return cmp(f.op === 'is' ? '=' : f.op, v, Number(f.value))
  const arr = Array.isArray(v) ? v : [v]
  const want = f.value.toLowerCase()
  if (f.op === 'is') return arr.some((x) => String(x).toLowerCase() === want)
  if (f.op === 'is not') return !arr.some((x) => String(x).toLowerCase() === want)
  return arr.some((x) => String(x).toLowerCase().includes(want))
}

function evalEvent(r: EventRule, c: Profile): boolean {
  let count = 0
  for (const e of c.ev) {
    if (e.n !== r.event) continue
    if (!dateOk(r.date, e.d)) continue
    if (!timeOk(r.time, e.h)) continue
    let ok = true
    for (const f of r.props) if (!propOk(f, e)) { ok = false; break }
    if (ok) count++
  }
  if (r.type === 'didnt') return count === 0
  const occ = r.occurred ?? { op: '>=' as const, n: 1 }
  return cmp(occ.op, count, occ.n)
}

function evalAttr(r: AttrRule, c: Profile): boolean {
  const def = attrDef(r.attr)
  const v = def.get(c)
  switch (def.type) {
    case 'exists': return r.op === 'exists' ? !!v : !v
    case 'enum': { const eq = String(v ?? '').toLowerCase() === r.value.toLowerCase(); return r.op === 'is' ? eq : !eq }
    case 'bool': return (v === true) === (r.value === 'yes')
    case 'number': {
      const n = Number(v ?? 0)
      if (r.op === 'between') { const a = Number(r.value), b = Number(r.value2); return n >= Math.min(a, b) && n <= Math.max(a, b) }
      return cmp(r.op, n, Number(r.value))
    }
    case 'days': {
      if (r.op === 'never') return v === null || v === undefined
      if (v === null || v === undefined) return false
      const d = Number(v)
      switch (r.op) {
        case 'within': return d <= Number(r.value)
        case 'older': return d > Number(r.value)
        case 'exactly': return d === Number(r.value)
        case 'before': return d > isoToDaysAgo(r.value)
        case 'after': return d < isoToDaysAgo(r.value)
        case 'between': { const a = isoToDaysAgo(r.value), b = isoToDaysAgo(r.value2 ?? r.value); return d >= Math.min(a, b) && d <= Math.max(a, b) }
      }
      return false
    }
  }
}

// Registry of saved segments so that "In Segment" rules can be resolved (set by the store).
let registry = new Map<string, Rule[]>()
let registryVersion = 0
export function clearAudienceCache() { cache.clear() }

export function registerSegments(defs: { id: string; rules: Rule[] }[]) {
  registry = new Map(defs.map((d) => [d.id, d.rules]))
  registryVersion++
  cache.clear()
}

export function matchRules(rules: Rule[], c: Profile, depth = 0): boolean {
  if (!rules.length) return false
  let result = false
  let group = true
  for (let i = 0; i < rules.length; i++) {
    const r = rules[i]
    if (i > 0 && r.join === 'or') { result = result || group; group = true }
    if (!group) continue // short-circuit within an AND group
    let m: boolean
    if (r.type === 'segment') {
      const sub = registry.get(r.segmentId)
      m = !!sub && depth < 4 && matchRules(sub, c, depth + 1)
    } else m = r.type === 'attr' ? evalAttr(r, c) : evalEvent(r, c)
    group = group && m
  }
  return result || group
}

export interface Audience {
  total: number
  reach: { email: number; sms: number; whatsapp: number; push: number }
  ids: number[] // pool indexes
}

const cache = new Map<string, Audience>()
export function computeAudience(rules: Rule[]): Audience {
  const key = registryVersion + JSON.stringify(rules.map(({ id: _id, ...r }) => { void _id; return r }))
  const hit = cache.get(key)
  if (hit) return hit
  const pool = getPool()
  const ids: number[] = []
  const reach = { email: 0, sms: 0, whatsapp: 0, push: 0 }
  if (rules.length) {
    for (let i = 0; i < pool.length; i++) {
      const c = pool[i]
      if (c.mergedInto) continue
      if (!matchRules(rules, c)) continue
      ids.push(i)
      if (c.email && c.consent.email.optedIn) reach.email++
      if (c.consent.sms.optedIn) reach.sms++
      if (c.consent.whatsapp.optedIn) reach.whatsapp++
      if (c.consent.push.optedIn) reach.push++
    }
  }
  const out = { total: ids.length, reach, ids }
  if (cache.size > 300) cache.clear()
  cache.set(key, out)
  return out
}

// ---------------------------------------------------------------------------------------------
// Constructors

export const newEventRule = (type: 'did' | 'didnt' = 'did', event = 'Complete Order', join: 'and' | 'or' = 'and'): EventRule => ({ id: rid(), join, type, event, date: { kind: 'any' }, props: [], ...(type === 'did' ? { occurred: { op: '>=' as const, n: 1 } } : {}) })
export const newAttrRule = (attr = 'email', join: 'and' | 'or' = 'and'): AttrRule => {
  const d = attrDef(attr)
  return { id: rid(), join, type: 'attr', attr, op: ATTR_OPS[d.type][0].op, value: d.type === 'enum' ? (d.options?.[0] ?? '') : d.type === 'bool' ? 'yes' : d.type === 'days' ? '30' : '1', value2: '' }
}

export const ev = (type: 'did' | 'didnt', event: string, date: DateCond = { kind: 'any' }, props: PropFilter[] = []): EventRule => ({ ...newEventRule(type, event), date, props })
export const attr = (a: string, op: string, value = '', value2 = ''): AttrRule => ({ id: rid(), join: 'and', type: 'attr', attr: a, op, value, value2 })
