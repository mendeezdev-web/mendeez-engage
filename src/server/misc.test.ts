import { describe, expect, it } from 'vitest'
import { pickWinner, splitForTest, zScore } from './core/abtest'
import { evaluateGroup, matchDate, type CustomerFacts, type RuleGroup } from './core/segments'
import { smsInfo, withOptOut } from './lib/sms'
import { backoffSeconds, STATUS_RANK } from './core/send'
import { TokenBucket } from './lib/ratelimit'
import { pktDayKey, pktWeekKey } from './lib/time'
import { hmacSha256, signToken, toBase64, toHex, verifyHexHmac, verifyMetaSignature, verifyShopifyHmac, verifyToken } from './lib/crypto'
import { nextKey, pickBranch, validateJourney, waitUntil, type EdgeRow, type NodeRow } from './jobs/journeys'
import { nextPeriodicRun } from './jobs/campaigns'
import { checkWhatsAppTemplate } from './core/wacheck'
import { matchingProducts, scoreBuyer, type CustomerSignals, type ProductInfo } from './core/recommend'
import { renderTemplate } from './core/render'
import { addUtm } from './core/links'
import { classifyWaError } from './providers/whatsapp'
import { errorRowsCsv, findDuplicates, parseRows } from './core/uploads'
import { clampDiscount } from './core/discount'
import { failingChannels } from './jobs/monitor'
import { parseOptKeyword } from './core/consent'

describe('A/B winner selection', () => {
  const v = (label: string, sent: number, clicks: number, revenue = 0) => ({ versionId: 'v' + label, label, sent, clicks, revenue })
  it('picks the version with the best click rate', () => {
    const d = pickWinner([v('A', 1000, 40), v('B', 1000, 90)], 'clicks')
    expect(d.winner?.label).toBe('B')
    expect(d.reason).toBe('winner')
    expect(d.confident).toBe(true)
  })
  it('compares rates, not totals, when the slices differ', () => {
    expect(pickWinner([v('A', 500, 50), v('B', 2000, 120)], 'clicks').winner?.label).toBe('A')
  })
  it('can choose by revenue per recipient', () => {
    expect(pickWinner([v('A', 1000, 90, 10_000), v('B', 1000, 40, 50_000)], 'revenue').winner?.label).toBe('B')
  })
  it('flags weak evidence and ties, and handles no data', () => {
    expect(pickWinner([v('A', 100, 10), v('B', 100, 11)], 'clicks').confident).toBe(false)
    expect(pickWinner([v('A', 100, 10), v('B', 100, 10)], 'clicks')).toMatchObject({ reason: 'tie', winner: { label: 'A' } })
    expect(pickWinner([v('A', 100, 0), v('B', 100, 0)], 'clicks')).toMatchObject({ reason: 'no_data', winner: null })
    expect(zScore(v('A', 0, 0), v('B', 0, 0))).toBe(0)
  })
  it('splits an audience into test slices and a holdout', () => {
    const { slices, holdout } = splitForTest(Array.from({ length: 1000 }, (_, i) => i), 2, 20)
    expect(slices.map((s) => s.length)).toEqual([100, 100])
    expect(holdout).toHaveLength(800)
    expect(new Set([...slices.flat(), ...holdout]).size).toBe(1000)
  })
})

