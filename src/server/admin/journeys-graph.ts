// Journey builder graph <-> the rows the journey engine (src/server/jobs/journeys.ts) executes. Pure functions, no I/O.
//
// The builder (src/features/journeys) edits a "UI graph" (nodes {id,type,config}, edges {source,target,handle}).
// The engine reads journey_nodes (key,type,config) and journey_edges (from_key,to_key,label). We store BOTH in one row:
//   journey_nodes.config = { ...engine fields, ui: <the builder's own config> }
// so the builder round-trips losslessly and the engine only sees the keys it knows (extra keys are ignored by it).
import { z } from 'zod'
import type { RuleGroup, RuleItem, SegmentRule } from '../core/segments'

export const BLOCK_TYPES = ['trigger', 'send', 'wait', 'wait-event', 'condition', 'ab-split', 'update-profile', 'webhook', 'exit'] as const
export type UiType = (typeof BLOCK_TYPES)[number]

export interface UiNode { id: string; type: UiType; config: Record<string, unknown> }
export interface UiEdge { id: string; source: string; target: string; handle: string }
export interface UiGraph { nodes: UiNode[]; edges: UiEdge[] }

export interface EngineNode { key: string; type: string; config: Record<string, unknown>; position: { x: number; y: number } }
export interface EngineEdge { from_key: string; to_key: string; label: string }
export interface Problem { nodeId?: string; severity: 'error' | 'warning'; message: string }

const ENGINE_TYPE: Record<UiType, string> = {
  trigger: 'trigger', send: 'send', wait: 'wait', 'wait-event': 'wait_event', condition: 'condition',
  'ab-split': 'ab_split', 'update-profile': 'update_profile', webhook: 'webhook', exit: 'exit',
}
const UI_TYPE: Record<string, UiType> = Object.fromEntries(Object.entries(ENGINE_TYPE).map(([ui, en]) => [en, ui as UiType]))

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// ---------------------------------------------------------------- request schema
const MAX_CONFIG_CHARS = 30_000
export const graphSchema = z.object({
  nodes: z.array(z.object({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/, 'block id must be letters, digits, - or _'),
    type: z.enum(BLOCK_TYPES),
    config: z.record(z.string(), z.unknown()).refine((c) => JSON.stringify(c).length <= MAX_CONFIG_CHARS, 'block settings are too large'),
  })).min(1, 'a journey needs at least one block').max(150, 'too many blocks (150 max)'),
  edges: z.array(z.object({ id: z.string().max(100), source: z.string().max(40), target: z.string().max(40), handle: z.string().max(20) })).max(400),
}).superRefine((g, ctx) => {
  const ids = new Set<string>()
  for (const n of g.nodes) {
    if (ids.has(n.id)) ctx.addIssue({ code: 'custom', message: `duplicate block id "${n.id}"`, path: ['nodes'] })
    ids.add(n.id)
  }
  for (const e of g.edges) {
    if (!ids.has(e.source) || !ids.has(e.target)) ctx.addIssue({ code: 'custom', message: `connection ${e.id} points at a missing block`, path: ['edges'] })
  }
  if (g.nodes.filter((n) => n.type === 'trigger').length > 1) ctx.addIssue({ code: 'custom', message: 'a journey has exactly one trigger', path: ['nodes'] })
})

// ---------------------------------------------------------------- small helpers
const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v))
const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v))
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

type Variant = { id: string; label: string; pct: number }
const variantsOf = (c: Record<string, unknown>): Variant[] => (Array.isArray(c.variants) ? (c.variants as Variant[]) : [])

/** Engine edge label for an output handle of a UI block. */
export function edgeLabel(node: UiNode, handle: string): string {
  switch (node.type) {
    case 'condition': return handle === 'no' ? 'no' : 'yes'
    case 'wait-event': return handle === 'no' ? 'timeout' : 'event'
    case 'ab-split': return str(variantsOf(node.config).find((v) => v.id === handle)?.label ?? handle).toUpperCase()
    default: return 'next'
  }
}

