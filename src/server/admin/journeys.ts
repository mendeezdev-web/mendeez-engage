// Journeys (dashboard): list / get / create / update settings / save graph / publish / pause / resume / archive / duplicate / delete /
// validate / report / pickers. Framework-free (no `server-only`) so vitest can import it; routes live in src/app/api/admin/journeys.
//
// Storage (see journeys-graph.ts / journeys-settings.ts for the mapping):
//   journeys row                 = settings as the engine reads them (+ the wizard's copy in trigger.ui)
//   journey_nodes / journey_edges = the graph, versioned. published_version is what runs; draft_version is what the builder edits.
//       draft journey:   draft_version = 1, published_version = 0
//       live journey:    editing writes draft_version = published_version + 1 (unpublished_changes = true); publish makes it live.
//                        Customers already inside stay pinned to the version they entered on (the engine reads journey_enrollments.version).
// Nothing here sends a message or calls a provider: only publish makes a journey eligible to enroll people, and the engine does the rest.
import { selectAll, type Db } from '../db/rest'
import { validateJourney, type EdgeRow, type NodeRow } from '../jobs/journeys'
import { fromEngine, toEngine, validateJourneyGraph, UUID_RE, graphSchema, type EngineEdge, type EngineNode, type Problem, type UiGraph } from './journeys-graph'
import {
  firstRunAt, ruleGroupsToSegment, settingsProblems, settingsSchema, settingsToColumns, triggerLabel, utcToZoned, UI_ENTRY_TYPE,
  type JourneySettings,
} from './journeys-settings'

export { graphSchema, settingsSchema }

export type R<T> = { ok: true; data: T } | { ok: false; status: number; error: string; details?: unknown }
const ok = <T>(data: T): R<T> => ({ ok: true, data })
const no = (status: number, error: string, details?: unknown): R<never> => ({ ok: false, status, error, ...(details !== undefined ? { details } : {}) })

export type JourneyStatus = 'draft' | 'active' | 'paused' | 'archived'
export type EntryType = 'event' | 'one-time' | 'periodic'

export interface JourneySummary {
  id: string; name: string; type: EntryType; status: JourneyStatus; unpublishedChanges: boolean; trigger: string
  nextRun?: string; start: string; end?: string; createdBy: string
  entered: number; converted: number; revenue: number; ctr: number; cvr: number
  templateId?: string; aiPrompt?: string
}
export interface JourneyRecord extends JourneySummary { settings: JourneySettings; flow: UiGraph; draftFlow?: UiGraph; wizardStep: number }

interface JourneyDbRow {
  id: string; name: string; type: 'event' | 'one_time' | 'periodic'; status: JourneyStatus; template_key: string | null
  trigger: { kind?: string; ui?: { settings?: JourneySettings; wizardStep?: number; ruleSegmentId?: string | null; createdBy?: string | null } } | null
  segment_id: string | null; schedule: { start?: string | null; end?: string | null; timezone?: string } | null
  next_run_at: string | null; published_version: number; draft_version: number; unpublished_changes: boolean
  ai_prompt: string | null; created_by: string | null; created_at: string
}

export interface Actor { id: string | null; email: string }

// ---------------------------------------------------------------- defaults
const pad = (n: number) => String(n).padStart(2, '0')
const isoDay = (d: Date, offsetH = 5) => { const z = new Date(d.getTime() + offsetH * 3_600_000); return `${z.getUTCFullYear()}-${pad(z.getUTCMonth() + 1)}-${pad(z.getUTCDate())}` }

export function defaultSettings(entryType: EntryType, now: Date): JourneySettings {
  return {
    entryType, event: 'Added to Cart', oneTimeDate: isoDay(new Date(now.getTime() + 3 * 86_400_000)), oneTimeTime: '12:00',
    periodicFreq: 'daily', periodicDay: 'Monday', periodicTime: '12:00', allowWhileInOther: true, allowReentry: false, reentryAmount: 30, reentryUnit: 'days',
    segmentMode: 'everyone', segmentId: '', ruleGroups: [], goalEvent: 'Complete Order', goalWindowAmount: 1, goalWindowUnit: 'days',
    exitEvents: ['Complete Order'], exitOnGoal: true, startDate: isoDay(now), endDate: '', timezone: 'Asia/Karachi',
    quietHoursOn: true, quietStart: '22:00', quietEnd: '09:00',
  }
}

