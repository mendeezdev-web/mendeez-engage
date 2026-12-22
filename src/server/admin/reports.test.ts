import { describe, expect, it } from 'vitest'
import { MemoryDb } from '../testing/memdb'
import {
  addDays, analyseEvents, assistantSuggestions, buildChecklist, channelReport, channelSetup, computeFunnel, dashboard, dayKeys, deriveSuggestions, eventCatalogue,
  funnelBuckets, funnelQuery, homeSummary, karachiDay, karachiStart, mergeCatalogue, mergeUpcoming, propertyBreakdown, readBounded, resolveRange, rollupMessaging,
  upcomingOccasions, type EventRow, type FunnelEvent,
} from './reports'

// 2026-12-23 10:00 in Karachi
const NOW = new Date('2026-12-23T05:00:00Z')

describe('dates (Asia/Karachi)', () => {
  it('uses Karachi calendar days, not UTC days', () => {
    expect(karachiDay('2026-12-22T19:30:00Z')).toBe('2026-12-23') // 00:30 in Karachi
    expect(karachiDay('2026-12-22T18:59:00Z')).toBe('2026-12-22')
    expect(karachiStart('2026-12-23')).toBe('2026-12-22T19:00:00.000Z')
  })
  it('defaults to the last 30 days ending today', () => {
    const r = resolveRange({}, NOW)
    expect(r).toMatchObject({ from: '2026-11-24', to: '2026-12-23', days: 30, tz: 'Asia/Karachi' })
    expect(r.fromIso).toBe('2026-11-23T19:00:00.000Z')
    expect(r.toIso).toBe('2026-12-23T19:00:00.000Z')
  })
  it('supports endAgo, explicit from/to, swapped dates and the 366-day cap', () => {
    expect(resolveRange({ days: 7, endAgo: 7 }, NOW)).toMatchObject({ from: '2026-12-10', to: '2026-12-16', days: 7 })
    expect(resolveRange({ from: '2026-12-01', to: '2026-12-03' }, NOW).days).toBe(3)
    expect(resolveRange({ from: '2026-12-03', to: '2026-12-01' }, NOW)).toMatchObject({ from: '2026-12-01', to: '2026-12-03' })
    expect(resolveRange({ from: '2020-01-01', to: '2026-12-01' }, NOW).days).toBe(366)
  })
  it('lists every day of a range', () => {
    expect(dayKeys('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'])
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
  })
})

describe('rollupMessaging', () => {
  const days = ['2026-12-22', '2026-12-23']
  const msg = (o: Partial<Parameters<typeof rollupMessaging>[0][number]>) => ({ channel: 'whatsapp' as const, campaign_id: 'c1', journey_id: null, sent_at: '2026-12-23T05:00:00Z', delivered_at: null, read_at: null, clicked_at: null, replied_at: null, ...o })

  it('counts delivered including read, and groups by channel, day and campaign', () => {
    const r = rollupMessaging(
      [
        msg({ delivered_at: '2026-12-23T05:01:00Z' }),
        msg({ read_at: '2026-12-23T05:02:00Z', clicked_at: '2026-12-23T05:03:00Z', replied_at: '2026-12-23T05:04:00Z' }), // read without delivered_at still counts as delivered
        msg({ channel: 'sms', campaign_id: 'c2', sent_at: '2026-12-22T05:00:00Z' }),
        msg({ sent_at: null }), // never sent: ignored
      ],
      [{ channel: 'sms', campaign_id: 'c2', journey_id: null, failed_at: '2026-12-22T06:00:00Z' }],
      [{ channel: 'whatsapp', campaign_id: 'c1', journey_id: null, revenue: '2500.50', touch_at: '2026-12-23T06:00:00Z' }],
      days,
    )
    const wa = r.channels.find((c) => c.channel === 'whatsapp')!
    expect(wa).toMatchObject({ sent: 2, delivered: 2, read: 1, clicked: 1, replied: 1, failed: 0, conversions: 1, revenue: 2500.5 })
    expect(r.channels.find((c) => c.channel === 'sms')).toMatchObject({ sent: 1, failed: 1 })
    expect(r.daily[0].sms).toMatchObject({ sent: 1, failed: 1 })
    expect(r.daily[1].whatsapp.sent).toBe(2)
    expect(r.campaigns[0]).toMatchObject({ id: 'c1', revenue: 2500.5 }) // ranked by revenue
    expect(r.campaigns.map((c) => c.id)).toEqual(['c1', 'c2'])
  })

  it('is all zeros for no data, with every channel and day present', () => {
    const r = rollupMessaging([], [], [], days)
    expect(r.channels).toHaveLength(5)
    expect(r.daily).toHaveLength(2)
    expect(r.channels.every((c) => c.sent === 0 && c.revenue === 0)).toBe(true)
  })

  it('ignores attributions without a channel and days outside the range', () => {
    const r = rollupMessaging([msg({ sent_at: '2026-12-01T05:00:00Z' })], [], [{ channel: null, campaign_id: null, journey_id: null, revenue: 10, touch_at: '2026-12-23T05:00:00Z' }], days)
    expect(r.channels.find((c) => c.channel === 'whatsapp')!.sent).toBe(1) // in the totals
    expect(r.daily.every((d) => d.whatsapp.sent === 0)).toBe(true) // but no daily bucket
    expect(r.channels.every((c) => c.revenue === 0)).toBe(true)
  })
})

