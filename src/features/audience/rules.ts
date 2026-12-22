// Rule model, labels and constructors for the segment builder. Counting and matching happen on the server
// (src/server/admin/audience-rules.ts translates these rules for the segment engine).
import { fmtDate } from './lib'

export const CITIES = ['Lahore', 'Karachi', 'Islamabad', 'Rawalpindi', 'Faisalabad', 'Multan', 'Peshawar', 'Sialkot', 'Gujranwala', 'Quetta']

// ---------------------------------------------------------------------------------------------
// Types

export type DateCond =
  | { kind: 'any' }
  | { kind: 'exactly'; n: number }
  | { kind: 'within'; n: number }
  | { kind: 'before'; date: string }
  | { kind: 'after'; date: string }
  | { kind: 'between'; from: string; to: string }

export interface PropFilter { prop: string; op: string; value: string }
export interface OccurredCond { op: '>=' | '=' | '<='; n: number }

interface RuleBase { id: string; join: 'and' | 'or' }
export interface EventRule extends RuleBase {
  type: 'did' | 'didnt'
  event: string
  date: DateCond
  props: PropFilter[]
  occurred?: OccurredCond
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

export const EVENT_DEFS: EventDefn[] = [
  { name: 'Complete Order', props: [
    { key: 'payment_method', label: 'Payment method', type: 'enum', options: ['COD', 'Prepaid'] },
    { key: 'total', label: 'Order total', type: 'number' },
    { key: 'category', label: 'Category', type: 'text' },
    { key: 'product', label: 'Product', type: 'text' },
    { key: 'collection', label: 'Collection', type: 'text' },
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
    { key: 'product', label: 'Product', type: 'text' },
    { key: 'category', label: 'Category', type: 'text' },
    { key: 'collection', label: 'Collection', type: 'text' },
    { key: 'price', label: 'Price', type: 'number' },
  ] },
  { name: 'Collection Viewed', props: [{ key: 'collection', label: 'Collection', type: 'text' }] },
  { name: 'Searched', props: [{ key: 'search_term', label: 'Search term', type: 'text' }, { key: 'results', label: 'Number of results', type: 'number' }] },
  { name: 'Added to Cart', props: [
    { key: 'product', label: 'Product', type: 'text' },
    { key: 'category', label: 'Category', type: 'text' },
    { key: 'collection', label: 'Collection', type: 'text' },
    { key: 'price', label: 'Price', type: 'number' },
    { key: 'cart_total', label: 'Cart total', type: 'number' },
  ] },
  { name: 'Removed from Cart', props: [{ key: 'product', label: 'Product', type: 'text' }] },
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
export interface AttrDef { key: string; label: string; group: string; type: AttrType; options?: string[] }

export const ATTRS: AttrDef[] = [
  { key: 'email', label: 'Email', group: 'Profile', type: 'exists' },
  { key: 'phone', label: 'Phone', group: 'Profile', type: 'exists' },
  { key: 'city', label: 'City', group: 'Profile', type: 'enum', options: CITIES },
  { key: 'gender', label: 'Gender', group: 'Profile', type: 'enum', options: ['female', 'male', 'other'] },
  { key: 'language', label: 'Language', group: 'Profile', type: 'enum', options: ['English', 'Urdu'] },
  { key: 'signup', label: 'Signup date', group: 'Profile', type: 'days' },
  { key: 'pref_size', label: 'Custom: Preferred size', group: 'Profile', type: 'enum', options: ['S', 'M', 'L', 'XL'] },
  { key: 'total_orders', label: 'Total orders', group: 'Purchases', type: 'number' },
  { key: 'total_spent', label: 'Total spent (Rs)', group: 'Purchases', type: 'number' },
  { key: 'aov', label: 'Average order value (Rs)', group: 'Purchases', type: 'number' },
  { key: 'first_order', label: 'First order date', group: 'Purchases', type: 'days' },
  { key: 'last_order', label: 'Last order date', group: 'Purchases', type: 'days' },
  { key: 'days_since_order', label: 'Days since last order', group: 'Purchases', type: 'number' },
  { key: 'online_orders', label: 'Online orders', group: 'Purchases', type: 'number' },
  { key: 'instore_orders', label: 'In-store orders', group: 'Purchases', type: 'number' },
  { key: 'spend_rank', label: 'Spend rank (top % of customers)', group: 'Purchases', type: 'number' },
  { key: 'cod_orders', label: 'COD orders', group: 'COD behaviour', type: 'number' },
  { key: 'cod_bad', label: 'COD refused + returned', group: 'COD behaviour', type: 'number' },
  { key: 'cod_rate', label: 'COD return/refusal rate (%)', group: 'COD behaviour', type: 'number' },
  { key: 'rfm_r', label: 'RFM recency score (1-5)', group: 'Calculated', type: 'number' },
  { key: 'rfm_f', label: 'RFM frequency score (1-5)', group: 'Calculated', type: 'number' },
  { key: 'rfm_m', label: 'RFM monetary score (1-5)', group: 'Calculated', type: 'number' },
  { key: 'lifecycle', label: 'Lifecycle stage', group: 'Calculated', type: 'enum', options: ['new', 'active', 'at-risk', 'lapsed'] },
  { key: 'optin_whatsapp', label: 'Opted in: WhatsApp', group: 'Consent', type: 'bool' },
  { key: 'optin_sms', label: 'Opted in: SMS', group: 'Consent', type: 'bool' },
  { key: 'optin_email', label: 'Opted in: Email', group: 'Consent', type: 'bool' },
  { key: 'optin_push', label: 'Opted in: Web push', group: 'Consent', type: 'bool' },
]
export const attrDef = (key: string) => ATTRS.find((a) => a.key === key) ?? ATTRS[0]

export const ATTR_OPS: Record<AttrType, { op: string; label: string }[]> = {
  exists: [{ op: 'exists', label: 'Exists' }, { op: 'not_exists', label: 'Does not exist' }],
  enum: [{ op: 'is', label: 'is' }, { op: 'is_not', label: 'is not' }],
  number: [{ op: '>=', label: '≥' }, { op: '>', label: '>' }, { op: '=', label: '=' }, { op: '<=', label: '≤' }, { op: '<', label: '<' }, { op: '!=', label: '≠' }, { op: 'between', label: 'between' }],
  days: [{ op: 'within', label: 'in the last N days' }, { op: 'older', label: 'more than N days ago' }, { op: 'never', label: 'is empty (never)' }],
  bool: [{ op: 'is', label: 'is' }],
}
export const PROP_OPS = { text: ['is', 'is not', 'contains'], enum: ['is', 'is not'], number: ['=', '>', '>=', '<', '<='] } as const

export const DATE_KINDS: { kind: DateCond['kind']; label: string }[] = [
  { kind: 'any', label: 'At any time' },
  { kind: 'exactly', label: 'Exactly N days ago' },
  { kind: 'within', label: 'In the last N days' },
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
  }
}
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
  return parts.join(', ')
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