function blankGraph(s: JourneySettings): UiGraph {
  const trigger = { id: 't', type: 'trigger' as const, config: { label: 'Trigger', kind: s.entryType === 'event' ? 'event' : 'segment', event: s.event } }
  return { nodes: [trigger, { id: 'x', type: 'exit', config: { label: 'Exit', reason: '' } }], edges: [{ id: 't-out', source: 't', target: 'x', handle: 'out' }] }
}

// ---------------------------------------------------------------- graph storage
async function readGraph(db: Db, journeyId: string, version: number): Promise<UiGraph> {
  const [nodes, edges] = await Promise.all([
    db.select<{ key: string; type: string; config: Record<string, unknown> | null; position: { x?: number } | null }>('journey_nodes', { where: { journey_id: journeyId, version }, limit: 1000 }),
    db.select<EngineEdge>('journey_edges', { where: { journey_id: journeyId, version }, columns: 'from_key,to_key,label', limit: 2000 }),
  ])
  return fromEngine(nodes, edges)
}

async function writeGraph(db: Db, journeyId: string, version: number, rows: { nodes: EngineNode[]; edges: EngineEdge[] }): Promise<void> {
  await db.delete('journey_edges', { journey_id: journeyId, version })
  await db.delete('journey_nodes', { journey_id: journeyId, version })
  if (rows.nodes.length) await db.insert('journey_nodes', rows.nodes.map((n) => ({ journey_id: journeyId, version, key: n.key, type: n.type, config: n.config, position: n.position })))
  if (rows.edges.length) await db.insert('journey_edges', rows.edges.map((e) => ({ journey_id: journeyId, version, ...e })))
}

const canonical = (g: UiGraph) => JSON.stringify({ n: [...g.nodes].sort((a, b) => a.id.localeCompare(b.id)), e: [...g.edges].sort((a, b) => a.id.localeCompare(b.id)) })

async function segmentNames(db: Db): Promise<Map<string, string>> {
  const rows = await db.select<{ id: string; name: string }>('segments', { columns: 'id,name', limit: 1000 })
  return new Map(rows.map((r) => [r.name.toLowerCase(), r.id]))
}

// ---------------------------------------------------------------- reads
async function loadRow(db: Db, id: string): Promise<JourneyDbRow | null> {
  return (await db.select<JourneyDbRow>('journeys', { where: { id }, limit: 1 }))[0] ?? null
}

function settingsOf(row: JourneyDbRow, now: Date): JourneySettings {
  const saved = row.trigger?.ui?.settings
  if (saved) return saved
  return defaultSettings(row.type === 'one_time' ? 'one-time' : row.type, now) // a row not created through the dashboard
}

const num = (v: unknown) => Number(v ?? 0) || 0

interface StatsRow { journey_id: string; entered: number; converted: number; revenue: number; ctr: number | null; cvr: number | null }

function summarize(row: JourneyDbRow, st: StatsRow | undefined, now: Date): JourneySummary {
  const s = settingsOf(row, now)
  const tz = row.schedule?.timezone ?? s.timezone
  return {
    id: row.id, name: row.name, type: UI_ENTRY_TYPE[row.type], status: row.status, unpublishedChanges: row.unpublished_changes, trigger: triggerLabel(s),
    ...(row.next_run_at && row.status === 'active' ? { nextRun: utcToZoned(new Date(row.next_run_at), tz) } : {}),
    start: row.schedule?.start || row.created_at.slice(0, 10), ...(row.schedule?.end ? { end: row.schedule.end } : {}),
    createdBy: row.trigger?.ui?.createdBy || 'Unknown',
    entered: num(st?.entered), converted: num(st?.converted), revenue: num(st?.revenue), ctr: num(st?.ctr), cvr: num(st?.cvr),
    ...(row.template_key ? { templateId: row.template_key } : {}), ...(row.ai_prompt ? { aiPrompt: row.ai_prompt } : {}),
  }
}

