import { beforeEach, describe, expect, it } from 'vitest'
import { MemoryDb } from '../testing/memdb'
import {
  createJourney, deleteJourney, discardDraft, duplicateJourney, getJourney, journeyOptions, journeyReport, listJourneys, publishJourney, saveGraph, setLifecycle,
  updateJourney, validateDraft, defaultSettings, type JourneyRecord,
} from './journeys'
import type { UiGraph, UiNode } from './journeys-graph'

const NOW = new Date('2026-12-23T07:00:00Z')
const actor = { id: null, email: 'admin@mendeez.com' }
const SEG = '33333333-3333-4333-8333-333333333333'
let db: MemoryDb

const n = (id: string, type: UiNode['type'], config: Record<string, unknown> = {}): UiNode => ({ id, type, config: { label: id, ...config } })
const e = (source: string, target: string, handle = 'out') => ({ id: `${source}-${handle}`, source, target, handle })
/** trigger -> wait -> exit: nothing in it can send a message. */
const quiet = (event = 'Zz Test Only Event'): UiGraph => ({
  nodes: [n('t', 'trigger', { kind: 'event', event }), n('w', 'wait', { mode: 'duration', amount: 1, unit: 'hours' }), n('x', 'exit')],
  edges: [e('t', 'w'), e('w', 'x')],
})
const must = <T>(r: { ok: true; data: T } | { ok: false; error: string }): T => { if (!r.ok) throw new Error(r.error); return r.data }
const create = async (graph = quiet(), extra: Partial<Parameters<typeof createJourney>[1]> = {}): Promise<JourneyRecord> =>
  must(await createJourney(db, { name: 'Test journey', settings: { ...defaultSettings('event', NOW), event: 'Zz Test Only Event' }, graph, ...extra }, actor, NOW))

beforeEach(() => {
  db = new MemoryDb()
  db.rows('segments').push({ id: SEG, name: 'VIP', description: null, size: 5, reach: {} })
})

describe('create / read', () => {
  it('creates a draft with the graph at version 1 and nothing live', async () => {
    const j = await create()
    expect(j).toMatchObject({ status: 'draft', type: 'event', unpublishedChanges: false, createdBy: 'admin@mendeez.com', entered: 0, wizardStep: 0 })
    expect(j.flow.nodes.map((x) => x.id)).toEqual(['t', 'w', 'x'])
    const row = db.rows('journeys')[0]!
    expect(row).toMatchObject({ status: 'draft', published_version: 0, draft_version: 1, type: 'event', trigger: { kind: 'event', event: 'Zz Test Only Event' } })
    expect(db.rows('journey_nodes')).toHaveLength(3)
    expect(db.rows('journey_edges')).toHaveLength(2)
  })
  it('creates a blank journey (trigger -> exit) when no graph is given', async () => {
    const j = must(await createJourney(db, { name: 'Blank', entryType: 'periodic' }, actor, NOW))
    expect(j.type).toBe('periodic')
    expect(j.flow.nodes.map((x) => x.type)).toEqual(['trigger', 'exit'])
  })
  it('lists newest first, filters by status and search, and reports 0 for people who never entered', async () => {
    await create()
    await create(quiet(), { name: 'Welcome series' })
    expect((await listJourneys(db, {}, NOW)).length).toBe(2)
    expect((await listJourneys(db, { q: 'welcome' }, NOW)).map((x) => x.name)).toEqual(['Welcome series'])
    expect(await listJourneys(db, { status: 'active' }, NOW)).toEqual([])
    expect((await listJourneys(db, {}, NOW))[0]).toMatchObject({ entered: 0, converted: 0, revenue: 0 })
  })
  it('404s on an unknown journey', async () => {
    expect(await getJourney(db, 'nope')).toMatchObject({ ok: false, status: 404 })
  })
})

