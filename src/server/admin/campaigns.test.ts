import { describe, expect, it } from 'vitest'
import { MemoryDb } from '../testing/memdb'
import {
  audienceFor, buildDaily, buildVersions, firstPeriodicRun, planSchedule, releaseProblems, releaseStatus, resumeStatus, ruleChips, saveBodySchema, toStats, wallClock, zonedToUtc,
  type Draft, type TemplateInfo,
} from './campaigns'
import {
  CampaignError, approveCampaign, createCampaign, deleteCampaign, duplicateCampaign, getCampaign, listCampaigns, pauseCampaign, publishCampaign, rejectCampaign, resumeCampaign, updateCampaign, type Actor,
} from './campaigns-store'

const SEG = '11111111-1111-4111-8111-111111111111'
const TPL = '22222222-2222-4222-8222-222222222222'
const WA = '33333333-3333-4333-8333-333333333333'
const future = '2099-01-15'

const draft = (over: Partial<Draft> = {}, schedule: Record<string, unknown> = {}, content: Record<string, unknown> = {}): Draft => saveBodySchema.parse({
  draft: {
    name: 'Winter sale', channel: 'sms', type: 'one-time', segment: { segmentId: SEG, smartSend: true },
    goals: { goals: [{ event: 'Complete Order', props: [{ name: 'total', op: 'is greater than', value: '5000' }], revenueField: 'total' }], viewDays: 1, clickDays: 7 },
    content: { sms: { text: 'Hi {{name}} order {{order_no}}', optOut: true }, ...content },
    schedule: { date: future, time: '18:55', timeZone: 'Asia/Karachi', frequencyCap: true, dnd: true, throttle: false, ...schedule }, ...over,
  },
}).draft

describe('time zones', () => {
  it('converts wall-clock time to UTC and back', () => {
    expect(zonedToUtc('2026-12-22', '18:55', 'Asia/Karachi').toISOString()).toBe('2026-12-22T13:55:00.000Z')
    expect(zonedToUtc('2026-12-22', '09:00', 'Europe/London').toISOString()).toBe('2026-12-22T09:00:00.000Z')
    expect(zonedToUtc('2026-07-01', '09:00', 'Europe/London').toISOString()).toBe('2026-07-01T08:00:00.000Z') // summer time
    expect(wallClock(new Date('2026-12-22T13:55:00Z'), 'Asia/Karachi')).toEqual({ date: '2026-12-22', time: '18:55', weekday: 2 })
  })
  it('falls back to Pakistan time for an unknown zone', () => {
    expect(zonedToUtc('2026-12-22', '18:55', 'Nope/Zone').toISOString()).toBe('2026-12-22T13:55:00.000Z')
  })
})