export async function listJourneys(db: Db, opts: { status?: JourneyStatus; q?: string } = {}, now = new Date()): Promise<JourneySummary[]> {
  const rows = await db.select<JourneyDbRow>('journeys', { where: opts.status ? { status: opts.status } : {}, order: ['created_at', 'desc'], limit: 500 })
  const q = opts.q?.trim().toLowerCase()
  const hit = q ? rows.filter((r) => r.name.toLowerCase().includes(q)) : rows
  if (!hit.length) return []
  const stats = await db.select<StatsRow>('v_journey_stats', { where: { journey_id: { in: hit.map((r) => r.id) } }, columns: 'journey_id,entered,converted,revenue,ctr,cvr', limit: 500 })
  const byId = new Map(stats.map((x) => [x.journey_id, x]))
  return hit.map((r) => summarize(r, byId.get(r.id), now))
}

export async function getJourney(db: Db, id: string, now = new Date()): Promise<R<JourneyRecord>> {
  const row = await loadRow(db, id)
  if (!row) return no(404, 'journey not found')
  const [stats, flow, draft] = await Promise.all([
    db.select<StatsRow>('v_journey_stats', { where: { journey_id: id }, columns: 'journey_id,entered,converted,revenue,ctr,cvr', limit: 1 }),
    readGraph(db, id, row.published_version > 0 ? row.published_version : row.draft_version),
    row.unpublished_changes && row.draft_version > row.published_version ? readGraph(db, id, row.draft_version) : Promise.resolve(undefined),
  ])
  return ok({
    ...summarize(row, stats[0], now), settings: settingsOf(row, now), wizardStep: row.trigger?.ui?.wizardStep ?? 0,
    flow: flow.nodes.length ? flow : blankGraph(settingsOf(row, now)), ...(draft?.nodes.length ? { draftFlow: draft } : {}),
  })
}

// ---------------------------------------------------------------- pickers (segments, templates, events) read straight from their tables
export interface JourneyOptions {
  segments: Array<{ id: string; name: string; description: string | null; size: number; reach: Record<string, number> }>
  templates: Array<{ id: string; name: string; channel: string; subject: string | null; preview: string; status: string | null }>
  events: string[]
  customers: number
}

export async function journeyOptions(db: Db): Promise<JourneyOptions> {
  const [segments, templates, events, customers] = await Promise.all([
    db.select<{ id: string; name: string; description: string | null; size: number; reach: Record<string, number> | null }>('segments', { columns: 'id,name,description,size,reach', order: ['name', 'asc'], limit: 500 }),
    db.select<{ id: string; name: string; channel: string; subject: string | null; body: string | null; wa_status: string | null }>('templates', { where: { is_reusable_block: false }, columns: 'id,name,channel,subject,body,wa_status', order: ['name', 'asc'], limit: 1000 }),
    db.select<{ name: string }>('event_definitions', { columns: 'name', order: ['name', 'asc'], limit: 500 }),
    db.count('customers', { merged_into: null, deleted_at: null }),
  ])
  return {
    segments: segments.map((s) => ({ id: s.id, name: s.name, description: s.description, size: num(s.size), reach: s.reach ?? {} })),
    templates: templates.filter((t) => t.channel !== 'popup').map((t) => ({ id: t.id, name: t.name, channel: t.channel, subject: t.subject, preview: (t.body ?? '').slice(0, 300), status: t.channel === 'whatsapp' ? (t.wa_status ?? 'draft') : null })),
    events: events.map((e) => e.name),
    customers,
  }
}

