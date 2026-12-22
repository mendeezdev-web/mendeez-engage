import { describe, expect, it } from 'vitest'
import { validateJourney, type EdgeRow, type NodeRow } from '../jobs/journeys'
import { conditionRules, fieldRule, fromEngine, graphSchema, toEngine, validateJourneyGraph, type UiGraph, type UiNode } from './journeys-graph'

const TPL = '11111111-1111-4111-8111-111111111111'
const WA = '22222222-2222-4222-8222-222222222222'
const SEG = '33333333-3333-4333-8333-333333333333'
const n = (id: string, type: UiNode['type'], config: Record<string, unknown> = {}): UiNode => ({ id, type, config: { label: id, ...config } })
const e = (source: string, target: string, handle = 'out') => ({ id: `${source}-${handle}`, source, target, handle })

const full = (): UiGraph => ({
  nodes: [
    n('t', 'trigger', { kind: 'event', event: 'Added to Cart' }),
    n('w', 'wait', { mode: 'duration', amount: 2, unit: 'hours' }),
    n('s', 'send', { channel: 'sms', body: 'Hi {{name}}', transactional: false }),
    n('we', 'wait-event', { event: 'Complete Order', amount: 1, unit: 'days' }),
    n('c', 'condition', { field: 'City', op: 'is', value: 'Lahore' }),
    n('ab', 'ab-split', { variants: [{ id: 'a', label: 'A', pct: 60 }, { id: 'b', label: 'B', pct: 40 }] }),
    n('u', 'update-profile', { action: 'tag', field: 'vip' }),
    n('h', 'webhook', { method: 'POST', url: 'https://example.com/hook', payload: '{"a":1}' }),
    n('x', 'exit'),
  ],
  edges: [e('t', 'w'), e('w', 's'), e('s', 'we'), e('we', 'c', 'yes'), e('we', 'x', 'no'), e('c', 'ab', 'yes'), e('c', 'x', 'no'), e('ab', 'u', 'a'), e('ab', 'h', 'b'), e('u', 'x'), e('h', 'x')],
})

describe('toEngine / fromEngine', () => {
  it('round-trips the whole builder graph', () => {
    const g = full()
    const m = toEngine(g)
    expect(m.problems).toEqual([])
    const back = fromEngine(m.nodes.map((x) => ({ key: x.key, type: x.type, config: x.config, position: x.position })), m.edges)
    expect(back.nodes).toEqual(g.nodes)
    expect([...back.edges].sort((a, b) => a.id.localeCompare(b.id))).toEqual([...g.edges].sort((a, b) => a.id.localeCompare(b.id)))
  })

  it('writes the config shapes the engine reads', () => {
    const m = toEngine(full())
    const cfg = (k: string) => m.nodes.find((x) => x.key === k)!.config
    expect(m.nodes.find((x) => x.key === 'we')!.type).toBe('wait_event')
    expect(cfg('w')).toMatchObject({ hours: 2 })
    expect(cfg('s')).toMatchObject({ channel: 'sms', purpose: 'marketing', content: { body: 'Hi {{name}}' } })
    expect(cfg('we')).toMatchObject({ event: 'Complete Order', timeout: { days: 1 } })
    expect(cfg('c')).toMatchObject({ rules: { op: 'and', items: [{ kind: 'attribute', field: 'city', op: 'eq', value: 'Lahore' }] } })
    expect(cfg('ab')).toMatchObject({ weights: { A: 60, B: 40 } })
    expect(cfg('u')).toMatchObject({ tag: 'vip' })
    expect(cfg('h')).toMatchObject({ url: 'https://example.com/hook', body: { a: 1 } })
    const labels = (from: string) => m.edges.filter((x) => x.from_key === from).map((x) => x.label).sort()
    expect(labels('we')).toEqual(['event', 'timeout'])
    expect(labels('c')).toEqual(['no', 'yes'])
    expect(labels('ab')).toEqual(['A', 'B'])
    expect(labels('t')).toEqual(['next'])
  })

  it('passes the engine\'s own pre-publish validation', () => {
    const m = toEngine(full())
    const nodes = m.nodes.map((x) => ({ journey_id: 'j', version: 1, key: x.key, type: x.type, config: x.config })) as NodeRow[]
    expect(validateJourney(nodes, m.edges as EdgeRow[])).toEqual([])
  })

  it('uses a template id only when it is a real uuid, and maps coupons to the discount spec', () => {
    const g: UiGraph = { nodes: [n('t', 'trigger'), n('s', 'send', { channel: 'whatsapp', contentMode: 'template', templateId: TPL, coupon: { offer: '10% off', expiryHours: 48 } }), n('s2', 'send', { channel: 'whatsapp', templateId: 'tp1', templateName: 'x' })], edges: [] }
    const m = toEngine(g)
    expect(m.nodes[1]!.config).toMatchObject({ template_id: TPL, discount: { type: 'percentage', value: 10, expiryDays: 2 } })
    expect(m.nodes[2]!.config.template_id).toBeUndefined()
  })

  it('reports a coupon the engine could not read', () => {
    const m = toEngine({ nodes: [n('s', 'send', { channel: 'sms', body: 'hi', coupon: { offer: 'a nice gift' } })], edges: [] })
    expect(m.problems[0]?.message).toMatch(/percentage/)
  })
})

