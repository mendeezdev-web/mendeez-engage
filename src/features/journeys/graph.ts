import { templates as libraryTemplates } from '@/data/mock'
import { blockMeta, CHANNELS } from './types'
import type { BlockType, Cfg, FlowEdge, FlowGraph, FlowNode, Issue, NodeCounts } from './types'
import { hashStr } from '@/lib/hash'
import { channelMeta } from '@/components/app/channel'
import type { Channel } from '@/data/types'

/* ---------- node metadata ---------- */

export interface Output { id: string; label: string }

export function outputsOf(node: FlowNode): Output[] {
  switch (node.type) {
    case 'exit': return []
    case 'condition': return [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }]
    case 'wait-event': return [{ id: 'yes', label: 'Happened' }, { id: 'no', label: 'Timed out' }]
    case 'ab-split':
      return ((node.config.variants as { id: string; label: string }[]) ?? []).map((v) => ({ id: v.id, label: v.label }))
    default: return [{ id: 'out', label: '' }]
  }
}
export const isBranching = (n: FlowNode) => outputsOf(n).length > 1

export function defaultConfig(type: BlockType): Cfg {
  switch (type) {
    case 'trigger': return { label: 'Trigger', kind: 'event', event: 'Added to Cart' }
    case 'send': return { label: 'Send message', channel: 'whatsapp', templateId: '', templateName: '', body: '', subject: '' }
    case 'wait': return { label: 'Wait', mode: 'duration', amount: 1, unit: 'hours', time: '09:00' }
    case 'wait-event': return { label: 'Wait for event', event: 'Complete Order', amount: 24, unit: 'hours' }
    case 'condition': return { label: 'Condition', field: '', op: 'is', value: '' }
    case 'ab-split': return { label: 'A/B split', variants: [{ id: 'a', label: 'A', pct: 50 }, { id: 'b', label: 'B', pct: 50 }] }
    case 'update-profile': return { label: 'Update profile', action: 'tag', field: '', value: '' }
    case 'webhook': return { label: 'Webhook', method: 'POST', url: '', payload: '' }
    case 'exit': return { label: 'Exit', reason: '' }
  }
}

export const channelLabel = (c: string) => CHANNELS.find((x) => x.value === c)?.label ?? c
const unitShort = (u: string, n: number) => `${n} ${n === 1 ? u.replace(/s$/, '') : u}`

export const nodeTitle = (n: FlowNode) => (n.config.label as string) || blockMeta(n.type).label

export function nodeSummary(n: FlowNode): string {
  const c = n.config
  switch (n.type) {
    case 'trigger':
      if (c.kind === 'event') return c.event ? `When customer does: ${c.event}` : 'No event chosen'
      if (c.kind === 'segment') return c.segmentName ? `Joins segment: ${c.segmentName}` : 'Customers matching the journey segment'
      if (c.kind === 'date') return `${c.offsetDays ?? 0} days before ${c.dateField ?? 'date'}`
      return 'API call'
    case 'send': {
      const tpl = libraryTemplates.find((t) => t.id === c.templateId)
      const content = tpl?.name ?? c.templateName ?? (c.body ? String(c.body).slice(0, 48) : '')
      return `${(channelMeta[c.channel as Channel]?.label ?? c.channel)} · ${content || 'No content yet'}`
    }
    case 'wait':
      return c.mode === 'time-of-day' ? `Until ${c.time} (next day if passed)` : `Wait ${unitShort(c.unit, Number(c.amount))}`
    case 'wait-event':
      return `${c.event || 'Event'} within ${unitShort(c.unit, Number(c.amount))}`
    case 'condition':
      return c.field ? `${c.field} ${c.op} ${c.value ?? ''}`.trim() : 'No rule yet'
    case 'ab-split':
      return (c.variants as { label: string; pct: number }[]).map((v) => `${v.label} ${v.pct}%`).join(' · ')
    case 'update-profile':
      return c.field ? `${c.action === 'tag' ? 'Add tag' : 'Set'} ${c.field}${c.value ? ` = ${c.value}` : ''}` : 'Nothing set yet'
    case 'webhook':
      return c.url ? `${c.method} ${String(c.url).replace(/^https?:\/\//, '')}` : 'No URL yet'
    case 'exit':
      return c.reason || 'Customer leaves the journey'
  }
}