// ---------------------------------------------------------------- the rules segment behind "Build with rules"
/** "Build with rules" needs a segment row (the engine filters entry by journeys.segment_id). Created/updated per journey. */
async function resolveSegment(db: Db, s: JourneySettings, journeyName: string, existingRuleSegment: string | null | undefined, actor: Actor): Promise<R<{ segmentId: string | null; ruleSegmentId: string | null }>> {
  if (s.segmentMode === 'everyone') return ok({ segmentId: null, ruleSegmentId: existingRuleSegment ?? null })
  if (s.segmentMode === 'saved') {
    if (!UUID_RE.test(s.segmentId)) return no(422, 'Pick a saved segment, or choose Everyone.')
    const seg = await db.select<{ id: string }>('segments', { where: { id: s.segmentId }, columns: 'id', limit: 1 })
    if (!seg.length) return no(422, 'The chosen segment no longer exists.')
    return ok({ segmentId: s.segmentId, ruleSegmentId: existingRuleSegment ?? null })
  }
  const rules = ruleGroupsToSegment(s.ruleGroups)
  if (typeof rules === 'string') return no(422, `Custom rules: ${rules}.`)
  const name = `Journey audience: ${journeyName}`.slice(0, 120)
  if (existingRuleSegment) {
    const upd = await db.update<{ id: string }>('segments', { id: existingRuleSegment }, { rules, name, kind: 'dynamic' })
    if (upd.length) return ok({ segmentId: existingRuleSegment, ruleSegmentId: existingRuleSegment })
  }
  const [row] = await db.insert<{ id: string }>('segments', { name, description: 'Created by a journey (Build with rules)', kind: 'dynamic', rules, created_by: actor.id })
  return ok({ segmentId: row!.id, ruleSegmentId: row!.id })
}

// ---------------------------------------------------------------- create / update
export interface CreateInput { name: string; settings?: JourneySettings; graph?: UiGraph; entryType?: EntryType; templateKey?: string; aiPrompt?: string; wizardStep?: number }

export async function createJourney(db: Db, input: CreateInput, actor: Actor, now = new Date()): Promise<R<JourneyRecord>> {
  const settings = input.settings ?? defaultSettings(input.entryType ?? 'event', now)
  const graph = input.graph ?? blankGraph(settings)
  const seg = await resolveSegment(db, settings, input.name, null, actor)
  if (!seg.ok) {
    // a template / assistant draft may not have a segment yet: a draft only needs a name
    if (settings.segmentMode === 'rules' || settings.segmentMode === 'saved') settings.segmentMode = 'everyone'
  }
  const segment = seg.ok ? seg.data : { segmentId: null, ruleSegmentId: null }
  const trig = graph.nodes.find((n) => n.type === 'trigger')?.config
  const cols = settingsToColumns({ settings, wizardStep: input.wizardStep ?? 0, triggerBlock: trig, segmentId: segment.segmentId, ruleSegmentId: segment.ruleSegmentId, createdBy: actor.email })
  const [row] = await db.insert<{ id: string }>('journeys', {
    name: input.name, ...cols, status: 'draft', template_key: input.templateKey ?? null, published_version: 0, draft_version: 1, unpublished_changes: false,
    ai_generated: !!input.aiPrompt, ai_prompt: input.aiPrompt ?? null, created_by: actor.id,
  })
  const mapped = toEngine(graph, { segmentIdByName: await segmentNames(db) })
  await writeGraph(db, row!.id, 1, mapped)
  return getJourney(db, row!.id, now)
}

export interface UpdateInput { name?: string; settings?: JourneySettings; wizardStep?: number }