describe('segment rule engine', () => {
  const now = new Date('2026-12-20T12:00:00Z')
  const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000).toISOString()
  const facts = (over: Partial<CustomerFacts> = {}): CustomerFacts => ({
    attrs: { city: 'Lahore', total_orders: 3, total_spent: 40000, email: 'a@b.com', consent_whatsapp: true, cod_refused: 1, cod_returned: 1, days_since_last_order: 70, custom: { size: 'M' }, ...over.attrs },
    events: { 'Complete Order': [{ at: daysAgo(180), properties: { total: 9000 } }], ...over.events }, purchases: over.purchases ?? [], segments: over.segments ?? new Set(),
  })
  const g = (...items: RuleGroup['items']): RuleGroup => ({ op: 'and', items })

  it('Did Event + Have Attribute (the "ordered and has an email" example)', () => {
    expect(evaluateGroup(g({ kind: 'did_event', event: 'Complete Order' }, { kind: 'attribute', field: 'email', op: 'exists' }), facts(), now)).toBe(true)
    expect(evaluateGroup(g({ kind: 'did_event', event: 'Complete Order' }, { kind: 'attribute', field: 'email', op: 'exists' }), facts({ attrs: { email: null } }), now)).toBe(false)
  })
  it('"was exactly 180 days ago" AND "did not do Complete Order in the last 179 days"', () => {
    const rules = g({ kind: 'did_event', event: 'Complete Order', date: { type: 'exactly_days_ago', n: 180 } }, { kind: 'not_event', event: 'Complete Order', date: { type: 'in_last_days', n: 179 } })
    expect(evaluateGroup(rules, facts(), now)).toBe(true)
    expect(evaluateGroup(rules, facts({ events: { 'Complete Order': [{ at: daysAgo(180), properties: {} }, { at: daysAgo(10), properties: {} }] } }), now)).toBe(false)
  })
  it('date conditions: before / after / between / in the last', () => {
    const at = '2026-12-01T10:00:00Z'
    expect(matchDate(at, { type: 'before', date: '2026-12-10' }, now)).toBe(true)
    expect(matchDate(at, { type: 'after', date: '2026-12-10' }, now)).toBe(false)
    expect(matchDate(at, { type: 'between', from: '2026-11-25', to: '2026-12-05' }, now)).toBe(true)
    expect(matchDate(at, { type: 'in_last_days', n: 30 }, now)).toBe(true)
    expect(matchDate(at, { type: 'in_last_days', n: 10 }, now)).toBe(false)
  })
  it('OR groups, nested groups, COD risk, consent, custom fields', () => {
    const nested: RuleGroup = { op: 'or', items: [{ kind: 'attribute', field: 'city', op: 'eq', value: 'Karachi' }, g({ kind: 'attribute', field: 'cod_bad_orders', op: 'gte', value: 2 }, { kind: 'attribute', field: 'consent.whatsapp', op: 'eq', value: true })] }
    expect(evaluateGroup(nested, facts(), now)).toBe(true)
    expect(evaluateGroup(g({ kind: 'attribute', field: 'custom.size', op: 'eq', value: 'm' }), facts(), now)).toBe(true)
    expect(evaluateGroup(g({ kind: 'attribute', field: 'total_orders', op: 'gte', value: 4 }), facts(), now)).toBe(false)
  })
  it('count of events, event properties, bought a category, engagement, segment membership', () => {
    const f = facts({ events: { 'Page Viewed': [1, 2, 3].map((n) => ({ at: daysAgo(n), properties: {} })) }, purchases: [{ category: 'Kurta', channel: 'in-store', at: daysAgo(5) }], segments: new Set(['seg-1']), attrs: { last_engagement: { whatsapp: { opened_at: daysAgo(3) } } } })
    expect(evaluateGroup(g({ kind: 'did_event', event: 'Page Viewed', count: { op: 'gte', value: 3 }, date: { type: 'in_last_days', n: 7 } }), f, now)).toBe(true)
    expect(evaluateGroup(g({ kind: 'did_event', event: 'Complete Order', properties: [{ field: 'total', op: 'gt', value: 5000 }] }), facts(), now)).toBe(true)
    expect(evaluateGroup(g({ kind: 'did_event', event: 'Complete Order', properties: [{ field: 'total', op: 'gt', value: 50000 }] }), facts(), now)).toBe(false)
    expect(evaluateGroup(g({ kind: 'bought', category: 'kurta', channel: 'in-store' }), f, now)).toBe(true)
    expect(evaluateGroup(g({ kind: 'bought', category: 'kurta', channel: 'online' }), f, now)).toBe(false)
    expect(evaluateGroup(g({ kind: 'engaged', channel: 'whatsapp', action: 'opened', within_days: 7 }), f, now)).toBe(true)
    expect(evaluateGroup(g({ kind: 'engaged', channel: 'whatsapp', action: 'opened', within_days: 1, negate: true }), f, now)).toBe(true)
    expect(evaluateGroup(g({ kind: 'segment', segmentId: 'seg-1' }), f, now)).toBe(true)
  })
  it('an empty rule set matches nobody', () => expect(evaluateGroup(g(), facts(), now)).toBe(false))
})