describe('condition fields', () => {
  it('maps builder fields to customer facts and event context', () => {
    expect(fieldRule('Payment method', 'is', 'COD')).toEqual({ kind: 'attribute', field: 'ctx.payment_method', op: 'eq', value: 'COD' })
    expect(fieldRule('Total orders', 'greater than', '3')).toEqual({ kind: 'attribute', field: 'total_orders', op: 'gt', value: 3 })
    expect(fieldRule('Channel consent: WhatsApp', 'is', 'yes')).toEqual({ kind: 'attribute', field: 'consent.whatsapp', op: 'eq', value: true })
    expect(fieldRule('Has ordered', 'is not', 'yes')).toEqual({ kind: 'attribute', field: 'total_orders', op: 'lte', value: 0 })
  })
  it('resolves "In segment" by name and rejects what the engine cannot evaluate', () => {
    expect(fieldRule('In segment', 'is', 'High COD risk', new Map([['high cod risk', SEG]]))).toEqual({ kind: 'segment', segmentId: SEG })
    expect(typeof fieldRule('In segment', 'is', 'Nope', new Map())).toBe('string')
    expect(typeof fieldRule('In segment', 'is not', 'x')).toBe('string')
    expect(typeof fieldRule('Total orders', 'greater than', 'many')).toBe('string')
    expect(typeof fieldRule('Mystery', 'is', 'x')).toBe('string')
    expect(typeof conditionRules({ field: 'City', op: 'is', value: '' })).toBe('string')
  })
})

describe('graphSchema', () => {
  it('rejects duplicate ids, dangling edges and two triggers', () => {
    expect(graphSchema.safeParse({ nodes: [n('a', 'trigger'), n('a', 'exit')], edges: [] }).success).toBe(false)
    expect(graphSchema.safeParse({ nodes: [n('a', 'trigger')], edges: [e('a', 'zz')] }).success).toBe(false)
    expect(graphSchema.safeParse({ nodes: [n('a', 'trigger'), n('b', 'trigger')], edges: [] }).success).toBe(false)
    expect(graphSchema.safeParse(full()).success).toBe(true)
  })
})

describe('validateJourneyGraph', () => {
  const ctx = {
    templates: new Map([[WA, { id: WA, channel: 'whatsapp', name: 'cart', wa_status: 'approved', wa_template_name: 'cart' }], [TPL, { id: TPL, channel: 'whatsapp', name: 'draft', wa_status: 'pending', wa_template_name: 'd' }]]),
    segmentIdByName: new Map<string, string>(),
  }
  const msgs = (nodes: UiNode[], edges = [e('t', nodes[0]!.id), e(nodes[0]!.id, 'x')]) =>
    validateJourneyGraph({ nodes: [n('t', 'trigger', { kind: 'event', event: 'Added to Cart' }), ...nodes, n('x', 'exit')], edges }, ctx).filter((i) => i.severity === 'error').map((i) => i.message)

  it('is clean for a complete journey', () => {
    expect(validateJourneyGraph(full(), ctx).filter((i) => i.severity === 'error')).toEqual([])
  })
  it('only lets approved WhatsApp templates through', () => {
    expect(msgs([n('s', 'send', { channel: 'whatsapp', templateId: WA })])).toEqual([])
    expect(msgs([n('s', 'send', { channel: 'whatsapp', templateId: TPL })]).join()).toMatch(/pending/)
    expect(msgs([n('s', 'send', { channel: 'whatsapp', body: 'free text' })]).join()).toMatch(/approved/)
  })
  it('flags a missing template, wrong channel, private webhook URL, bad split and unknown segment', () => {
    expect(msgs([n('s', 'send', { channel: 'sms', contentMode: 'template', templateId: '44444444-4444-4444-8444-444444444444' })]).join()).toMatch(/no longer exists/)
    expect(msgs([n('s', 'send', { channel: 'sms', contentMode: 'template', templateId: WA })]).join()).toMatch(/whatsapp template/)
    expect(msgs([n('h', 'webhook', { url: 'http://127.0.0.1:5432/x' })]).join()).toMatch(/private/)
    expect(msgs([n('h', 'webhook', { url: 'ftp://x' })]).join()).toMatch(/valid URL/)
    expect(msgs([n('a', 'ab-split', { variants: [{ id: 'a', label: 'A', pct: 30 }, { id: 'b', label: 'B', pct: 30 }] })]).join()).toMatch(/60%/)
    expect(msgs([n('c', 'condition', { field: 'In segment', op: 'is', value: 'Ghost' })]).join()).toMatch(/not found/)
  })
  it('flags a trigger without an event or without a next step', () => {
    const r = validateJourneyGraph({ nodes: [n('t', 'trigger', { kind: 'event' }), n('x', 'exit')], edges: [] }, ctx)
    expect(r.filter((i) => i.severity === 'error').length).toBeGreaterThanOrEqual(2)
  })
})