export async function updateJourney(db: Db, id: string, input: UpdateInput, actor: Actor, now = new Date()): Promise<R<JourneyRecord>> {
  const row = await loadRow(db, id)
  if (!row) return no(404, 'journey not found')
  if (row.status === 'archived') return no(409, 'An archived journey cannot be edited. Duplicate it instead.')
  const patch: Record<string, unknown> = {}
  const ui = row.trigger?.ui ?? {}
  const name = input.name ?? row.name
  if (input.name !== undefined) patch.name = input.name
  const current = settingsOf(row, now)
  const settings = input.settings ?? current
  const step = Math.max(ui.wizardStep ?? 0, input.wizardStep ?? 0)
  if (!input.settings && input.wizardStep !== undefined && step !== (ui.wizardStep ?? 0)) {
    patch.trigger = { ...row.trigger, ui: { ...ui, wizardStep: step } }
  }
  if (input.settings) {
    const seg = await resolveSegment(db, settings, name, ui.ruleSegmentId, actor)
    if (!seg.ok) return seg
    const draftGraph = await readGraph(db, id, row.draft_version)
    const cols = settingsToColumns({ settings, wizardStep: step, triggerBlock: draftGraph.nodes.find((n) => n.type === 'trigger')?.config, segmentId: seg.data.segmentId, ruleSegmentId: seg.data.ruleSegmentId, createdBy: ui.createdBy ?? actor.email })
    Object.assign(patch, cols)
    // a journey that already has a schedule keeps it in step with edited dates / times (one-time journeys that already ran stay finished)
    if (row.published_version > 0 && settings.entryType !== 'event' && row.next_run_at) {
      const next = firstRunAt(settings, now)
      if (next) patch.next_run_at = next.toISOString()
    }
    // keep the builder's trigger block in step with the entry event chosen in the wizard (draft graph only: a live journey changes on publish)
    const trig = draftGraph.nodes.find((n) => n.type === 'trigger')
    if (trig && settings.entryType === 'event' && trig.config.kind === 'event' && trig.config.event !== settings.event && settings.event) {
      const ui2 = { ...trig.config, event: settings.event }
      await db.update('journey_nodes', { journey_id: id, version: row.draft_version, key: trig.id }, { config: { kind: 'event', event: settings.event, ui: ui2 } })
    }
  }
  if (Object.keys(patch).length) await db.update('journeys', { id }, patch)
  return getJourney(db, id, now)
}

// ---------------------------------------------------------------- graph
export async function saveGraph(db: Db, id: string, graph: UiGraph): Promise<R<{ unpublishedChanges: boolean; draftVersion: number; warnings: Problem[] }>> {
  const row = await loadRow(db, id)
  if (!row) return no(404, 'journey not found')
  if (row.status === 'archived') return no(409, 'An archived journey cannot be edited. Duplicate it instead.')
  const mapped = toEngine(graph, { segmentIdByName: await segmentNames(db) })
  const live = row.published_version > 0
  if (!live) {
    await writeGraph(db, id, row.draft_version, mapped)
    return ok({ unpublishedChanges: false, draftVersion: row.draft_version, warnings: mapped.problems })
  }
  // live journey: never touch the published version. Identical to the live graph = no draft at all.
  const published = await readGraph(db, id, row.published_version)
  if (canonical(published) === canonical(graph)) {
    await db.delete('journey_edges', { journey_id: id, version: { gt: row.published_version } })
    await db.delete('journey_nodes', { journey_id: id, version: { gt: row.published_version } })
    await db.update('journeys', { id }, { draft_version: row.published_version, unpublished_changes: false })
    return ok({ unpublishedChanges: false, draftVersion: row.published_version, warnings: mapped.problems })
  }
  const version = Math.max(row.draft_version, row.published_version + 1)
  await writeGraph(db, id, version, mapped)
  await db.update('journeys', { id }, { draft_version: version, unpublished_changes: true })
  return ok({ unpublishedChanges: true, draftVersion: version, warnings: mapped.problems })
}

export async function discardDraft(db: Db, id: string): Promise<R<{ ok: true }>> {
  const row = await loadRow(db, id)
  if (!row) return no(404, 'journey not found')
  if (row.published_version < 1) return no(409, 'There is nothing published to go back to.')
  if (row.draft_version > row.published_version) {
    await db.delete('journey_edges', { journey_id: id, version: row.draft_version })
    await db.delete('journey_nodes', { journey_id: id, version: row.draft_version })
  }
  await db.update('journeys', { id }, { draft_version: row.published_version, unpublished_changes: false })
  return ok({ ok: true })
}

// ---------------------------------------------------------------- validate + publish
export interface ValidationResult { issues: Problem[]; errors: number; warnings: number }