describe('settings', () => {
  it('saves the wizard settings into the engine columns and keeps the wizard step', async () => {
    const j = await create()
    const s = { ...j.settings, goalEvent: 'Signed Up', allowReentry: true, reentryAmount: 10, reentryUnit: 'days' }
    const u = must(await updateJourney(db, j.id, { settings: s, wizardStep: 3 }, actor, NOW))
    expect(u.wizardStep).toBe(3)
    expect(u.settings.goalEvent).toBe('Signed Up')
    expect(db.rows('journeys')[0]).toMatchObject({ goal: { event: 'Signed Up' }, entry: { reentry: { allowed: true, after_days: 10 } } })
    expect(must(await updateJourney(db, j.id, { wizardStep: 1 }, actor, NOW)).wizardStep).toBe(3) // never goes backwards
  })
  it('rejects a saved segment that does not exist and builds a segment for custom rules', async () => {
    const j = await create()
    const bad = await updateJourney(db, j.id, { settings: { ...j.settings, segmentMode: 'saved', segmentId: '44444444-4444-4444-8444-444444444444' } }, actor, NOW)
    expect(bad).toMatchObject({ ok: false, status: 422 })
    const rules = { ...j.settings, segmentMode: 'rules' as const, ruleGroups: [{ id: 'g', join: 'AND' as const, rows: [{ id: 'r', kind: 'did' as const, subject: 'Complete Order', op: 'is', value: '', window: '30d' }] }] }
    must(await updateJourney(db, j.id, { settings: rules }, actor, NOW))
    const created = db.rows('segments').find((s) => s.name === 'Journey audience: Test journey')
    expect(created).toBeTruthy()
    expect(db.rows('journeys')[0]!.segment_id).toBe(created!.id)
    expect(await updateJourney(db, j.id, { settings: { ...rules, ruleGroups: [] } }, actor, NOW)).toMatchObject({ ok: false, status: 422 })
  })
  it('keeps the trigger block in step with the wizard event', async () => {
    const j = await create()
    must(await updateJourney(db, j.id, { settings: { ...j.settings, event: 'Signed Up' } }, actor, NOW))
    const got = must(await getJourney(db, j.id, NOW))
    expect(got.flow.nodes.find((x) => x.id === 't')!.config.event).toBe('Signed Up')
    expect(db.rows('journey_nodes').find((x) => x.key === 't')!.config).toMatchObject({ kind: 'event', event: 'Signed Up' })
  })
})

describe('publish', () => {
  it('refuses a journey with problems and lists them', async () => {
    const g = quiet(); g.nodes.push(n('s', 'send', { channel: 'whatsapp', body: 'free text' })); g.edges = [e('t', 's'), e('s', 'w'), e('w', 'x')]
    const j = await create(g)
    const r = await publishJourney(db, j.id, actor, NOW)
    expect(r).toMatchObject({ ok: false, status: 422 })
    expect(JSON.stringify((r as { details: unknown }).details)).toMatch(/approved/)
    expect(db.rows('journeys')[0]).toMatchObject({ status: 'draft', published_version: 0 })
    expect((must(await validateDraft(db, j.id, NOW))).errors).toBeGreaterThan(0)
  })
  it('publishes a valid event journey: active, version 1, no schedule', async () => {
    const j = await create()
    const p = must(await publishJourney(db, j.id, actor, NOW))
    expect(p).toMatchObject({ status: 'active', unpublishedChanges: false })
    expect(db.rows('journeys')[0]).toMatchObject({ status: 'active', published_version: 1, draft_version: 1, next_run_at: null })
    expect(await publishJourney(db, j.id, actor, NOW)).toMatchObject({ ok: false, status: 409 })
  })
  it('scheduled journeys need a segment; with one, the first run is computed', async () => {
    const s = { ...defaultSettings('one-time', NOW), oneTimeDate: '2026-12-26', oneTimeTime: '12:00' }
    const j = await create(quiet(), { settings: s })
    expect(await publishJourney(db, j.id, actor, NOW)).toMatchObject({ ok: false, status: 422 })
    must(await updateJourney(db, j.id, { settings: { ...s, segmentMode: 'saved', segmentId: SEG } }, actor, NOW))
    must(await publishJourney(db, j.id, actor, NOW))
    expect(db.rows('journeys')[0]).toMatchObject({ type: 'one_time', status: 'active', segment_id: SEG, next_run_at: '2026-12-26T07:00:00.000Z' })
  })
  it('takes the entry event from the trigger block', async () => {
    const j = await create(quiet('Signed Up'))
    must(await publishJourney(db, j.id, actor, NOW))
    expect(db.rows('journeys')[0]!.trigger).toMatchObject({ kind: 'event', event: 'Signed Up' })
  })
  it('never publishes the COD reference flow', async () => {
    const j = await create(quiet(), { templateKey: 'cod' })
    const r = await publishJourney(db, j.id, actor, NOW)
    expect(r).toMatchObject({ ok: false, status: 422 })
    expect(JSON.stringify((r as { details: unknown }).details)).toMatch(/COD/)
  })
})