function handleOf(node: { type: UiType; config: Record<string, unknown> } | undefined, label: string): string {
  switch (node?.type) {
    case 'condition': return label === 'no' ? 'no' : 'yes'
    case 'wait-event': return label === 'timeout' ? 'no' : 'yes'
    case 'ab-split': return variantsOf(node.config).find((v) => str(v.label).toUpperCase() === label)?.id ?? label.toLowerCase()
    default: return 'out'
  }
}

// ---------------------------------------------------------------- condition blocks -> segment-engine rules
const OPS: Record<string, 'eq' | 'neq' | 'gt' | 'lt' | 'gte' | 'lte' | 'contains'> = {
  is: 'eq', 'is not': 'neq', 'greater than': 'gt', 'less than': 'lt', 'at least': 'gte', 'at most': 'lte', contains: 'contains',
}
interface FieldDef { field: string; kind: 'text' | 'number' | 'bool' }
/** Builder field label -> customer_facts column (or `ctx.<key>`: properties of the event that put the customer into the journey). */
export const FIELDS: Record<string, FieldDef> = {
  'Payment method': { field: 'ctx.payment_method', kind: 'text' },
  City: { field: 'city', kind: 'text' },
  'Customer answer': { field: 'ctx.customer_answer', kind: 'text' },
  'Order total': { field: 'ctx.total', kind: 'number' },
  'Customer language': { field: 'language', kind: 'text' },
  Language: { field: 'language', kind: 'text' },
  Gender: { field: 'gender', kind: 'text' },
  'Lifecycle stage': { field: 'lifecycle', kind: 'text' },
  'Total orders': { field: 'total_orders', kind: 'number' },
  'Total spent': { field: 'total_spent', kind: 'number' },
  'Days since last order': { field: 'days_since_last_order', kind: 'number' },
  'Last order date': { field: 'days_since_last_order', kind: 'number' }, // the value is a number of days
  'COD refused orders': { field: 'cod_refused', kind: 'number' },
  'WhatsApp delivery status': { field: 'ctx.wa_delivery_status', kind: 'text' },
  'Courier status': { field: 'ctx.courier_status', kind: 'text' },
  'Channel consent: WhatsApp': { field: 'consent.whatsapp', kind: 'bool' },
  'Channel consent: Email': { field: 'consent.email', kind: 'bool' },
}
const YES = new Set(['yes', 'true', 'opted in', 'opted-in', 'subscribed', '1', 'granted'])

/** One "field op value" test as a segment rule. Returns an error string for combinations the engine cannot evaluate. */
export function fieldRule(field: string, opLabel: string, rawValue: unknown, segmentIdByName?: Map<string, string>): SegmentRule | string {
  const value = str(rawValue).trim()
  const op = OPS[opLabel]
  if (!field) return 'choose the field to check'
  if (!op) return `operator "${opLabel}" is not supported`
  if (field === 'Has ordered') {
    const yes = YES.has(value.toLowerCase())
    const want = opLabel === 'is not' ? !yes : yes
    return want ? { kind: 'attribute', field: 'total_orders', op: 'gte', value: 1 } : { kind: 'attribute', field: 'total_orders', op: 'lte', value: 0 }
  }
  if (field === 'In segment') {
    if (opLabel !== 'is') return 'a segment check only supports "is"'
    const id = segmentIdByName?.get(value.toLowerCase()) ?? (UUID_RE.test(value) ? value : undefined)
    return id ? { kind: 'segment', segmentId: id } : `segment "${value}" was not found`
  }
  const def = FIELDS[field]
  if (!def) return `field "${field}" is not supported`
  if (!value) return 'enter a value to compare with'
  if (def.kind === 'bool') {
    if (op !== 'eq' && op !== 'neq') return 'a consent check only supports "is" / "is not"'
    return { kind: 'attribute', field: def.field, op, value: YES.has(value.toLowerCase()) }
  }
  if (def.kind === 'number') {
    if (op === 'contains') return `"contains" does not apply to ${field}`
    if (!Number.isFinite(Number(value))) return `${field} needs a number`
    return { kind: 'attribute', field: def.field, op, value: Number(value) }
  }
  return { kind: 'attribute', field: def.field, op, value }
}