describe('SMS segments', () => {
  it('counts 160 chars per English part and 70 per Urdu part', () => {
    expect(smsInfo('a'.repeat(160))).toMatchObject({ parts: 1, encoding: 'GSM-7', perPart: 160 })
    expect(smsInfo('a'.repeat(161))).toMatchObject({ parts: 2, overOnePart: true })
    expect(smsInfo('ا'.repeat(70))).toMatchObject({ parts: 1, encoding: 'Unicode', perPart: 70 })
    expect(smsInfo('ا'.repeat(71))).toMatchObject({ parts: 2 })
  })
  it('adds the opt-out line once', () => {
    expect(withOptOut('Sale today')).toContain('Reply STOP to unsubscribe')
    expect(withOptOut(withOptOut('Sale today')).match(/STOP/g)).toHaveLength(1)
  })
})

describe('send pipeline helpers', () => {
  it('backoff grows exponentially with jitter and is capped at one hour', () => {
    const mid = () => 0.5
    expect([1, 2, 3, 4].map((n) => backoffSeconds(n, mid))).toEqual([15, 30, 60, 120])
    expect(backoffSeconds(20, mid)).toBe(3600)
    expect(backoffSeconds(3, () => 0)).toBeLessThan(backoffSeconds(3, () => 1))
  })
  it('message status only moves forward', () => {
    expect(STATUS_RANK.read).toBeGreaterThan(STATUS_RANK.delivered!)
    expect(STATUS_RANK.delivered).toBeGreaterThan(STATUS_RANK.sent!)
  })
  it('token bucket enforces the provider rate limit', () => {
    let t = 0
    const b = new TokenBucket(10, 10, () => t)
    expect(Array.from({ length: 10 }, () => b.take()).every((w) => w === 0)).toBe(true)
    expect(b.take()).toBeGreaterThan(0)
    t += 1000
    expect(b.take()).toBe(0)
  })
  it('frequency windows use the Karachi calendar (day rolls over at 19:00 UTC)', () => {
    expect(pktDayKey(new Date('2026-12-20T18:59:00Z'))).toBe('2026-12-20')
    expect(pktDayKey(new Date('2026-12-20T19:01:00Z'))).toBe('2026-12-21')
    expect(pktWeekKey(new Date('2026-12-21T05:00:00Z'))).toBe('2026-W52')
  })
  it('classifies WhatsApp errors: not-on-WhatsApp is permanent, throughput limits retry', () => {
    expect(classifyWaError(131026, 400, 'undeliverable')).toMatchObject({ ok: false, retriable: false, permanent: 'invalid_number' })
    expect(classifyWaError(131047, 400, 'window')).toMatchObject({ retriable: false, permanent: 'policy' })
    expect(classifyWaError(130429, 429, 'rate')).toMatchObject({ retriable: true })
    expect(classifyWaError(undefined, 503, 'down')).toMatchObject({ retriable: true })
  })
  it('finds channels with a delivery problem', () => {
    expect(failingChannels([{ channel: 'sms', sent: 20, failed: 20 }, { channel: 'email', sent: 500, failed: 5 }, { channel: 'push', sent: 3, failed: 3 }]).map((c) => c.channel)).toEqual(['sms'])
  })
  it('caps discounts to the configured limits (also for AI drafts)', () => {
    const s = { prefix: 'MDZ', max_percent: 30, max_fixed: 3000, default_expiry_days: 5, single_use: true }
    expect(clampDiscount({ type: 'percentage', value: 80 }, s).value).toBe(30)
    expect(clampDiscount({ type: 'fixed', value: 500 }, s).value).toBe(500)
  })
})