describe('planSchedule', () => {
  it('writes the one-time shape the scheduler reads (type, send_at, schedule flags)', () => {
    const p = planSchedule(draft())
    expect(p.type).toBe('one_time')
    expect(p.sendAt).toBe('2099-01-15T13:55:00.000Z')
    expect(p.schedule).toMatchObject({ send_at: p.sendAt, timezone: 'Asia/Karachi', frequency_cap: true, dnd: true })
    expect(p.schedule).not.toHaveProperty('throttle_per_hour')
    expect(p.label).toBe('15-Jan-2099, 6:55 PM')
  })
  it('adds throttle_per_hour only when throttling is on', () => {
    expect(planSchedule(draft({}, { throttle: true, throttlePerHour: 2500 })).schedule).toMatchObject({ throttle_per_hour: 2500 })
  })
  it('periodic: engine time/days are Pakistan wall clock, converted from the chosen zone', () => {
    const p = planSchedule(draft({ type: 'periodic' }, { repeat: 'weekly', weekday: 'Friday', time: '19:00', startDate: '2099-01-02', timeZone: 'Asia/Karachi' }))
    expect(p.type).toBe('periodic')
    expect(p.schedule.periodic).toMatchObject({ frequency: 'weekly', time: '19:00', days: [5] })
    expect(p.label).toBe('Every Friday 7:00 PM')
    // 01:00 in Dubai (UTC+4) on a Friday = 02:00 PKT the same day; 00:30 Karachi-side shift -> previous day check
    const d = planSchedule(draft({ type: 'periodic' }, { repeat: 'weekly', weekday: 'Monday', time: '00:30', startDate: '2099-01-05', timeZone: 'Asia/Dubai' }))
    expect(d.schedule.periodic).toMatchObject({ time: '01:30', days: [1] })
    const e = planSchedule(draft({ type: 'periodic' }, { repeat: 'weekly', weekday: 'Monday', time: '23:30', startDate: '2099-01-05', timeZone: 'Europe/London' }))
    expect(e.schedule.periodic).toMatchObject({ time: '04:30', days: [2] }) // next day in Pakistan
    const c = planSchedule(draft({ type: 'periodic' }, { repeat: 'custom', customEveryDays: 3, time: '10:00', startDate: '2099-01-05' }))
    expect(c.schedule.periodic).toMatchObject({ frequency: 'custom', every_hours: 72 })
  })
  it('event: trigger_event carries the event and the stage filter', () => {
    const p = planSchedule(draft({ type: 'event' }, { triggerEvent: 'Order Stage Changed', triggerStage: 'Shipped', delayMinutes: 5 }))
    expect(p.type).toBe('event')
    expect(p.sendAt).toBeNull()
    expect(p.triggerEvent).toEqual({ event: 'Order Stage Changed', where: { stage: 'Shipped' }, delay_minutes: 5 })
    expect(planSchedule(draft({ type: 'event', channel: 'popup' }, { triggerEvent: 'Signed Up' })).triggerEvent).toBeNull()
  })
})

describe('firstPeriodicRun', () => {
  const now = new Date('2099-01-01T00:00:00Z')
  it('starts on the start day, not a period later', () => {
    const p = planSchedule(draft({ type: 'periodic' }, { repeat: 'daily', time: '09:00', startDate: '2099-01-10' })).schedule.periodic as never
    expect(firstPeriodicRun(p, now)?.toISOString()).toBe('2099-01-10T04:00:00.000Z')
    const c = planSchedule(draft({ type: 'periodic' }, { repeat: 'custom', customEveryDays: 3, time: '09:00', startDate: '2099-01-10' })).schedule.periodic as never
    expect(firstPeriodicRun(c, now)?.toISOString()).toBe('2099-01-10T04:00:00.000Z')
  })
  it('weekly lands on the chosen weekday at or after the start', () => {
    const p = planSchedule(draft({ type: 'periodic' }, { repeat: 'weekly', weekday: 'Friday', time: '19:00', startDate: '2099-01-05' })).schedule.periodic as never
    const t = firstPeriodicRun(p, now)!
    expect(wallClock(t, 'Asia/Karachi')).toMatchObject({ weekday: 5, time: '19:00' })
    expect(t.getTime()).toBeGreaterThanOrEqual(Date.parse('2099-01-05T00:00:00Z'))
  })
  it('is null when the end date has passed', () => {
    const p = planSchedule(draft({ type: 'periodic' }, { repeat: 'daily', time: '09:00', startDate: '2099-01-10', endDate: '2099-01-10' })).schedule.periodic as never
    expect(firstPeriodicRun({ ...(p as object), end: '2098-12-01T00:00:00Z' } as never, now)).toBeNull()
  })
})