/* ---------- ids ---------- */

/** Ids only count up (never reused after a delete), so a live journey's customers can't land on a different block. */
let lastId = 0
export function idGen(g: FlowGraph) {
  const taken = new Set(g.nodes.map((n) => n.id))
  return () => {
    do lastId++; while (taken.has(`n${lastId}`))
    taken.add(`n${lastId}`)
    return `n${lastId}`
  }
}
export const edgeId = (source: string, handle: string) => `${source}-${handle}`
export const mkEdge = (source: string, target: string, handle = 'out'): FlowEdge => ({ id: edgeId(source, handle), source, target, handle })
export const cloneGraph = (g: FlowGraph): FlowGraph => JSON.parse(JSON.stringify(g)) as FlowGraph

/* ---------- traversal helpers ---------- */

const outEdges = (g: FlowGraph, id: string) => g.edges.filter((e) => e.source === id)

function descendants(g: FlowGraph, start: string): Set<string> {
  const seen = new Set<string>()
  const stack = [start]
  while (stack.length) {
    const id = stack.pop()!
    if (seen.has(id)) continue
    seen.add(id)
    for (const e of outEdges(g, id)) stack.push(e.target)
  }
  return seen
}

export function depths(g: FlowGraph): Map<string, number> {
  const indeg = new Map<string, number>(g.nodes.map((n) => [n.id, 0]))
  g.edges.forEach((e) => indeg.set(e.target, (indeg.get(e.target) ?? 0) + 1))
  const depth = new Map<string, number>()
  const queue = g.nodes.filter((n) => (indeg.get(n.id) ?? 0) === 0).map((n) => n.id)
  queue.forEach((id) => depth.set(id, 0))
  while (queue.length) {
    const id = queue.shift()!
    for (const e of outEdges(g, id)) {
      depth.set(e.target, Math.max(depth.get(e.target) ?? 0, (depth.get(id) ?? 0) + 1))
      indeg.set(e.target, (indeg.get(e.target) ?? 1) - 1)
      if (indeg.get(e.target) === 0) queue.push(e.target)
    }
  }
  g.nodes.forEach((n) => { if (!depth.has(n.id)) depth.set(n.id, 0) })
  return depth
}

export const triggerOf = (g: FlowGraph) => g.nodes.find((n) => n.type === 'trigger')

export function pruneUnreachable(g: FlowGraph): FlowGraph {
  const root = triggerOf(g)
  if (!root) return g
  const keep = descendants(g, root.id)
  return { nodes: g.nodes.filter((n) => keep.has(n.id)), edges: g.edges.filter((e) => keep.has(e.source) && keep.has(e.target)) }
}

/** Nearest node where all branches of a branching node meet again. */
function joinOf(g: FlowGraph, id: string): string | undefined {
  const node = g.nodes.find((n) => n.id === id)!
  const sets = outputsOf(node)
    .map((o) => g.edges.find((e) => e.source === id && e.handle === o.id))
    .filter((e): e is FlowEdge => !!e)
    .map((e) => descendants(g, e.target))
  if (sets.length < 2) return undefined
  const common = [...sets[0]].filter((n) => sets.every((s) => s.has(n)))
  if (!common.length) return undefined
  const d = depths(g)
  return common.sort((a, b) => (d.get(a) ?? 0) - (d.get(b) ?? 0))[0]
}

/* ---------- layout (top to bottom) ---------- */

export const NODE_W = 248
export const COL_W = 290
export const ROW_H = 210