describe('editing a live journey', () => {
  it('writes edits to a new draft version and leaves the published one alone', async () => {
    const j = await create()
    must(await publishJourney(db, j.id, actor, NOW))
    const edited = quiet(); edited.nodes[1]!.config.amount = 5
    const r = must(await saveGraph(db, j.id, edited))
    expect(r).toMatchObject({ unpublishedChanges: true, draftVersion: 2 })
    expect(db.rows('journey_nodes').filter((x) => x.version === 1).find((x) => x.key === 'w')!.config).toMatchObject({ hours: 1 })
    expect(db.rows('journey_nodes').filter((x) => x.version === 2).find((x) => x.key === 'w')!.config).toMatchObject({ hours: 5 })
    const got = must(await getJourney(db, j.id, NOW))
    expect(got.unpublishedChanges).toBe(true)
    expect(got.flow.nodes[1]!.config.amount).toBe(1)
    expect(got.draftFlow!.nodes[1]!.config.amount).toBe(5)
    // saving the live graph again removes the draft
    must(await saveGraph(db, j.id, quiet()))
    expect(must(await getJourney(db, j.id, NOW))).toMatchObject({ unpublishedChanges: false })
    expect(must(await getJourney(db, j.id, NOW)).draftFlow).toBeUndefined()
    expect(db.rows('journey_nodes').some((x) => x.version === 2)).toBe(false)
  })
  it('publishing the draft moves published_version forward; discard goes back', async () => {
    const j = await create()
    must(await publishJourney(db, j.id, actor, NOW))
    const edited = quiet(); edited.nodes[1]!.config.amount = 5
    must(await saveGraph(db, j.id, edited))
    must(await discardDraft(db, j.id))
    expect(db.rows('journeys')[0]).toMatchObject({ draft_version: 1, unpublished_changes: false })
    must(await saveGraph(db, j.id, edited))
    must(await publishJourney(db, j.id, actor, NOW))
    expect(db.rows('journeys')[0]).toMatchObject({ published_version: 2, unpublished_changes: false })
    expect(must(await getJourney(db, j.id, NOW)).flow.nodes[1]!.config.amount).toBe(5)
  })
  it('refuses edits to an archived journey', async () => {
    const j = await create()
    must(await setLifecycle(db, j.id, 'archive', NOW))
    expect(await saveGraph(db, j.id, quiet())).toMatchObject({ ok: false, status: 409 })
    expect(await updateJourney(db, j.id, { name: 'x' }, actor, NOW)).toMatchObject({ ok: false, status: 409 })
  })
})

describe('lifecycle', () => {
  it('pause / resume only from the right state', async () => {
    const j = await create()
    expect(await setLifecycle(db, j.id, 'pause', NOW)).toMatchObject({ ok: false, status: 409 })
    expect(await setLifecycle(db, j.id, 'resume', NOW)).toMatchObject({ ok: false, status: 409 })
    must(await publishJourney(db, j.id, actor, NOW))
    expect(must(await setLifecycle(db, j.id, 'pause', NOW)).status).toBe('paused')
    expect(db.rows('journeys')[0]!.status).toBe('paused')
    expect(must(await setLifecycle(db, j.id, 'resume', NOW)).status).toBe('active')
  })
  it('archiving stops the customers inside it', async () => {
    const j = await create()
    must(await publishJourney(db, j.id, actor, NOW))
    db.rows('journey_enrollments').push(
      { id: 'e1', journey_id: j.id, status: 'active', next_run_at: NOW.toISOString() },
      { id: 'e2', journey_id: j.id, status: 'waiting', next_run_at: NOW.toISOString() },
      { id: 'e3', journey_id: j.id, status: 'completed', next_run_at: null },
    )
    expect(must(await setLifecycle(db, j.id, 'archive', NOW)).exited).toBe(2)
    expect(db.rows('journey_enrollments').map((x) => x.status)).toEqual(['exited', 'exited', 'completed'])
    expect(db.rows('journey_enrollments')[0]).toMatchObject({ exit_reason: 'journey archived', next_run_at: null })
    expect(db.rows('journeys')[0]!.status).toBe('archived')
  })
})