describe('events analysis', () => {
  const range = resolveRange({ days: 3 }, NOW) // 21, 22, 23 Dec
  const row = (at: string, who: string | null, properties: Record<string, unknown> = {}, anon: string | null = null): EventRow => ({ occurred_at: at, customer_id: who, anonymous_id: anon, properties })

  it('builds the daily series, unique users, previous period and breakdown', () => {
    const rows = [
      row('2026-12-18T10:00:00Z', 'a'), // previous period
      row('2026-12-19T10:00:00Z', 'a'),
      row('2026-12-21T10:00:00Z', 'a', { city: 'Lahore' }),
      row('2026-12-21T11:00:00Z', 'a', { city: 'Lahore' }),
      row('2026-12-22T10:00:00Z', 'b', { city: 'Karachi' }),
      row('2026-12-22T10:30:00Z', null, { city: 'Lahore' }, 'anon-1'),
    ]
    const r = analyseEvents(rows, range, { breakdownKey: 'city' })
    expect(r.series.map((s) => [s.day, s.total, s.unique])).toEqual([['2026-12-21', 2, 1], ['2026-12-22', 2, 2], ['2026-12-23', 0, 0]])
    expect(r.total).toBe(4)
    expect(r.unique).toBe(3)
    expect(r.previous).toEqual({ total: 2, unique: 1 })
    expect(r.breakdown).toEqual([{ value: 'Lahore', count: 3, share: 75 }, { value: 'Karachi', count: 1, share: 25 }])
  })

  it('restricts to segment members', () => {
    const rows = [row('2026-12-21T10:00:00Z', 'a'), row('2026-12-21T10:00:00Z', 'b'), row('2026-12-21T10:00:00Z', null, {}, 'anon')]
    expect(analyseEvents(rows, range, { members: new Set(['b']) }).total).toBe(1)
  })

  it('counts property values and skips objects and blanks', () => {
    expect(propertyBreakdown([{ properties: { x: 1 } }, { properties: { x: 1 } }, { properties: { x: '' } }, { properties: { x: { a: 1 } } }, { properties: null }], 'x')).toEqual([{ value: '1', count: 2, share: 100 }])
  })
})