export function conditionRules(c: Record<string, unknown>, segmentIdByName?: Map<string, string>): RuleGroup | string {
  const r = fieldRule(str(c.field), str(c.op) || 'is', c.value, segmentIdByName)
  return typeof r === 'string' ? r : { op: 'and', items: [r] }
}

// ---------------------------------------------------------------- UI graph -> engine rows
function parseDiscount(coupon: unknown): { type: 'percentage' | 'fixed'; value: number; expiryDays?: number } | null {
  const c = obj(coupon)
  const offer = str(c.offer)
  const pctMatch = /(\d+(?:\.\d+)?)\s*%/.exec(offer)
  const fixedMatch = /(?:rs\.?|pkr)\s*(\d[\d,]*)|(\d[\d,]*)\s*(?:rs|pkr)/i.exec(offer)
  const hours = Number(c.expiryHours)
  const expiryDays = Number.isFinite(hours) && hours > 0 ? Math.max(1, Math.ceil(hours / 24)) : undefined
  if (pctMatch) return { type: 'percentage', value: Number(pctMatch[1]), ...(expiryDays ? { expiryDays } : {}) }
  if (fixedMatch) return { type: 'fixed', value: Number((fixedMatch[1] ?? fixedMatch[2]!).replace(/,/g, '')), ...(expiryDays ? { expiryDays } : {}) }
  return null
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export interface MapContext { segmentIdByName?: Map<string, string> }

function engineConfig(n: UiNode, ctx: MapContext, problems: Problem[]): Record<string, unknown> {
  const c = n.config
  const bad = (message: string) => problems.push({ nodeId: n.id, severity: 'error', message })
  switch (n.type) {
    case 'trigger': return { kind: str(c.kind) || 'event', ...(c.event ? { event: str(c.event) } : {}) }
    case 'send': {
      const channel = str(c.channel)
      const out: Record<string, unknown> = { channel, purpose: c.transactional ? 'transactional' : 'marketing' }
      const mode = c.contentMode ?? (c.templateId || c.templateName ? 'template' : 'custom')
      const body = str(c.body).trim()
      if (mode === 'template' && UUID_RE.test(str(c.templateId))) out.template_id = str(c.templateId)
      else if (channel === 'sms' && body) out.content = { body }
      else if (channel === 'email' && (body || str(c.subject))) out.content = { subject: str(c.subject), html: body ? `<p>${escapeHtml(body).replace(/\n/g, '<br>')}</p>` : '' }
      else if (channel === 'push' && body) out.content = { title: str(c.subject) || str(c.label) || 'Mendeez', message: body }
      if (c.coupon) {
        const d = parseDiscount(c.coupon)
        if (d) out.discount = d
        else bad('the discount offer must say a percentage ("10% off") or an amount ("Rs 500 off")')
      }
      return out
    }
    case 'wait': {
      if (c.mode === 'time-of-day') return { until_time: str(c.time) }
      const unit = ['minutes', 'hours', 'days'].includes(str(c.unit)) ? str(c.unit) : 'hours'
      return { [unit]: num(c.amount) }
    }
    case 'wait-event': {
      const unit = ['minutes', 'hours', 'days'].includes(str(c.unit)) ? str(c.unit) : 'hours'
      return { event: str(c.event), timeout: { [unit]: num(c.amount) } }
    }
    case 'condition': {
      const rules = conditionRules(c, ctx.segmentIdByName)
      if (typeof rules === 'string') { bad(rules.replace(/^./, (x) => x.toUpperCase())); return {} }
      return { rules }
    }
    case 'ab-split': return { weights: Object.fromEntries(variantsOf(c).map((v) => [str(v.label).toUpperCase(), Number(v.pct)])) }
    case 'update-profile': {
      if (c.action === 'tag') return c.field ? { tag: str(c.field) } : {}
      return c.field ? { set: { [str(c.field)]: str(c.value) } } : {}
    }
    case 'webhook': {
      const out: Record<string, unknown> = { url: str(c.url), method: ['POST', 'PUT', 'PATCH', 'GET'].includes(str(c.method)) ? str(c.method) : 'POST' }
      const payload = str(c.payload).trim()
      if (payload) {
        try { const p: unknown = JSON.parse(payload); if (p && typeof p === 'object' && !Array.isArray(p)) out.body = p; else bad('the payload must be a JSON object') } catch { bad('the payload is not valid JSON') }
      }
      return out
    }
    case 'exit': return c.reason ? { reason: str(c.reason) } : {}
  }
}

export function toEngine(g: UiGraph, ctx: MapContext = {}): { nodes: EngineNode[]; edges: EngineEdge[]; problems: Problem[] } {
  const problems: Problem[] = []
  const byId = new Map(g.nodes.map((n) => [n.id, n]))
  const nodes = g.nodes.map((n, i): EngineNode => ({
    key: n.id, type: ENGINE_TYPE[n.type], config: { ...engineConfig(n, ctx, problems), ui: n.config }, position: { x: i, y: 0 }, // x = order of the block in the builder
  }))
  const seen = new Set<string>()
  const edges: EngineEdge[] = []
  for (const e of g.edges) {
    const src = byId.get(e.source)
    if (!src) continue
    const label = edgeLabel(src, e.handle)
    const k = `${e.source}|${e.target}|${label}`
    if (seen.has(k)) continue
    seen.add(k)
    edges.push({ from_key: e.source, to_key: e.target, label })
  }
  return { nodes, edges, problems }
}

// ---------------------------------------------------------------- engine rows -> UI graph
export function fromEngine(nodes: Array<{ key: string; type: string; config: Record<string, unknown> | null; position?: { x?: number } | null }>, edges: EngineEdge[]): UiGraph {
  const ordered = [...nodes].sort((a, b) => (a.position?.x ?? 0) - (b.position?.x ?? 0))
  const uiNodes: UiNode[] = ordered.map((n) => {
    const type = UI_TYPE[n.type] ?? 'exit'
    const ui = obj(obj(n.config).ui)
    return { id: n.key, type, config: Object.keys(ui).length ? ui : { label: n.key } }
  })
  const byId = new Map(uiNodes.map((n) => [n.id, n]))
  const uiEdges: UiEdge[] = edges.filter((e) => byId.has(e.from_key) && byId.has(e.to_key)).map((e) => {
    const handle = handleOf(byId.get(e.from_key), e.label)
    return { id: `${e.from_key}-${handle}`, source: e.from_key, target: e.to_key, handle }
  })
  return { nodes: uiNodes, edges: uiEdges }
}

// ---------------------------------------------------------------- publish-time checks
export interface ValidateContext {
  /** template id -> row (only the fields the checks need) */
  templates: Map<string, { id: string; channel: string; name: string; wa_status: string | null; wa_template_name: string | null }>
  segmentIdByName: Map<string, string>
}

const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[?::1\]?$|.*\.local$|.*\.internal$)/i