describe('buildVersions', () => {
  const tpls = new Map<string, TemplateInfo>([[TPL, { id: TPL, channel: 'email', html: '<p>hi</p>', wa_status: null }], [WA, { id: WA, channel: 'whatsapp', html: null, wa_status: 'approved' }]])
  it('sms: body with the engine merge-tag name', () => {
    const [v] = buildVersions(draft(), tpls)
    expect(v).toMatchObject({ label: 'A', weight: 100, template_id: null })
    expect(v!.content.body).toBe('Hi {{name}} order {{order_number}}')
  })
  it('email: template + subject; unknown template ids are dropped', () => {
    const d = draft({ channel: 'email' }, {}, { templateId: TPL, email: { fromName: 'Mendeez', fromLocal: 'hello', subject: 'Sale', preheader: 'Now' } })
    expect(buildVersions(d, tpls)[0]).toMatchObject({ template_id: TPL, content: { subject: 'Sale', preheader: 'Now', fromLocal: 'hello' } })
    expect(buildVersions(d, new Map())[0]!.template_id).toBeNull()
  })
  it('whatsapp uses the template picked in the whatsapp section', () => {
    expect(buildVersions(draft({ channel: 'whatsapp' }, {}, { whatsapp: { templateId: WA } }), tpls)[0]!.template_id).toBe(WA)
  })
  it('push: seconds ttl and only valid image urls', () => {
    const [v] = buildVersions(draft({ channel: 'push' }, {}, { push: { title: 'T', message: 'M', link: 'https://mendeez.com/x', image: 'not a url', expiryHours: 2, actions: [{ label: 'Shop', url: 'https://mendeez.com' }] } }), tpls)
    expect(v!.content).toMatchObject({ title: 'T', ttlSeconds: 7200, actions: [{ title: 'Shop', link: 'https://mendeez.com' }] })
    expect(v!.content).not.toHaveProperty('image')
  })
  it('popup maps the wizard settings to what the tracking script reads', () => {
    const d = draft({ channel: 'popup', type: 'event' }, {}, { templateId: TPL, popup: { popupName: 'Welcome', format: 'Slide-in', trigger: 'scroll', triggerValue: 60, pages: 'Specific URLs', pageUrls: 'https://mendeez.com/collections/winter', visitors: { newOrReturning: 'New visitors', device: 'Mobile' }, frequency: 'Every X days', frequencyDays: 3, stopAfterCloses: 2 } })
    expect(buildVersions(d, tpls)[0]!.content).toMatchObject({
      format: 'slide', html: '<p>hi</p>', triggers: { on: 'scroll', percent: 60 }, pages: ['/collections/winter'], visitors: { type: 'new', device: 'mobile' },
      frequency: { mode: 'every_days', days: 3 }, max_closes: 2,
    })
  })
  it('A/B creates 2-4 versions, each with its own opening line', () => {
    const d = draft({}, { abEnabled: true, abVersions: 3, abVariants: ['Flash sale', 'Big sale', 'Last chance'] })
    const v = buildVersions(d, tpls)
    expect(v.map((x) => x.label)).toEqual(['A', 'B', 'C'])
    expect(v.map((x) => x.weight)).toEqual([33, 33, 33])
    expect(v[1]!.content.body).toMatch(/^Big sale Hi/)
    const e = buildVersions(draft({ channel: 'email' }, { abEnabled: true, abVersions: 2, abVariants: ['One', 'Two'] }, { templateId: TPL, email: { subject: 'Base' } }), tpls)
    expect(e.map((x) => x.content.subject)).toEqual(['One', 'Two'])
  })
})