describe('computeFunnel', () => {
  const e = (name: string, who: string, at: string): FunnelEvent => ({ name, customer_id: who, occurred_at: at })
  const from = Date.parse('2026-12-01T00:00:00Z')
  const to = Date.parse('2027-01-01T00:00:00Z')
  const steps = ['Product Viewed', 'Added to Cart', 'Complete Order']

  it('counts customers who did each step in order within the window', () => {
    const events = [
      e('Product Viewed', 'a', '2026-12-10T10:00:00Z'), e('Added to Cart', 'a', '2026-12-10T10:10:00Z'), e('Complete Order', 'a', '2026-12-10T11:10:00Z'),
      e('Product Viewed', 'b', '2026-12-10T10:00:00Z'), e('Added to Cart', 'b', '2026-12-10T10:30:00Z'),
      e('Product Viewed', 'c', '2026-12-10T10:00:00Z'),
      e('Added to Cart', 'd', '2026-12-10T10:00:00Z'), // never did step 1
      e('Complete Order', 'e', '2026-12-09T10:00:00Z'), e('Product Viewed', 'e', '2026-12-10T10:00:00Z'), // wrong order
      e('Product Viewed', 'f', '2026-12-10T10:00:00Z'), e('Added to Cart', 'f', '2026-12-30T10:00:00Z'), // outside the 7 day window
    ]
    const f = computeFunnel(events, steps, from, to, 7)
    expect(f.map((s) => s.count)).toEqual([5, 2, 1])
    expect(f[1]).toMatchObject({ dropped: 3, pctOfFirst: 40, pctOfPrev: 40, medianMins: 20 })
    expect(f[2]).toMatchObject({ pctOfPrev: 50, dropPct: 50, medianMins: 60 })
    expect(f[0].pctOfPrev).toBe(100)
  })

  it('needs a different event row for each step and respects the start range and segment', () => {
    const events = [e('Product Viewed', 'a', '2026-12-10T10:00:00Z'), e('Product Viewed', 'b', '2025-01-01T10:00:00Z')]
    expect(computeFunnel(events, ['Product Viewed', 'Product Viewed'], from, to, 7).map((s) => s.count)).toEqual([1, 0])
    expect(computeFunnel(events, steps, from, to, 7, new Set(['zzz'])).map((s) => s.count)).toEqual([0, 0, 0])
  })

  it('has no NaN when nobody entered', () => {
    const f = computeFunnel([], steps, from, to, 7)
    expect(f.every((s) => Number.isFinite(s.pctOfFirst) && Number.isFinite(s.dropPct) && s.count === 0)).toBe(true)
  })

  it('buckets the range by day (up to 14 days) or week', () => {
    expect(funnelBuckets(resolveRange({ days: 3 }, NOW)).map((b) => b.label)).toEqual(['2026-12-21', '2026-12-22', '2026-12-23'])
    const weeks = funnelBuckets(resolveRange({ days: 30 }, NOW))
    expect(weeks).toHaveLength(5)
    expect(weeks[4]).toMatchObject({ from: '2026-12-22', to: '2026-12-23' })
  })

  it('parses steps from the query string', () => {
    expect(funnelQuery.parse({ steps: 'Product Viewed|Added to Cart' }).steps).toEqual(['Product Viewed', 'Added to Cart'])
    expect(funnelQuery.safeParse({ steps: 'only one' }).success).toBe(false)
    expect(funnelQuery.safeParse({ steps: 'a|b', windowDays: 500 }).success).toBe(false)
  })
})

describe('event catalogue', () => {
  it('merges definitions with 30 day counts and keeps events that have no definition', () => {
    const c = mergeCatalogue(
      [{ name: 'Page Viewed', properties: ['url'], source: 'tracking_script', builtin: true }, { name: 'Signed Up', properties: [], source: 'shopify', builtin: true }],
      [{ name: 'Page Viewed', count_30d: '12', customers: 3, last_at: '2026-12-22T00:00:00Z' }, { name: 'Custom Thing', count_30d: 5, customers: 1, last_at: null }],
    )
    expect(c.map((x) => [x.name, x.count30d, x.sourceLabel])).toEqual([['Page Viewed', 12, 'Website'], ['Custom Thing', 5, 'Other'], ['Signed Up', 0, 'Shopify']])
  })

  it('reads from the database', async () => {
    const db = new MemoryDb()
    db.tables.set('event_definitions', [{ name: 'Page Viewed', properties: [], source: 'tracking_script', builtin: true }])
    db.tables.set('v_event_counts_30d', [{ name: 'Page Viewed', count_30d: 7, customers: 2, last_at: '2026-12-22T00:00:00Z' }])
    const r = await eventCatalogue(db)
    expect(r.totals).toMatchObject({ eventTypes: 1, events30d: 7, lastEventAt: '2026-12-22T00:00:00Z', mostFrequent: { name: 'Page Viewed', count30d: 7 } })
    expect((await eventCatalogue(new MemoryDb())).totals).toMatchObject({ eventTypes: 0, events30d: 0, mostFrequent: null, lastEventAt: null })
  })
})