/**
 * Everything that would make a published journey fail or misbehave at run time. Messages are written for the builder's
 * "Check before publishing" list. Mirrors (and tightens) validateGraph() in src/features/journeys/graph.ts with real DB lookups.
 */
export function validateJourneyGraph(g: UiGraph, vctx: ValidateContext): Problem[] {
  const issues: Problem[] = []
  const { edges, problems } = toEngine(g, { segmentIdByName: vctx.segmentIdByName })
  issues.push(...problems)
  const title = (n: UiNode) => str(n.config.label) || n.type
  const err = (n: UiNode, message: string) => issues.push({ nodeId: n.id, severity: 'error', message: `${title(n)}: ${message}` })
  const trigger = g.nodes.find((n) => n.type === 'trigger')
  if (!trigger) issues.push({ severity: 'error', message: 'The journey has no Trigger block.' })
  if (!edges.length && g.nodes.length > 1) issues.push({ severity: 'error', message: 'The blocks are not connected.' })
  if (trigger && !edges.some((e) => e.from_key === trigger.id)) issues.push({ nodeId: trigger.id, severity: 'error', message: 'The Trigger block is not connected to any step.' })

  for (const n of g.nodes) {
    const c = n.config
    switch (n.type) {
      case 'trigger':
        if (str(c.kind || 'event') === 'event' && !str(c.event)) err(n, 'choose the event that starts the journey.')
        if (c.kind === 'api') err(n, 'API-triggered journeys are not supported yet.')
        if (c.kind === 'date' && str(c.dateField).toLowerCase() !== 'birthday') err(n, 'only the Birthday date trigger is supported.')
        break
      case 'send': {
        const channel = str(c.channel)
        if (!['whatsapp', 'sms', 'email', 'push'].includes(channel)) { err(n, 'choose a channel.'); break }
        const mode = c.contentMode ?? (c.templateId || c.templateName ? 'template' : 'custom')
        const tid = str(c.templateId)
        const tpl = UUID_RE.test(tid) ? vctx.templates.get(tid) : undefined
        if (mode === 'template' && tid && !tpl) err(n, 'the chosen template no longer exists. Pick another.')
        if (tpl && tpl.channel !== channel) err(n, `the template "${tpl.name}" is a ${tpl.channel} template, not ${channel}.`)
        if (channel === 'whatsapp') {
          if (!tpl) err(n, 'WhatsApp only sends approved templates. Pick an approved WhatsApp template.')
          else if (tpl.wa_status !== 'approved' || !tpl.wa_template_name) err(n, `WhatsApp template "${tpl.name}" is ${tpl.wa_status ?? 'not submitted'}. Only approved templates can be sent.`)
        } else if (!tpl && !(str(c.body).trim())) err(n, 'pick a template or write the message content.')
        if (channel === 'email' && !tpl && !str(c.subject).trim()) err(n, 'add an email subject line.')
        break
      }
      case 'wait':
        if (c.mode === 'time-of-day' ? !/^\d{2}:\d{2}$/.test(str(c.time)) : !(num(c.amount) > 0)) err(n, 'set how long to wait.')
        break
      case 'wait-event':
        if (!str(c.event)) err(n, 'choose the event to wait for.')
        if (!(num(c.amount) > 0)) err(n, 'set a time limit.')
        break
      case 'ab-split': {
        const total = variantsOf(c).reduce((a, v) => a + Number(v.pct || 0), 0)
        if (total !== 100) err(n, `variant shares add up to ${total}%, they must total 100%.`)
        break
      }
      case 'update-profile':
        if (!str(c.field)) err(n, 'choose the field or tag to set.')
        break
      case 'webhook': {
        let u: URL | null = null
        try { u = new URL(str(c.url)) } catch { /* invalid */ }
        if (!u || !/^https?:$/.test(u.protocol)) err(n, 'enter a valid URL starting with http:// or https://.')
        else if (PRIVATE_HOST.test(u.hostname)) err(n, 'the URL points at a private or local address, which is not allowed.')
        break
      }
    }
  }
  // each output of a branching block needs a path (the engine would end the journey there)
  for (const n of g.nodes) {
    if (n.type === 'condition' || n.type === 'wait-event' || n.type === 'ab-split') {
      const labels = new Set(edges.filter((e) => e.from_key === n.id).map((e) => e.label))
      const need = n.type === 'condition' ? ['yes', 'no'] : n.type === 'wait-event' ? ['event', 'timeout'] : variantsOf(n.config).map((v) => str(v.label).toUpperCase())
      for (const l of need) if (!labels.has(l)) issues.push({ nodeId: n.id, severity: n.type === 'condition' ? 'error' : 'warning', message: `${title(n)}: the "${l}" path has no next block. Customers leave the journey here.` })
    } else if (n.type !== 'exit' && !edges.some((e) => e.from_key === n.id)) {
      issues.push({ nodeId: n.id, severity: 'warning', message: `${title(n)}: path has no next block. Customers leave the journey here. Add an Exit block to make it explicit.` })
    }
  }
  return issues
}

export type { RuleGroup, RuleItem, SegmentRule }