describe('webhook signatures and signed links', () => {
  it('verifies Shopify (base64) and Meta (sha256= hex) signatures', async () => {
    const body = '{"id":1}'
    const mac = await hmacSha256('secret', body)
    expect(await verifyShopifyHmac('secret', body, toBase64(mac))).toBe(true)
    expect(await verifyShopifyHmac('secret', body + ' ', toBase64(mac))).toBe(false)
    expect(await verifyShopifyHmac('secret', body, null)).toBe(false)
    expect(await verifyMetaSignature('secret', body, 'sha256=' + toHex(mac))).toBe(true)
    expect(await verifyMetaSignature('other', body, 'sha256=' + toHex(mac))).toBe(false)
    expect(await verifyHexHmac('secret', body, toHex(mac))).toBe(true)
  })
  it('signs and expires link tokens, rejects tampering', async () => {
    const t = await signToken('k', { o: 'order-1' }, 60)
    expect(await verifyToken('k', t)).toMatchObject({ o: 'order-1' })
    expect(await verifyToken('wrong', t)).toBeNull()
    expect(await verifyToken('k', t.replace(/.$/, (c) => (c === 'a' ? 'b' : 'a')))).toBeNull()
    expect(await verifyToken('k', await signToken('k', { o: 1 }, -10))).toBeNull()
  })
})

describe('journey engine helpers', () => {
  const nodes: NodeRow[] = [
    { journey_id: 'j', version: 1, key: 't', type: 'trigger', config: {} },
    { journey_id: 'j', version: 1, key: 's', type: 'send', config: { channel: 'whatsapp', template_id: 'x' } },
    { journey_id: 'j', version: 1, key: 'w', type: 'wait', config: { hours: 24 } },
    { journey_id: 'j', version: 1, key: 'e', type: 'exit', config: {} },
  ]
  const edges: EdgeRow[] = [{ from_key: 't', to_key: 's', label: 'next' }, { from_key: 's', to_key: 'w', label: 'next' }, { from_key: 'w', to_key: 'e', label: 'next' }]
  it('follows edges and labels', () => {
    expect(nextKey(edges, 't')).toBe('s')
    expect(nextKey([...edges, { from_key: 'c', to_key: 'a', label: 'yes' }, { from_key: 'c', to_key: 'b', label: 'no' }], 'c', 'no')).toBe('b')
    expect(nextKey(edges, 'e')).toBeNull()
  })
  it('splits A/B deterministically and roughly by weight', () => {
    expect(pickBranch('enr-1', { A: 50, B: 50 })).toBe(pickBranch('enr-1', { A: 50, B: 50 }))
    const counts = { A: 0, B: 0 }
    for (let i = 0; i < 2000; i++) counts[pickBranch('enr-' + i, { A: 50, B: 50 }) as 'A' | 'B']++
    expect(counts.A).toBeGreaterThan(800)
    expect(counts.B).toBeGreaterThan(800)
  })
  it('wait: fixed time or until a time of day (Pakistan time)', () => {
    const now = new Date('2026-12-21T10:00:00Z') // 15:00 PKT
    expect(waitUntil({ hours: 2 }, now).toISOString()).toBe('2026-12-21T12:00:00.000Z')
    expect(waitUntil({ until_time: '09:00' }, now).toISOString()).toBe('2026-12-22T04:00:00.000Z') // next 09:00 PKT
    expect(waitUntil({ days: 1, until_time: '09:00' }, now).toISOString()).toBe('2026-12-23T04:00:00.000Z') // wait 1 day, then until 09:00 PKT
  })
  it('flags blocks with missing settings before publishing', () => {
    expect(validateJourney(nodes, edges)).toEqual([])
    const bad = validateJourney([...nodes.filter((n) => n.key !== 's'), { journey_id: 'j', version: 1, key: 's', type: 'send', config: {} }], edges)
    expect(bad.join(' ')).toMatch(/channel missing/)
    expect(bad.join(' ')).toMatch(/content missing/)
    expect(validateJourney(nodes, edges.slice(0, 2)).join(' ')).toMatch(/no next step/)
  })
  it('periodic schedule: next daily / weekly slot', () => {
    const from = new Date('2026-12-21T10:00:00Z') // Monday 15:00 PKT
    expect(nextPeriodicRun({ frequency: 'daily', time: '12:00' }, from)?.toISOString()).toBe('2026-12-22T07:00:00.000Z')
    expect(nextPeriodicRun({ frequency: 'daily', time: '19:00' }, from)?.toISOString()).toBe('2026-12-21T14:00:00.000Z')
    expect(nextPeriodicRun({ frequency: 'weekly', time: '19:00', days: [5] }, from)?.toISOString()).toBe('2026-12-25T14:00:00.000Z') // Friday
    expect(nextPeriodicRun({ frequency: 'daily', time: '12:00', end: '2026-12-21T00:00:00Z' }, from)).toBeNull()
  })
})