describe('home', () => {
  it('reports channels as booleans from env presence only', () => {
    const s = channelSetup({ WA_PHONE_NUMBER_ID: '1', WA_ACCESS_TOKEN: 'secret', SMS_API_URL: 'u', SMS_API_KEY: '  ', RESEND_API_KEY: 'k', EMAIL_FROM_DOMAIN: 'mail.example.com', FCM_PROJECT_ID: 'p' })
    expect(s).toEqual({ whatsapp: true, sms: false, email: true, push: false, shopify: false })
    expect(JSON.stringify(s)).not.toContain('secret')
  })

  it('derives the setup checklist from real state', () => {
    const items = buildChecklist({ supabase: true, channels: channelSetup({}), customers: 0, campaigns: 2, events: 0 })
    expect(Object.fromEntries(items.map((i) => [i.id, i.done]))).toEqual({ supabase: true, channels: false, shopify: false, customers: false, events: false, campaign: true })
  })

  it('merges scheduled campaigns and journeys, soonest first', () => {
    const u = mergeUpcoming(
      [{ id: 'c1', name: 'Eid', channel: 'sms', type: 'one_time', status: 'scheduled', send_at: '2026-12-25T10:00:00Z', next_run_at: null }, { id: 'c2', name: 'Weekly', channel: 'email', type: 'periodic', status: 'active', send_at: null, next_run_at: '2026-12-24T10:00:00Z' }],
      [{ id: 'j1', name: 'Win-back', type: 'periodic', next_run_at: '2026-12-23T12:00:00Z' }, { id: 'j2', name: 'No run', type: 'event', next_run_at: null }],
    )
    expect(u.map((x) => `${x.kind}:${x.id}`)).toEqual(['journey:j1', 'campaign:c2', 'campaign:c1'])
  })

  it('rolls recurring occasions forward and drops past one-offs', () => {
    const o = upcomingOccasions([
      { id: '1', name: '11.11', date: '2026-11-11', recurring: true, builtin: true },
      { id: '2', name: 'Old one-off', date: '2026-01-01', recurring: false, builtin: false },
      { id: '3', name: 'Quaid', date: '2026-12-25', recurring: true, builtin: true },
    ], '2026-12-23')
    expect(o.map((x) => [x.name, x.date])).toEqual([['Quaid', '2026-12-25'], ['11.11', '2027-11-11']])
  })

  it('summarises an empty database honestly', async () => {
    const db = new MemoryDb()
    const s = await homeSummary(db, {}, NOW)
    expect(s.sentToday.total).toBe(0)
    expect(s.upcoming).toEqual([])
    expect(s.audience.customers).toBe(0)
    expect(s.setup.items.find((i) => i.id === 'customers')!.done).toBe(false)
  })

  it("counts today's sends by Karachi day and reads upcoming work from the database", async () => {
    const db = new MemoryDb()
    db.tables.set('messages', [
      { channel: 'sms', sent_at: '2026-12-23T01:00:00Z', is_test: false },
      { channel: 'sms', sent_at: '2026-12-23T02:00:00Z', is_test: false },
      { channel: 'email', sent_at: '2026-12-23T02:00:00Z', is_test: true }, // test send: excluded
    ])
    db.tables.set('campaigns', [{ id: 'c1', name: 'Eid', channel: 'sms', type: 'one_time', status: 'scheduled', send_at: '2026-12-25T10:00:00Z', next_run_at: '2026-12-25T10:00:00Z' }])
    db.tables.set('customers', [{ id: 'x', merged_into: null, deleted_at: null }])
    const s = await homeSummary(db, { WA_PHONE_NUMBER_ID: '1', WA_ACCESS_TOKEN: 't' }, NOW)
    expect(s.sentToday).toMatchObject({ total: 2, byChannel: { sms: 2, email: 0 } })
    expect(s.upcoming.map((u) => u.id)).toEqual(['c1'])
    expect(s.setup.items.find((i) => i.id === 'customers')!.done).toBe(true)
    expect(s.setup.items.find((i) => i.id === 'channels')!.done).toBe(true)
  })
})