async function validateRow(db: Db, row: JourneyDbRow, now: Date): Promise<R<{ result: ValidationResult; graph: UiGraph; settings: JourneySettings }>> {
  const graph = await readGraph(db, row.id, row.draft_version)
  if (!graph.nodes.length) return no(422, 'The journey has no blocks yet. Open the builder and add some.')
  const ids = graph.nodes.flatMap((n) => (UUID_RE.test(String(n.config.templateId ?? '')) ? [String(n.config.templateId)] : []))
  const tpls = ids.length ? await db.select<{ id: string; channel: string; name: string; wa_status: string | null; wa_template_name: string | null }>('templates', { where: { id: { in: [...new Set(ids)] } }, columns: 'id,channel,name,wa_status,wa_template_name' }) : []
  const names = await segmentNames(db)
  const settings = settingsOf(row, now)
  const issues = validateJourneyGraph(graph, { templates: new Map(tpls.map((t) => [t.id, t])), segmentIdByName: names })
  // anything the engine's own pre-publish check flags that ours did not
  const mapped = toEngine(graph, { segmentIdByName: names })
  const nodeRows = mapped.nodes.map((n) => ({ journey_id: row.id, version: row.draft_version, key: n.key, type: n.type, config: n.config })) as NodeRow[]
  const flagged = new Set(issues.filter((i) => i.severity === 'error').map((i) => i.nodeId))
  for (const p of validateJourney(nodeRows, mapped.edges as EdgeRow[])) {
    const key = /"([^"]+)"/.exec(p)?.[1]
    if (key && flagged.has(key)) continue
    if (!key && issues.some((i) => i.severity === 'error' && !i.nodeId)) continue
    if (/has no next step/.test(p)) continue // already reported as a warning with a friendlier message
    issues.push({ ...(key ? { nodeId: key } : {}), severity: 'error', message: p })
  }
  const hasSegment = settings.segmentMode !== 'everyone'
  for (const m of settingsProblems(settings, now, hasSegment)) issues.push({ severity: 'error', message: m })
  if (row.template_key === 'cod') issues.push({ severity: 'error', message: 'COD confirmation runs from Settings > COD (its own engine, which also writes tags to the OMS). Publishing this flow as a journey would send customers duplicate messages, so it can be edited and previewed but not published.' })
  const errors = issues.filter((i) => i.severity === 'error').length
  return ok({ result: { issues, errors, warnings: issues.length - errors }, graph, settings })
}

export async function validateDraft(db: Db, id: string, now = new Date()): Promise<R<ValidationResult>> {
  const row = await loadRow(db, id)
  if (!row) return no(404, 'journey not found')
  const r = await validateRow(db, row, now)
  return r.ok ? ok(r.data.result) : r
}

export async function publishJourney(db: Db, id: string, actor: Actor, now = new Date()): Promise<R<JourneyRecord>> {
  const row = await loadRow(db, id)
  if (!row) return no(404, 'journey not found')
  if (row.status === 'archived') return no(409, 'An archived journey cannot be published. Duplicate it instead.')
  if (row.published_version > 0 && !row.unpublished_changes && row.status === 'active') return no(409, 'This journey is already live and has no unpublished changes.')
  const v = await validateRow(db, row, now)
  if (!v.ok) return v
  if (v.data.result.errors) return no(422, `${v.data.result.errors} problem${v.data.result.errors === 1 ? '' : 's'} to fix before publishing.`, v.data.result.issues)

  const settings = v.data.settings
  const ui = row.trigger?.ui ?? {}
  const trigger = v.data.graph.nodes.find((n) => n.type === 'trigger')?.config
  // the trigger block is the source of truth for the entry event once the journey goes live
  if (settings.entryType === 'event' && trigger?.kind === 'event' && trigger.event) settings.event = String(trigger.event)
  const seg = await resolveSegment(db, settings, row.name, ui.ruleSegmentId, actor)
  if (!seg.ok) return seg
  const cols = settingsToColumns({ settings, wizardStep: 6, triggerBlock: trigger, segmentId: seg.data.segmentId, ruleSegmentId: seg.data.ruleSegmentId, createdBy: ui.createdBy ?? actor.email })
  const firstPublish = row.published_version < 1
  const nextRun = settings.entryType === 'event' ? null : firstPublish ? firstRunAt(settings, now)?.toISOString() ?? null : row.next_run_at
  await db.update('journeys', { id }, {
    ...cols, published_version: row.draft_version, unpublished_changes: false, next_run_at: nextRun,
    status: row.status === 'paused' ? 'paused' : 'active',
  })
  return getJourney(db, id, now)
}