describe('content helpers', () => {
  it('renders merge tags with fallbacks and reports empty variables', () => {
    expect(renderTemplate('Hi {{name|there}}, order {{order_number}}', { name: '', order_number: '#1001' })).toEqual({ text: 'Hi there, order #1001', missing: [] })
    expect(renderTemplate('Hi {{name}}', {}).missing).toEqual(['name'])
    expect(renderTemplate('Code {{discount_code}}', {}, ['discount_code']).text).toBe('Code {{discount_code}}') // send-time token kept
  })
  it('adds UTM tags automatically without overriding existing ones', () => {
    const u = addUtm('https://mendeez.com/products/x', { source: 'mendeez_engage', medium: '{{channel}}', campaign: '{{campaign_slug}}', shortener_domain: '' }, { channel: 'sms', campaignName: 'Winter Kurta Sale!' })
    expect(u).toContain('utm_source=mendeez_engage')
    expect(u).toContain('utm_medium=sms')
    expect(u).toContain('utm_campaign=winter-kurta-sale')
    expect(addUtm('https://x.com/?utm_source=keep', { source: 'a', medium: 'b', campaign: 'c', shortener_domain: '' }, { channel: 'email' })).toContain('utm_source=keep')
  })
  it('detects STOP / START keywords', () => {
    expect(parseOptKeyword(' STOP ')).toBe('stop')
    expect(parseOptKeyword('Unsubscribe.')).toBe('stop')
    expect(parseOptKeyword('start')).toBe('start')
    expect(parseOptKeyword('please stop calling me about my order')).toBeNull()
  })
  it('warns when a WhatsApp template is likely to be rejected', () => {
    const w = checkWhatsAppTemplate({ name: 'Bad Name', category: 'utility', body: '{{1}} flash SALE 50% off {{2}}', examples: [] })
    const msgs = w.map((x) => x.message).join(' | ')
    expect(msgs).toMatch(/lowercase/)
    expect(msgs).toMatch(/first or last/)
    expect(msgs).toMatch(/example value/)
    expect(msgs).toMatch(/Promotional wording/)
    expect(checkWhatsAppTemplate({ name: 'order_update', category: 'utility', body: 'Hi {{1}}, your order {{2}} has shipped with our courier today.', examples: ['Ali', '#1001'] }).filter((x) => x.severity === 'error')).toEqual([])
  })
})