describe('suggestions come only from data', () => {
  const base = { customers: 100, campaigns: 3, drafts: 0, channelsConfigured: true, lapsed: 0, atRisk: 0, optedInWhatsapp: 0, failed7d: 0, sent7d: 0, scheduledNext24h: 0 }
  it('suggests nothing when there is nothing to say', () => expect(deriveSuggestions(base)).toEqual([]))
  it('walks a new workspace through setup', () => {
    expect(deriveSuggestions({ ...base, customers: 0, campaigns: 0, channelsConfigured: false }).map((s) => s.id)).toEqual(['import', 'channel'])
    expect(deriveSuggestions({ ...base, campaigns: 0 }).map((s) => s.id)).toEqual(['first-campaign'])
  })
  it('reports counts, drafts and failures', () => {
    const s = deriveSuggestions({ ...base, lapsed: 40, atRisk: 12, drafts: 2, scheduledNext24h: 1, failed7d: 30, sent7d: 70 })
    expect(s.map((x) => x.id)).toEqual(['lapsed', 'at-risk', 'drafts', 'scheduled', 'failures'])
    expect(s[0].title).toContain('40')
    expect(s[4].detail).toContain('30%')
  })
  it('ignores a failure rate that is small or based on few messages', () => {
    expect(deriveSuggestions({ ...base, failed7d: 1, sent7d: 100 })).toEqual([])
    expect(deriveSuggestions({ ...base, failed7d: 5, sent7d: 5 })).toEqual([])
  })
  it('reads the facts from the database', async () => {
    const r = await assistantSuggestions(new MemoryDb(), {}, NOW)
    expect(r.suggestions.map((s) => s.id)).toEqual(['import', 'channel'])
    expect(r.source).toMatch(/No AI model/)
  })
})

describe('reports over the database', () => {
  it('returns zeroed, complete series for empty tables', async () => {
    const db = new MemoryDb()
    const range = resolveRange({ days: 7 }, NOW)
    const d = await dashboard(db, range)
    expect(d.series).toHaveLength(7)
    expect(d.totals).toMatchObject({ revenue: 0, conversions: 0, platformSharePct: null })
    expect(d.audience.lifecycle.map((l) => l.key)).toEqual(['new', 'active', 'at-risk', 'lapsed'])
    expect(d.topCampaigns).toEqual([])
    const c = await channelReport(db, range)
    expect(c.channels).toHaveLength(5)
    expect(c.campaigns).toEqual([])
  })

  it('joins campaign names and reads the dashboard views', async () => {
    const db = new MemoryDb()
    db.tables.set('messages', [{ channel: 'whatsapp', campaign_id: 'c1', journey_id: null, sent_at: '2026-12-22T05:00:00Z', delivered_at: '2026-12-22T05:01:00Z', read_at: null, clicked_at: null, replied_at: null, is_test: false }])
    db.tables.set('campaigns', [{ id: 'c1', name: 'Winter sale', channel: 'whatsapp', status: 'completed' }])
    db.tables.set('v_dashboard_daily', [{ day: '2026-12-22', online_revenue: 1000, online_orders: 2, platform_revenue: 250, platform_conversions: 1, messages_sent: 1, platform_share_pct: 25 }])
    const range = resolveRange({ days: 7 }, NOW)
    const c = await channelReport(db, range)
    expect(c.campaigns[0]).toMatchObject({ id: 'c1', name: 'Winter sale', status: 'completed', sent: 1, delivered: 1 })
    const d = await dashboard(db, range)
    expect(d.totals).toMatchObject({ revenue: 250, conversions: 1, messagesSent: 1, onlineRevenue: 1000, platformSharePct: 25 })
    expect(d.topCampaigns[0].name).toBe('Winter sale')
  })

  it('flags truncation when the row cap is hit', async () => {
    const db = new MemoryDb()
    db.tables.set('t', Array.from({ length: 2500 }, (_, i) => ({ id: i })))
    const small = await readBounded(db, 't', { order: ['id', 'asc'] }, 2000)
    expect(small.truncated).toBe(true)
    expect(small.rows).toHaveLength(2000)
    const all = await readBounded(db, 't', { order: ['id', 'asc'] }, 10_000)
    expect(all.truncated).toBe(false)
    expect(all.rows).toHaveLength(2500)
  })
})