export function layoutGraph(g: FlowGraph): Record<string, { x: number; y: number }> {
  const depth = depths(g)
  const parents = new Map<string, { id: string; idx: number; k: number }[]>()
  for (const n of g.nodes) {
    const outs = outputsOf(n)
    for (const e of outEdges(g, n.id)) {
      const idx = Math.max(0, outs.findIndex((o) => o.id === e.handle))
      parents.set(e.target, [...(parents.get(e.target) ?? []), { id: n.id, idx, k: outs.length }])
    }
  }
  const layers = new Map<number, FlowNode[]>()
  g.nodes.forEach((n) => layers.set(depth.get(n.id) ?? 0, [...(layers.get(depth.get(n.id) ?? 0) ?? []), n]))
  const x = new Map<string, number>()
  const maxDepth = Math.max(0, ...depth.values())
  for (let d = 0; d <= maxDepth; d++) {
    const layer = layers.get(d) ?? []
    const desired = layer.map((n) => {
      const ps = parents.get(n.id)
      if (!ps?.length) return { n, x: 0 }
      const xs = ps.map((p) => (x.get(p.id) ?? 0) + (p.idx - (p.k - 1) / 2) * COL_W)
      return { n, x: xs.reduce((a, b) => a + b, 0) / xs.length }
    })
    desired.sort((a, b) => a.x - b.x)
    const placed: number[] = []
    desired.forEach((it, i) => placed.push(i === 0 ? it.x : Math.max(it.x, placed[i - 1] + COL_W)))
    const shift = placed.length ? (placed.reduce((a, b) => a + b, 0) - desired.reduce((a, b) => a + b.x, 0)) / placed.length : 0
    desired.forEach((it, i) => x.set(it.n.id, placed[i] - shift))
  }
  const out: Record<string, { x: number; y: number }> = {}
  g.nodes.forEach((n) => { out[n.id] = { x: (x.get(n.id) ?? 0) - NODE_W / 2, y: (depth.get(n.id) ?? 0) * ROW_H } })
  return out
}

/* ---------- editing operations ---------- */

export function makeNode(g: FlowGraph, type: BlockType, config?: Cfg): FlowNode {
  return { id: idGen(g)(), type, config: config ?? defaultConfig(type) }
}

/** Insert a block on an existing connection. Branching blocks rejoin at the next block. */
export function insertOnEdge(g: FlowGraph, edgeIdValue: string, type: BlockType): { graph: FlowGraph; id: string } | { error: string } {
  const e = g.edges.find((x) => x.id === edgeIdValue)
  if (!e) return { error: 'That connection no longer exists.' }
  if (type === 'exit') return { error: 'Exit blocks can only end a path. Add one at the end of a branch.' }
  if (type === 'trigger') return { error: 'A journey has exactly one trigger.' }
  const node = makeNode(g, type)
  const edges = g.edges.filter((x) => x.id !== e.id)
  edges.push(mkEdge(e.source, node.id, e.handle))
  for (const o of outputsOf(node)) edges.push(mkEdge(node.id, e.target, o.id))
  return { graph: { nodes: [...g.nodes, node], edges }, id: node.id }
}

/** Append a block at an open end (a path that has no next block yet). */
export function appendAfter(g: FlowGraph, nodeId: string, handle: string, type: BlockType): { graph: FlowGraph; id: string } | { error: string } {
  if (type === 'trigger') return { error: 'A journey has exactly one trigger.' }
  if (g.edges.some((e) => e.source === nodeId && e.handle === handle)) return { error: 'That path already continues.' }
  const node = makeNode(g, type)
  return { graph: { nodes: [...g.nodes, node], edges: [...g.edges, mkEdge(nodeId, node.id, handle)] }, id: node.id }
}

export function deleteNode(g: FlowGraph, id: string): FlowGraph {
  const node = g.nodes.find((n) => n.id === id)
  if (!node || node.type === 'trigger') return g
  const incoming = g.edges.filter((e) => e.target === id)
  const outgoing = outEdges(g, id)
  let next: string | undefined
  if (isBranching(node)) next = joinOf(g, id) ?? outgoing[0]?.target
  else next = outgoing[0]?.target
  let edges = g.edges.filter((e) => e.source !== id && e.target !== id)
  if (next) {
    for (const inc of incoming) {
      edges = edges.filter((e) => !(e.source === inc.source && e.handle === inc.handle))
      edges.push(mkEdge(inc.source, next, inc.handle))
    }
  }
  return pruneUnreachable({ nodes: g.nodes.filter((n) => n.id !== id), edges })
}

export function setConfig(g: FlowGraph, id: string, patch: Cfg): FlowGraph {
  const nodes = g.nodes.map((n) => (n.id === id ? { ...n, config: { ...n.config, ...patch } } : n))
  const updated = nodes.find((n) => n.id === id)!
  const valid = new Set(outputsOf(updated).map((o) => o.id))
  const edges = g.edges.filter((e) => e.source !== id || valid.has(e.handle))
  return pruneUnreachable({ nodes, edges })
}