describe('audience and release rules', () => {
  const seg = { id: SEG, size: 1000, reach: { email: 500, sms: 900, whatsapp: 800, push: 10 } }
  it('audience is the reach on the channel (pop-ups: segment size)', () => {
    expect(audienceFor(seg, 'sms')).toBe(900)
    expect(audienceFor(seg, 'popup')).toBe(1000)
    expect(audienceFor(null, 'sms')).toBe(0)
    expect(audienceFor({ id: 'x', size: 5, reach: {} }, 'email')).toBe(0)
  })
  it('executives always need approval; others only above the limit', () => {
    expect(releaseStatus({ canRelease: false, audience: 10, approvalLimit: 20000, alreadyApproved: false, type: 'one_time' })).toEqual({ status: 'pending_approval', needsApproval: true })
    expect(releaseStatus({ canRelease: true, audience: 10, approvalLimit: 20000, alreadyApproved: false, type: 'one_time' }).status).toBe('scheduled')
    expect(releaseStatus({ canRelease: true, audience: 10, approvalLimit: 20000, alreadyApproved: false, type: 'event' }).status).toBe('active')
    expect(releaseStatus({ canRelease: true, audience: 20001, approvalLimit: 20000, alreadyApproved: false, type: 'one_time' }).status).toBe('pending_approval')
    expect(releaseStatus({ canRelease: true, audience: 20001, approvalLimit: 20000, alreadyApproved: true, type: 'one_time' }).status).toBe('scheduled')
  })
  it('resume goes back to where the campaign belongs', () => {
    expect(resumeStatus({ type: 'event', last_run_at: null })).toBe('active')
    expect(resumeStatus({ type: 'one_time', last_run_at: null })).toBe('scheduled')
    expect(resumeStatus({ type: 'one_time', last_run_at: 'x' })).toBe('sending')
    expect(resumeStatus({ type: 'periodic', last_run_at: 'x' })).toBe('active')
  })
  it('lists everything that blocks a release', () => {
    const now = new Date('2099-01-01T00:00:00Z')
    const steps = ['segment', 'goals', 'content', 'schedule'].map((step) => ({ step, saved_at: 'x' }))
    const ok = { channel: 'sms' as const, type: 'one_time' as const, segment_id: SEG, send_at: '2099-02-01T00:00:00Z', schedule: {}, trigger_event: null }
    const v = [{ label: 'A', template_id: null, content: { body: 'Hi' } }]
    expect(releaseProblems(ok, v, steps, seg, new Map(), now)).toEqual([])
    expect(releaseProblems({ ...ok, send_at: '2098-01-01T00:00:00Z' }, v, steps, seg, new Map(), now).join()).toMatch(/past/)
    expect(releaseProblems(ok, [], steps.slice(0, 3), null, new Map(), now).length).toBeGreaterThanOrEqual(3)
    expect(releaseProblems(ok, v, steps, { ...seg, reach: { sms: 0 } }, new Map(), now).join()).toMatch(/no reachable/)
    const wa = { ...ok, channel: 'whatsapp' as const }
    const pending = new Map([[WA, { id: WA, channel: 'whatsapp', html: null, wa_status: 'pending' }]])
    expect(releaseProblems(wa, [{ label: 'A', template_id: WA, content: {} }], steps, seg, pending, now).join()).toMatch(/approved/)
    expect(releaseProblems({ ...ok, type: 'event' as const, channel: 'sms' as const }, v, steps, seg, new Map(), now).join()).toMatch(/event/)
  })
})

describe('report maths', () => {
  it('toStats gives zeros when there is no data', () => {
    expect(toStats(undefined)).toEqual({ sent: 0, delivered: 0, opened: 0, clicked: 0, replied: 0, failed: 0, optedOut: 0, notSent: 0, conversions: 0, revenue: 0, cost: 0 })
    expect(toStats({ sent: '12', revenue: '1500.50', clicked: null }).revenue).toBe(1500.5)
  })
  it('buildDaily groups by Pakistan day and counts delivered as delivered-or-read', () => {
    const d = buildDaily(
      [
        { sent_at: '2026-12-20T10:00:00Z', delivered_at: '2026-12-20T10:00:05Z', read_at: null, clicked_at: null },
        { sent_at: '2026-12-20T19:30:00Z', delivered_at: null, read_at: '2026-12-21T08:00:00Z', clicked_at: '2026-12-21T08:01:00Z' },
      ],
      [{ attributed_at: '2026-12-21T09:00:00Z', revenue: '2500' }],
    )
    expect(d.map((x) => x.date)).toEqual(['2026-12-20', '2026-12-21'])
    expect(d[1]).toMatchObject({ delivered: 1, opened: 1, clicked: 1, conversions: 1, revenue: 2500, ctr: 100, cvr: 100 })
    expect(buildDaily([], [])).toEqual([])
  })
})