// ---------------------------------------------------------------- lifecycle
export async function setLifecycle(db: Db, id: string, action: 'pause' | 'resume' | 'archive', now = new Date()): Promise<R<{ status: JourneyStatus; exited: number }>> {
  const row = await loadRow(db, id)
  if (!row) return no(404, 'journey not found')
  if (action === 'pause') {
    if (row.status !== 'active') return no(409, `Only a live journey can be paused (this one is ${row.status}).`)
    await db.update('journeys', { id }, { status: 'paused' })
    return ok({ status: 'paused', exited: 0 })
  }
  if (action === 'resume') {
    if (row.status !== 'paused') return no(409, `Only a paused journey can be resumed (this one is ${row.status}).`)
    if (row.published_version < 1) return no(409, 'Publish the journey first.')
    await db.update('journeys', { id }, { status: 'active' })
    return ok({ status: 'active', exited: 0 })
  }
  if (row.status === 'archived') return no(409, 'This journey is already archived.')
  // the engine keeps running enrollments of a journey that is not paused: archiving must stop the people inside it
  const inside = await db.select<{ id: string }>('journey_enrollments', { where: { journey_id: id, status: { in: ['active', 'waiting'] } }, columns: 'id', limit: 100_000 })
  if (inside.length) await db.update('journey_enrollments', { journey_id: id, status: { in: ['active', 'waiting'] } }, { status: 'exited', exited_at: now.toISOString(), exit_reason: 'journey archived', next_run_at: null, wait_event: null })
  await db.update('journeys', { id }, { status: 'archived', next_run_at: null })
  return ok({ status: 'archived', exited: inside.length })
}

export async function duplicateJourney(db: Db, id: string, actor: Actor, now = new Date()): Promise<R<JourneyRecord>> {
  const cur = await getJourney(db, id, now)
  if (!cur.ok) return cur
  const src = cur.data
  const row = await loadRow(db, id)
  const created = await createJourney(db, {
    name: `Copy of ${src.name}`.slice(0, 120), settings: { ...src.settings }, graph: src.draftFlow ?? src.flow, templateKey: row?.template_key ?? undefined, aiPrompt: src.aiPrompt, wizardStep: 6,
  }, actor, now)
  return created
}

export async function deleteJourney(db: Db, id: string): Promise<R<{ ok: true }>> {
  const row = await loadRow(db, id)
  if (!row) return no(404, 'journey not found')
  if (row.status !== 'draft' && row.status !== 'archived') return no(409, 'Only a draft or an archived journey can be deleted. Archive a live journey first.')
  if (row.published_version > 0 || row.status === 'archived') {
    const used = await db.count('journey_enrollments', { journey_id: id })
    if (used > 0) return no(409, `${used} customer${used === 1 ? ' has' : 's have'} been through this journey, so it is kept for the reports. It stays archived.`)
  }
  await db.delete('journeys', { id }) // nodes, edges, visits cascade
  const ruleSegment = row.trigger?.ui?.ruleSegmentId
  if (ruleSegment) await db.delete('segments', { id: ruleSegment }).catch(() => undefined) // only the rules segment this journey created
  return ok({ ok: true })
}

// ---------------------------------------------------------------- report
export interface NodeCounts { reached: number; waiting: number; moved: number; sent: number; delivered: number; clicked: number; converted: number; dropped: number }
export interface JourneyReport {
  journeyId: string; status: JourneyStatus
  totals: { entered: number; active: number; completed: number; exited: number; failed: number; converted: number; sent: number; delivered: number; clicked: number; revenue: number; cost: number; ctr: number | null; cvr: number | null }
  daily: Array<{ day: string; entered: number; exited: number; converted: number; rate: number }>
  nodes: Record<string, NodeCounts>
  exitReasons: Array<{ reason: string; count: number }>
}

const zeroNode = (): NodeCounts => ({ reached: 0, waiting: 0, moved: 0, sent: 0, delivered: 0, clicked: 0, converted: 0, dropped: 0 })
const dayOf = (iso: string) => isoDay(new Date(iso))
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null)