/* ---------- copy / paste ---------- */

export interface Clip {
  kind: 'block' | 'branch'
  nodes: FlowNode[]
  edges: FlowEdge[]
  entry: string
  tails: { from: string; handle: string }[]
}

export function copyBlock(g: FlowGraph, id: string): Clip | undefined {
  const node = g.nodes.find((n) => n.id === id)
  if (!node || node.type === 'trigger') return undefined
  return {
    kind: 'block', nodes: [JSON.parse(JSON.stringify(node))], edges: [], entry: id,
    tails: outputsOf(node).map((o) => ({ from: id, handle: o.id })),
  }
}

export function copyBranch(g: FlowGraph, id: string): Clip | undefined {
  const node = g.nodes.find((n) => n.id === id)
  if (!node || !isBranching(node)) return undefined
  const join = joinOf(g, id)
  const region = new Set<string>()
  const stack = [id]
  while (stack.length) {
    const cur = stack.pop()!
    if (cur === join || region.has(cur)) continue
    region.add(cur)
    outEdges(g, cur).forEach((e) => stack.push(e.target))
  }
  const nodes = g.nodes.filter((n) => region.has(n.id)).map((n) => JSON.parse(JSON.stringify(n)) as FlowNode)
  const edges = g.edges.filter((e) => region.has(e.source) && region.has(e.target))
  const tails = g.edges.filter((e) => region.has(e.source) && e.target === join).map((e) => ({ from: e.source, handle: e.handle }))
  return { kind: 'branch', nodes, edges, entry: id, tails }
}

export type PasteTarget = { edgeId: string } | { nodeId: string; handle: string }

export function pasteClip(g: FlowGraph, clip: Clip, target: PasteTarget): { graph: FlowGraph; id: string } | { error: string } {
  const gen = idGen(g)
  const map = new Map<string, string>()
  clip.nodes.forEach((n) => map.set(n.id, gen()))
  const nodes = clip.nodes.map((n) => ({ ...n, id: map.get(n.id)!, config: JSON.parse(JSON.stringify(n.config)) as Cfg }))
  const inner = clip.edges.map((e) => mkEdge(map.get(e.source)!, map.get(e.target)!, e.handle))
  const entry = map.get(clip.entry)!

  let source: string, handle: string, tgt: FlowEdge | undefined
  if ('edgeId' in target) {
    tgt = g.edges.find((e) => e.id === target.edgeId)
    if (!tgt) return { error: 'That connection no longer exists.' }
    source = tgt.source; handle = tgt.handle
  } else {
    source = target.nodeId; handle = target.handle
    tgt = g.edges.find((e) => e.source === source && e.handle === handle)
  }
  let edges = g.edges.filter((e) => !(e.source === source && e.handle === handle))
  edges.push(mkEdge(source, entry, handle))
  edges = [...edges, ...inner]
  if (tgt) {
    if (clip.tails.length === 0) {
      const t = g.nodes.find((n) => n.id === tgt!.target)
      if (t?.type !== 'exit') return { error: 'This copied branch ends the journey. Paste it just before an Exit block.' }
    }
    for (const t of clip.tails) edges.push(mkEdge(map.get(t.from)!, tgt.target, t.handle))
  }
  return { graph: pruneUnreachable({ nodes: [...g.nodes, ...nodes], edges }), id: entry }
}

/* ---------- validation: pre-publish check ---------- */

const hasContent = (c: Cfg) => !!(c.templateId || c.templateName || String(c.body ?? '').trim())