describe('ruleChips', () => {
  it('flattens a rule tree', () => {
    const chips = ruleChips({ op: 'and', items: [{ kind: 'did_event', event: 'Complete Order' }, { op: 'or', items: [{ kind: 'not_event', event: 'Added to Cart' }, { kind: 'attribute', field: 'city', op: 'eq', value: 'Lahore' }] }] })
    expect(chips).toEqual(['Did Event: Complete Order', 'AND Did not do Event: Added to Cart', 'OR Have Attribute: city Lahore'])
    expect(ruleChips({ op: 'and', items: [] })).toEqual([])
    expect(ruleChips(null)).toEqual([])
  })
})

describe('request schema', () => {
  it('rejects an empty name, a bad channel and a missing type', () => {
    const base = { name: 'x', channel: 'sms', type: 'one-time', segment: {}, goals: {}, content: {}, schedule: {} }
    expect(saveBodySchema.safeParse({ draft: base }).success).toBe(true)
    expect(saveBodySchema.safeParse({ draft: { ...base, name: '  ' } }).success).toBe(false)
    expect(saveBodySchema.safeParse({ draft: { ...base, channel: 'fax' } }).success).toBe(false)
    expect(saveBodySchema.safeParse({ draft: { ...base, type: null } }).success).toBe(false)
  })
})