/** Figures for one journey. All zeros (never invented) while nobody has entered. `from`/`to` (ISO) limit the enrollment and revenue figures. */
export async function journeyReport(db: Db, id: string, range: { from?: string; to?: string } = {}): Promise<R<JourneyReport>> {
  const row = await loadRow(db, id)
  if (!row) return no(404, 'journey not found')
  const when = (col: string) => (range.from || range.to ? { [col]: { ...(range.from ? { gte: range.from } : {}), ...(range.to ? { lte: range.to } : {}) } } : {})
  const [enrollments, messages, attributions, nodeStats] = await Promise.all([
    selectAll<{ status: string; entered_at: string; exited_at: string | null; converted_at: string | null; exit_reason: string | null }>(db, 'journey_enrollments', { where: { journey_id: id, ...when('entered_at') }, columns: 'status,entered_at,exited_at,converted_at,exit_reason' }, 1000, 100_000),
    selectAll<{ journey_node_key: string | null; sent_at: string | null; delivered_at: string | null; read_at: string | null; clicked_at: string | null; cost: number }>(db, 'messages', { where: { journey_id: id, is_test: false, ...when('created_at') }, columns: 'journey_node_key,sent_at,delivered_at,read_at,clicked_at,cost' }, 1000, 200_000),
    selectAll<{ revenue: number }>(db, 'attributions', { where: { journey_id: id, ...when('attributed_at') }, columns: 'revenue' }, 1000, 100_000),
    db.select<{ node_key: string; reached: number; waiting: number; moved_on: number; dropped: number; converted: number }>('v_journey_node_stats', { where: { journey_id: id }, limit: 1000 }),
  ])

  const byStatus = (s: string[]) => enrollments.filter((e) => s.includes(e.status)).length
  const dailyMap = new Map<string, { entered: number; exited: number; converted: number }>()
  const bump = (iso: string | null, k: 'entered' | 'exited' | 'converted') => {
    if (!iso) return
    const d = dayOf(iso)
    const cur = dailyMap.get(d) ?? { entered: 0, exited: 0, converted: 0 }
    cur[k]++
    dailyMap.set(d, cur)
  }
  const reasons = new Map<string, number>()
  for (const e of enrollments) {
    bump(e.entered_at, 'entered'); bump(e.exited_at, 'exited'); bump(e.converted_at, 'converted')
    if (e.exit_reason) reasons.set(e.exit_reason, (reasons.get(e.exit_reason) ?? 0) + 1)
  }

  const nodes: Record<string, NodeCounts> = {}
  for (const s of nodeStats) nodes[s.node_key] = { ...zeroNode(), reached: num(s.reached), waiting: num(s.waiting), moved: num(s.moved_on), dropped: num(s.dropped), converted: num(s.converted) }
  let sent = 0, delivered = 0, clicked = 0, cost = 0
  for (const m of messages) {
    const sentOk = !!m.sent_at
    const deliveredOk = !!m.delivered_at || !!m.read_at
    if (sentOk) sent++
    if (deliveredOk) delivered++
    if (m.clicked_at) clicked++
    cost += num(m.cost)
    if (m.journey_node_key) {
      const n = (nodes[m.journey_node_key] ??= zeroNode())
      if (sentOk) n.sent++
      if (deliveredOk) n.delivered++
      if (m.clicked_at) n.clicked++
    }
  }
  const entered = enrollments.length
  const converted = enrollments.filter((e) => e.converted_at).length
  return ok({
    journeyId: id, status: row.status,
    totals: {
      entered, active: byStatus(['active', 'waiting']), completed: byStatus(['completed']), exited: byStatus(['exited']), failed: byStatus(['failed']), converted,
      sent, delivered, clicked, revenue: attributions.reduce((a, r) => a + num(r.revenue), 0), cost: Math.round(cost * 100) / 100, ctr: pct(clicked, sent), cvr: pct(converted, entered),
    },
    daily: [...dailyMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, d]) => ({ day, ...d, rate: pct(d.converted, d.entered) ?? 0 })),
    nodes,
    exitReasons: [...reasons.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
  })
}