describe('duplicate / delete', () => {
  it('duplicates as a draft with the latest graph and no history', async () => {
    const j = await create()
    must(await publishJourney(db, j.id, actor, NOW))
    const edited = quiet(); edited.nodes[1]!.config.amount = 9
    must(await saveGraph(db, j.id, edited))
    const copy = must(await duplicateJourney(db, j.id, actor, NOW))
    expect(copy).toMatchObject({ name: 'Copy of Test journey', status: 'draft', wizardStep: 6, entered: 0 })
    expect(copy.flow.nodes[1]!.config.amount).toBe(9)
    expect(copy.id).not.toBe(j.id)
  })
  it('deletes a draft with its graph, but not a live journey or one with history', async () => {
    const d = await create()
    must(await deleteJourney(db, d.id))
    expect(db.rows('journeys')).toHaveLength(0)
    const live = await create()
    must(await publishJourney(db, live.id, actor, NOW))
    expect(await deleteJourney(db, live.id)).toMatchObject({ ok: false, status: 409 })
    db.rows('journey_enrollments').push({ id: 'e1', journey_id: live.id, status: 'completed' })
    must(await setLifecycle(db, live.id, 'archive', NOW))
    expect(await deleteJourney(db, live.id)).toMatchObject({ ok: false, status: 409 })
  })
})

describe('report', () => {
  it('is all zeros for a journey nobody entered', async () => {
    const j = await create()
    const r = must(await journeyReport(db, j.id))
    expect(r.totals).toEqual({ entered: 0, active: 0, completed: 0, exited: 0, failed: 0, converted: 0, sent: 0, delivered: 0, clicked: 0, revenue: 0, cost: 0, ctr: null, cvr: null })
    expect(r.daily).toEqual([])
    expect(r.nodes).toEqual({})
  })
  it('counts enrollments, per-day figures, per-block numbers and revenue', async () => {
    const j = await create()
    const t = (d: string) => `2026-12-${d}T08:00:00Z`
    db.rows('journey_enrollments').push(
      { journey_id: j.id, status: 'completed', entered_at: t('20'), exited_at: t('21'), converted_at: t('21'), exit_reason: 'exit block' },
      { journey_id: j.id, status: 'active', entered_at: t('21'), exited_at: null, converted_at: null, exit_reason: null },
      { journey_id: j.id, status: 'exited', entered_at: t('21'), exited_at: t('22'), converted_at: null, exit_reason: 'exit criteria: Complete Order' },
    )
    db.rows('v_journey_node_stats').push({ journey_id: j.id, node_key: 't', reached: 3, waiting: 0, moved_on: 3, dropped: 0, converted: 0 })
    db.rows('messages').push(
      { journey_id: j.id, is_test: false, journey_node_key: 's', sent_at: t('20'), delivered_at: t('20'), read_at: null, clicked_at: t('21'), cost: 2 },
      { journey_id: j.id, is_test: false, journey_node_key: 's', sent_at: t('21'), delivered_at: null, read_at: null, clicked_at: null, cost: 2 },
      { journey_id: j.id, is_test: true, journey_node_key: 's', sent_at: t('21'), delivered_at: null, read_at: null, clicked_at: null, cost: 9 },
    )
    db.rows('attributions').push({ journey_id: j.id, revenue: 1500 })
    const r = must(await journeyReport(db, j.id))
    expect(r.totals).toMatchObject({ entered: 3, active: 1, completed: 1, exited: 1, converted: 1, sent: 2, delivered: 1, clicked: 1, revenue: 1500, cost: 4, ctr: 50, cvr: 33.3 })
    expect(r.daily).toEqual([
      { day: '2026-12-20', entered: 1, exited: 0, converted: 0, rate: 0 },
      { day: '2026-12-21', entered: 2, exited: 1, converted: 1, rate: 50 },
      { day: '2026-12-22', entered: 0, exited: 1, converted: 0, rate: 0 },
    ])
    expect(r.nodes.t).toMatchObject({ reached: 3, moved: 3 })
    expect(r.nodes.s).toMatchObject({ sent: 2, delivered: 1, clicked: 1 })
    expect(r.exitReasons).toHaveLength(2)
  })
})

describe('options', () => {
  it('reads segments, templates and events straight from their tables', async () => {
    db.rows('templates').push({ id: 't1', name: 'Cart', channel: 'whatsapp', subject: null, body: 'hello', wa_status: 'approved', is_reusable_block: false }, { id: 't2', name: 'Pop', channel: 'popup', is_reusable_block: false })
    db.rows('event_definitions').push({ name: 'Signed Up' })
    db.rows('customers').push({ id: 'c1', merged_into: null, deleted_at: null })
    const o = await journeyOptions(db)
    expect(o.segments).toEqual([{ id: SEG, name: 'VIP', description: null, size: 5, reach: {} }])
    expect(o.templates).toEqual([{ id: 't1', name: 'Cart', channel: 'whatsapp', subject: null, preview: 'hello', status: 'approved' }])
    expect(o.events).toEqual(['Signed Up'])
    expect(o.customers).toBe(1)
  })
})