// ---------------------------------------------------------------- store flow on the in-memory database (no provider, no network)
describe('campaign lifecycle', () => {
  const admin: Actor = { id: null, email: 'admin@mendeez.com', canRelease: true }
  const exec: Actor = { id: null, email: 'exec@mendeez.com', canRelease: false }

  function setup(size = 900) {
    const db = new MemoryDb()
    db.tables.set('segments', [{ id: SEG, name: 'VIP', size: 1000, reach: { sms: size, email: size }, rules: { op: 'and', items: [] }, is_prebuilt: false, updated_at: 'x' }])
    db.tables.set('settings', [{ key: 'sending_rules', value: { approval_audience_threshold: 20000 } }])
    return db
  }
  const body = (d: Draft = draft(), saved = [true, true, true, true, false]) => saveBodySchema.parse({ draft: d, saved, step: 4 })

  it('creates a draft with steps, a version and a one-time schedule', async () => {
    const db = setup()
    const { id } = await createCampaign(db, admin, body())
    const row = db.rows('campaigns')[0]!
    expect(row).toMatchObject({ id, status: 'draft', type: 'one_time', channel: 'sms', segment_id: SEG, audience_size: 900, send_at: '2099-01-15T13:55:00.000Z' })
    expect(db.rows('campaign_steps')).toHaveLength(5)
    expect(db.rows('campaign_versions')).toHaveLength(1)
    const got = await getCampaign(db, id)
    expect(got.saved).toEqual([true, true, true, true, false])
    expect(got.draft).toMatchObject({ name: 'Winter sale', type: 'one-time', segment: { segmentId: SEG } })
    expect(got.editable).toBe(true)
  })

  it('rejects an unknown segment', async () => {
    const db = setup()
    await expect(createCampaign(db, admin, body(draft({ segment: { segmentId: '99999999-9999-4999-8999-999999999999', smartSend: true } })))).rejects.toMatchObject({ status: 422 })
    expect(db.rows('campaigns')).toHaveLength(0)
  })

  it('a manager publishes a small campaign straight to scheduled (what the cron job picks up)', async () => {
    const db = setup()
    const { id } = await createCampaign(db, admin, body())
    const r = await publishCampaign(db, admin, id)
    expect(r).toMatchObject({ status: 'scheduled', needsApproval: false, audience: 900 })
    expect(db.rows('campaigns')[0]).toMatchObject({ status: 'scheduled', type: 'one_time', send_at: '2099-01-15T13:55:00.000Z' })
    await expect(publishCampaign(db, admin, id)).rejects.toMatchObject({ status: 409 })
  })

  it('an executive publish waits for approval; a manager approves it', async () => {
    const db = setup()
    const { id } = await createCampaign(db, exec, body())
    expect((await publishCampaign(db, exec, id)).status).toBe('pending_approval')
    expect(db.rows('notifications')).toHaveLength(1)
    const r = await approveCampaign(db, admin, id)
    expect(r.status).toBe('scheduled')
    expect(db.rows('campaigns')[0]!.approval).toMatchObject({ approved_by_email: 'admin@mendeez.com' })
  })

  it('reject sends it back to draft with the reason; editing clears the approval state', async () => {
    const db = setup()
    const { id } = await createCampaign(db, exec, body())
    await publishCampaign(db, exec, id)
    await rejectCampaign(db, admin, id, 'Offer text needs review')
    const got = await getCampaign(db, id)
    expect(got.status).toBe('draft')
    expect(got.campaign.rejectionReason).toBe('Offer text needs review')
    await publishCampaign(db, admin, id)
    await updateCampaign(db, id, body(draft({ name: 'Renamed' })))
    expect(db.rows('campaigns')[0]).toMatchObject({ name: 'Renamed', status: 'draft', approval: {} })
  })

  it('large audiences need approval even from a manager', async () => {
    const db = setup(25_000)
    const { id } = await createCampaign(db, admin, body())
    expect((await publishCampaign(db, admin, id)).status).toBe('pending_approval')
  })

  it('refuses to publish an incomplete campaign and lists why', async () => {
    const db = setup()
    const { id } = await createCampaign(db, admin, body(draft(), [true, true, false, true, false]))
    const e = await publishCampaign(db, admin, id).catch((x) => x as CampaignError)
    expect(e).toBeInstanceOf(CampaignError)
    expect((e as CampaignError).problems?.join()).toMatch(/content step/)
    expect(db.rows('campaigns')[0]!.status).toBe('draft')
  })

  it('pause / resume / duplicate / delete', async () => {
    const db = setup()
    const { id } = await createCampaign(db, admin, body())
    await expect(pauseCampaign(db, id)).rejects.toMatchObject({ status: 409 }) // a draft cannot be paused
    await publishCampaign(db, admin, id)
    await pauseCampaign(db, id)
    expect(db.rows('campaigns')[0]!.status).toBe('paused')
    expect((await resumeCampaign(db, id)).status).toBe('scheduled')
    await expect(deleteCampaign(db, id)).rejects.toMatchObject({ status: 409 })
    const copy = await duplicateCampaign(db, admin, id)
    expect(copy.name).toBe('Copy of Winter sale')
    expect(db.rows('campaigns').find((c) => c.id === copy.id)).toMatchObject({ status: 'draft', approval: {} })
    expect(db.rows('campaign_steps').filter((s) => s.campaign_id === copy.id)).toHaveLength(5)
    await deleteCampaign(db, copy.id)
    expect(db.rows('campaigns').some((c) => c.id === copy.id)).toBe(false)
  })

  it('list returns summaries, tab counts and zeros for a campaign with no messages', async () => {
    const db = setup()
    await createCampaign(db, admin, body())
    const { id } = await createCampaign(db, admin, body(draft({ name: 'Second' })))
    await publishCampaign(db, admin, id)
    const l = await listCampaigns(db, { limit: 50, offset: 0 })
    expect(l.total).toBe(2)
    expect(l.counts).toMatchObject({ all: 2, draft: 1, scheduled: 1, active: 0, paused: 0, completed: 0 })
    expect(l.campaigns[0]).toMatchObject({ sent: 0, revenue: 0, type: 'one-time' })
    const drafts = await listCampaigns(db, { status: 'draft', limit: 50, offset: 0 })
    expect(drafts.campaigns).toHaveLength(1)
  })
})
