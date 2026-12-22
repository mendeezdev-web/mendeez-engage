import { describe, expect, it } from 'vitest'
import { appendAfter, deleteNode, insertOnEdge, mkEdge, validateGraph } from './graph'
import { setLibraryTemplates } from './registry'
import { getFlowTemplate } from './templates'
import type { FlowGraph, FlowNode } from './types'

setLibraryTemplates([
  { id: 'tp1', channel: 'whatsapp', name: 'Approved fixture', status: 'approved', subject: null, preview: '' },
  { id: 'tp2', channel: 'whatsapp', name: 'Pending fixture', status: 'pending', subject: null, preview: '' },
])

const n = (id: string, type: FlowNode['type'], config = {}): FlowNode => ({ id, type, config })
const ok = <T extends object>(r: T | { error: string }): T => { if ('error' in r) throw new Error(r.error); return r }

describe('deleteNode', () => {
  it('on a branching block removes the whole branch up to the join', () => {
    const g: FlowGraph = {
      nodes: [n('t', 'trigger'), n('c', 'condition'), n('a', 'send'), n('b', 'send'), n('j', 'exit')],
      edges: [mkEdge('t', 'c'), mkEdge('c', 'a', 'yes'), mkEdge('c', 'b', 'no'), mkEdge('a', 'j'), mkEdge('b', 'j')],
    }
    const next = deleteNode(g, 'c')
    expect(g.nodes.length - next.nodes.length).toBe(3)
    expect(next.edges.some((e) => e.source === 't' && e.target === 'j')).toBe(true)
  })
})

describe('ids', () => {
  it('are not reused after delete then add', () => {
    const g0: FlowGraph = { nodes: [n('t', 'trigger')], edges: [] }
    const r1 = ok(appendAfter(g0, 't', 'out', 'wait'))
    const deleted = deleteNode(r1.graph, r1.id)
    const r2 = ok(appendAfter(deleted, 't', 'out', 'wait'))
    expect(r2.id).not.toBe(r1.id)
    const r3 = ok(insertOnEdge(r2.graph, 't-out', 'wait'))
    expect(new Set(r3.graph.nodes.map((x) => x.id)).size).toBe(r3.graph.nodes.length)
  })
})

describe('validateGraph', () => {
  const msgs = (nodes: FlowNode[]) => validateGraph({ nodes: [n('t', 'trigger', { kind: 'event', event: 'x' }), ...nodes], edges: [] }).map((i) => i.message)
  it('flags WhatsApp sends using a non-approved template', () => {
    expect(msgs([n('s', 'send', { channel: 'whatsapp', templateId: 'tp2' })]).some((m) => m.includes('approved'))).toBe(true)
    expect(msgs([n('s', 'send', { channel: 'whatsapp', templateId: 'tp1' })]).some((m) => m.includes('approved'))).toBe(false)
  })
  it('flags a WhatsApp send with no library template at all', () => {
    expect(msgs([n('s', 'send', { channel: 'whatsapp', body: 'free text' })]).some((m) => m.includes('approved'))).toBe(true)
  })
  it('flags invalid webhook payload JSON', () => {
    const w = (payload: string) => msgs([n('w', 'webhook', { url: 'https://a.example', payload })]).some((m) => m.includes('JSON'))
    expect(w('{bad')).toBe(true)
    expect(w('{"a":"{{x}}"}')).toBe(false)
  })
})

describe('COD template', () => {
  it('routes an unrecognised reply to the clarify step, never to Address change', () => {
    const g = getFlowTemplate('cod')!.build()
    const to = (src: string, handle: string) => g.edges.find((e) => e.source === src && e.handle === handle)?.target
    expect(to('c_canc', 'no')).toBe('c_addr')
    expect(to('c_addr', 'yes')).toBe('h_addr')
    expect(to('c_addr', 'no')).toBe('s_clar')
  })
  it('return-received issues store credit only on an explicit Store credit reply', () => {
    const g = getFlowTemplate('return-received')!.build()
    const to = (src: string, handle: string) => g.edges.find((e) => e.source === src && e.handle === handle)?.target
    expect(to('c1', 'no')).toBe('c2')
    expect(to('c2', 'yes')).toBe('h2')
    expect(to('c2', 'no')).toBe('s2')
  })
})