export function validateGraph(g: FlowGraph): Issue[] {
  const issues: Issue[] = []
  if (!triggerOf(g)) issues.push({ severity: 'error', message: 'The journey has no Trigger block.' })
  for (const n of g.nodes) {
    const c = n.config
    const t = nodeTitle(n)
    const err = (message: string) => issues.push({ nodeId: n.id, severity: 'error', message: `${t}: ${message}` })
    switch (n.type) {
      case 'trigger':
        if (c.kind === 'event' && !c.event) err('choose the event that starts the journey.')
        if (c.kind === 'date' && !c.dateField) err('choose the date field.')
        break
      case 'send':
        if (!c.channel) err('choose a channel.')
        if (!hasContent(c)) err('pick a template or write the message content.')
        if (c.channel === 'whatsapp' && c.templateId && libraryTemplates.find((x) => x.id === c.templateId)?.status !== 'approved') err('WhatsApp only sends approved templates. Pick an approved one.')
        if (c.channel === 'email' && !c.templateId && !c.templateName && !String(c.subject ?? '').trim()) err('add an email subject line.')
        break
      case 'wait':
        if (c.mode === 'time-of-day' ? !c.time : !(Number(c.amount) > 0)) err('set how long to wait.')
        break
      case 'wait-event':
        if (!c.event) err('choose the event to wait for.')
        if (!(Number(c.amount) > 0)) err('set a time limit.')
        break
      case 'condition':
        if (!c.field) err('choose the field to check.')
        else if (!String(c.value ?? '').trim()) err('enter a value to compare with.')
        break
      case 'ab-split': {
        const total = (c.variants as { pct: number }[]).reduce((a, v) => a + Number(v.pct), 0)
        if (total !== 100) err(`variant shares add up to ${total}%, they must total 100%.`)
        break
      }
      case 'update-profile':
        if (!c.field) err('choose the field or tag to set.')
        break
      case 'webhook':
        if (!/^https?:\/\/\S+/.test(String(c.url ?? ''))) err('enter a valid URL starting with http:// or https://.')
        if (String(c.payload ?? '').trim()) { try { JSON.parse(String(c.payload)) } catch { err('the payload is not valid JSON.') } }
        break
    }
    for (const o of outputsOf(n)) {
      if (!g.edges.some((e) => e.source === n.id && e.handle === o.id)) {
        issues.push({ nodeId: n.id, severity: 'warning', message: `${t}${o.label ? ` (${o.label})` : ''}: path has no next block. Customers leave the journey here. Add an Exit block to make it explicit.` })
      }
    }
  }
  return issues
}

/* ---------- deterministic live numbers ---------- */

export const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const WAIT_FRACTION: Partial<Record<BlockType, number>> = { wait: 0.24, 'wait-event': 0.3, send: 0.02 }

export function computeCounts(g: FlowGraph, entered: number, converted: number, ctr: number, key: string): Record<string, NodeCounts> {
  const d = depths(g)
  const order = [...g.nodes].sort((a, b) => (d.get(a.id) ?? 0) - (d.get(b.id) ?? 0))
  const inflow = new Map<string, number>()
  const result: Record<string, NodeCounts> = {}
  const trigger = triggerOf(g)
  if (trigger) inflow.set(trigger.id, entered)
  for (const n of order) {
    const reached = Math.round(inflow.get(n.id) ?? 0)
    const r = seeded(hashStr(`${key}:${n.id}`))
    const waiting = n.type === 'exit' ? 0 : Math.round(reached * (WAIT_FRACTION[n.type] ?? 0.01) * (0.8 + r() * 0.4))
    const dropped = n.type === 'send' ? Math.round(reached * (0.015 + r() * 0.02)) : 0
    const moved = n.type === 'exit' ? 0 : Math.max(0, reached - waiting - dropped)
    const isSend = n.type === 'send'
    const sent = isSend ? reached - dropped : 0
    const delivered = isSend ? Math.round(sent * (0.95 + r() * 0.04)) : 0
    const clicked = isSend ? Math.round(delivered * (ctr / 100) * (0.6 + r() * 0.8)) : 0
    result[n.id] = { reached, waiting, moved, sent, delivered, clicked, converted: 0, dropped }
    const outs = outputsOf(n)
    outs.forEach((o, i) => {
      let share = 1
      if (n.type === 'condition' || n.type === 'wait-event') {
        const yes = 0.35 + r() * 0.3
        share = o.id === 'yes' ? yes : 1 - yes
      } else if (n.type === 'ab-split') {
        share = Number((n.config.variants as { pct: number }[])[i]?.pct ?? 0) / 100
      }
      const e = g.edges.find((x) => x.source === n.id && x.handle === o.id)
      if (e) inflow.set(e.target, (inflow.get(e.target) ?? 0) + moved * share)
    })
  }
  const totalClicks = Object.values(result).reduce((a, c) => a + c.clicked, 0) || 1
  Object.values(result).forEach((c) => { c.converted = Math.round((c.clicked / totalClicks) * converted) })
  return result
}

export const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0)