describe('recommendations (buyer prediction)', () => {
  const sig = (over: Partial<CustomerSignals> = {}): CustomerSignals => ({ boughtCategories: {}, boughtCollections: {}, viewedCategories: {}, cartCategories: {}, boughtProductIds: [], avgOrderItemPrice: 0, saleShare: 0, similarLift: 0, ...over })
  const kurta: ProductInfo = { id: 'p1', category: 'Kurta', collections: ['winter'], price: 5000, salePrice: 4000, inStock: true }
  it('scores people who bought / viewed / carted the category higher', () => {
    const cold = scoreBuyer(sig(), kurta)
    const warm = scoreBuyer(sig({ boughtCategories: { Kurta: 3 }, viewedCategories: { Kurta: 4 }, cartCategories: { Kurta: 1 }, avgOrderItemPrice: 4500 }), kurta)
    expect(warm).toBeGreaterThan(cold)
    expect(warm).toBeLessThanOrEqual(1)
  })
  it('price range and sale affinity matter', () => {
    const base = sig({ boughtCategories: { Kurta: 2 } })
    expect(scoreBuyer({ ...base, avgOrderItemPrice: 4500 }, kurta)).toBeGreaterThan(scoreBuyer({ ...base, avgOrderItemPrice: 50000 }, kurta))
    expect(scoreBuyer({ ...base, saleShare: 1 }, kurta)).toBeGreaterThan(scoreBuyer({ ...base, saleShare: 0 }, kurta))
  })
  it('never recommends out-of-stock products and discounts products already owned', () => {
    expect(scoreBuyer(sig({ boughtCategories: { Kurta: 5 } }), { ...kurta, inStock: false })).toBe(0)
    const s = sig({ boughtCategories: { Kurta: 5 } })
    expect(scoreBuyer({ ...s, boughtProductIds: ['p1'] }, kurta)).toBeLessThan(scoreBuyer(s, kurta))
  })
  it('suggests matching products that go with what was bought (in stock, not owned)', () => {
    const pairs = [{ productId: 'shirt', withProductId: 'trouser', orders: 30, lift: 3 }, { productId: 'shirt', withProductId: 'kurta', orders: 10, lift: 2 }, { productId: 'shirt', withProductId: 'old', orders: 50, lift: 9 }, { productId: 'other', withProductId: 'x', orders: 99, lift: 9 }]
    const r = matchingProducts(['shirt'], pairs, new Set(['trouser', 'kurta']))
    expect(r.map((x) => x.productId)).toEqual(['trouser', 'kurta'])
    expect(matchingProducts(['shirt', 'trouser'], pairs, new Set(['trouser', 'kurta'])).map((x) => x.productId)).toEqual(['kurta'])
  })
})

describe('CSV upload parsing', () => {
  const mapping = { Name: 'name', Mobile: 'phone', Mail: 'email', Size: 'custom.shirt_size' } as const
  it('maps columns, normalises phones and creates custom fields', () => {
    const { ok, errors } = parseRows([{ Name: 'Ali', Mobile: '0300 1234567', Mail: 'ALI@x.com', Size: 'L' }], mapping)
    expect(errors).toEqual([])
    expect(ok[0]!.profile).toMatchObject({ name: 'Ali', phone: '+923001234567', email: 'ali@x.com', custom: { shirt_size: 'L' } })
  })
  it('reports invalid phone numbers and rows with no identifier, with line numbers', () => {
    const { ok, errors } = parseRows([{ Name: 'A', Mobile: '123', Mail: '' }, { Name: 'B', Mobile: '', Mail: '' }, { Name: 'C', Mobile: '0301 5555555', Mail: '' }], mapping)
    expect(ok).toHaveLength(1)
    expect(errors.map((e) => e.line)).toEqual([2, 3])
    expect(errors[0]!.error).toMatch(/invalid phone/)
    expect(errorRowsCsv(errors)).toContain('"line","error","Name","Mobile","Mail"')
  })
  it('finds duplicates inside the file', () => {
    const rows = parseRows([{ Mobile: '0300 1234567' }, { Mobile: '+92 300 1234567' }, { Mail: 'a@b.com' }], mapping).ok
    const { unique, duplicates } = findDuplicates(rows)
    expect(unique).toHaveLength(2)
    expect(duplicates).toHaveLength(1)
  })
})
