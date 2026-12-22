// Campaigns (admin API): database operations. The rows written here are exactly what the campaign engine consumes
// (src/server/jobs/campaigns.ts: runCampaignScheduler / expandCampaign / sendEventCampaigns, core/orders.ts attribution,
// livePopups): a released one-time campaign is status 'scheduled' with send_at; a periodic one has next_run_at; an event or
// pop-up campaign is 'active'. Nothing in this file sends a message or calls a provider.
import { one, selectAll, type Db } from '../db/rest'
import { cancelCampaign } from '../jobs/campaigns'
import { getSendingRules } from '../lib/settings'
import type { Channel } from '../types'
import {
  EDITABLE_STATUSES, STATUS_GROUPS, TYPE_TO_DB, TYPE_TO_UI, audienceFor, buildDaily, buildVersions, firstPeriodicRun, isUuid, mapAbTest, mapGoals, n0, planSchedule, releaseProblems,
  releaseStatus, resumeStatus, ruleChips, toStats, type CampaignStats, type StatsRow, type DayPoint, type DbStatus, type DbType, type Draft, type SaveBody, type SegmentInfo, type StatusGroup, type TemplateInfo, type UiType,
} from './campaigns'

export class CampaignError extends Error {
  constructor(public status: 400 | 404 | 409 | 422, message: string, public problems?: string[]) { super(message) }
}

export interface Actor { id: string | null; email: string; canRelease: boolean }

export interface CampaignRow {
  id: string; name: string; channel: Channel; type: DbType; status: DbStatus; segment_id: string | null; smart_send: boolean; goals: unknown[]
  schedule: Record<string, unknown> & { periodic?: import('../jobs/campaigns').PeriodicSchedule; label?: string }
  trigger_event: { event?: string; where?: Record<string, unknown> } | null; ab_test: Record<string, unknown> | null; fallback_sms: boolean
  approval: { required?: boolean; approved_by?: string | null; approved_by_email?: string; approved_at?: string; rejection?: { reason: string; by: string; at: string } }
  send_at: string | null; next_run_at: string | null; last_run_at: string | null; audience_size: number; ai_generated: boolean; ai_prompt: string | null
  created_by: string | null; published_at: string | null; paused_at: string | null; created_at: string; updated_at: string
}

/** What the list and the report header show (the wizard's own vocabulary: 'one-time', 'pending-approval'). */
export interface CampaignSummary {
  id: string; name: string; channel: Channel; type: UiType; status: string; sendAt: string | null; scheduleLabel: string; nextRunAt: string | null
  createdBy: string; createdAt: string; segmentId: string; audience: number
  sent: number; delivered: number; opened: number; clicked: number; conversions: number; revenue: number; cost: number
  rejectionReason?: string; approvedAt?: string
}

/** Pop-ups have no messages: their "sent / opened" are impressions, "clicked" is clicks and "conversions" are sign-ups (v_popup_stats). */
function withPopup(stats: CampaignStats, p: Record<string, unknown> | null | undefined): CampaignStats {
  if (!p) return stats
  const impressions = n0(p.impressions)
  return { ...stats, sent: impressions, delivered: impressions, opened: impressions, clicked: n0(p.clicks), conversions: n0(p.signups) }
}

const STEP_NAMES = ['segment', 'goals', 'content', 'schedule', 'review'] as const

const toIso = (v: string | null | undefined) => v ?? null

export function summarize(r: CampaignRow, stats: CampaignStats, createdBy: string): CampaignSummary {
  return {
    id: r.id, name: r.name, channel: r.channel, type: TYPE_TO_UI[r.type], status: r.status.replace(/_/g, '-'),
    sendAt: toIso(r.send_at), scheduleLabel: typeof r.schedule?.label === 'string' ? r.schedule.label : '', nextRunAt: toIso(r.next_run_at),
    createdBy, createdAt: r.created_at, segmentId: r.segment_id ?? '', audience: r.audience_size,
    sent: stats.sent, delivered: stats.delivered, opened: stats.opened, clicked: stats.clicked, conversions: stats.conversions, revenue: stats.revenue, cost: stats.cost,
    ...(r.approval?.rejection?.reason ? { rejectionReason: r.approval.rejection.reason } : {}),
    ...(r.approval?.approved_at ? { approvedAt: r.approval.approved_at } : {}),
  }
}

async function creators(db: Db, rows: CampaignRow[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const ids = [...new Set(rows.map((r) => r.created_by).filter((x): x is string => !!x))]
  const users = ids.length ? await db.select<{ id: string; name: string | null; email: string }>('app_users', { where: { id: { in: ids } }, columns: 'id,name,email' }) : []
  const byId = new Map(users.map((u) => [u.id, u.name || u.email]))
  const needLog = rows.filter((r) => !r.created_by || !byId.has(r.created_by)).map((r) => r.id)
  const log = needLog.length ? await db.select<{ entity_id: string; detail: { actor?: string } }>('activity_log', { where: { entity_type: 'campaign', action: 'create', entity_id: { in: needLog } }, columns: 'entity_id,detail' }) : []
  const actor = new Map(log.map((l) => [l.entity_id, l.detail?.actor]))
  for (const r of rows) out.set(r.id, (r.created_by ? byId.get(r.created_by) : undefined) ?? actor.get(r.id) ?? 'Unknown')
  return out
}

// ---------------------------------------------------------------- list
export interface ListParams { status?: string; channel?: Channel; q?: string; limit: number; offset: number }

function statusList(status: string | undefined): DbStatus[] | null {
  if (!status || status === 'all') return null
  if (status in STATUS_GROUPS) return [...STATUS_GROUPS[status as StatusGroup]]
  return status.split(',').map((s) => s.trim().replace(/-/g, '_')).filter(Boolean) as DbStatus[]
}

function listWhere(p: Pick<ListParams, 'channel' | 'q'>, statuses: DbStatus[] | null) {
  const q = p.q?.replace(/[%*_,()\\]/g, ' ').trim()
  return { ...(statuses ? { status: { in: statuses } } : {}), ...(p.channel ? { channel: p.channel } : {}), ...(q ? { name: { like: `%${q}%` } } : {}) }
}

export async function listCampaigns(db: Db, p: ListParams): Promise<{ campaigns: CampaignSummary[]; total: number; counts: Record<'all' | StatusGroup, number>; limit: number; offset: number }> {
  const where = listWhere(p, statusList(p.status))
  const [rows, total] = await Promise.all([
    db.select<CampaignRow>('campaigns', { where, order: ['created_at', 'desc'], limit: p.limit, offset: p.offset }),
    db.count('campaigns', where),
  ])
  const groups = Object.keys(STATUS_GROUPS) as StatusGroup[]
  const [all, ...grouped] = await Promise.all([db.count('campaigns', listWhere(p, null)), ...groups.map((g) => db.count('campaigns', listWhere(p, [...STATUS_GROUPS[g]])))])
  const counts = { all, ...Object.fromEntries(groups.map((g, i) => [g, grouped[i]])) } as Record<'all' | StatusGroup, number>

  const stats = rows.length ? await db.select<{ campaign_id: string } & Record<string, unknown>>('v_campaign_stats', { where: { campaign_id: { in: rows.map((r) => r.id) } } }) : []
  const statById = new Map(stats.map((s) => [s.campaign_id, s]))
  const popupIds = rows.filter((r) => r.channel === 'popup').map((r) => r.id)
  const popups = popupIds.length ? await db.select<{ campaign_id: string } & Record<string, unknown>>('v_popup_stats', { where: { campaign_id: { in: popupIds } } }) : []
  const popupById = new Map(popups.map((x) => [x.campaign_id, x]))
  const names = await creators(db, rows)
  return {
    campaigns: rows.map((r) => summarize(r, withPopup(toStats(statById.get(r.id) as StatsRow | undefined), popupById.get(r.id)), names.get(r.id) ?? 'Unknown')),
    total, counts, limit: p.limit, offset: p.offset,
  }
}

// ---------------------------------------------------------------- one campaign
async function getRow(db: Db, id: string): Promise<CampaignRow> {
  const r = await one<CampaignRow>(db, 'campaigns', { id })
  if (!r) throw new CampaignError(404, 'campaign not found')
  return r
}

export interface CampaignDetail { campaign: CampaignSummary; draft: Record<string, unknown>; saved: boolean[]; step: number; aiPrompt: string | null; status: string; editable: boolean }

export async function getCampaign(db: Db, id: string): Promise<CampaignDetail> {
  const r = await getRow(db, id)
  const [steps, stats, names, popup] = await Promise.all([
    db.select<{ step: string; data: Record<string, unknown>; saved_at: string | null }>('campaign_steps', { where: { campaign_id: id } }),
    one<Record<string, unknown>>(db, 'v_campaign_stats', { campaign_id: id }),
    creators(db, [r]),
    r.channel === 'popup' ? one<Record<string, unknown>>(db, 'v_popup_stats', { campaign_id: id }) : Promise.resolve(null),
  ])
  const by = new Map(steps.map((s) => [s.step, s]))
  const draft: Record<string, unknown> = { name: r.name, channel: r.channel, type: TYPE_TO_UI[r.type] }
  for (const k of ['segment', 'goals', 'content', 'schedule']) if (by.get(k) && Object.keys(by.get(k)!.data).length) draft[k] = by.get(k)!.data
  if (!draft.segment && r.segment_id) draft.segment = { segmentId: r.segment_id, smartSend: r.smart_send }
  const review = by.get('review')?.data as { step?: number } | undefined
  return {
    campaign: summarize(r, withPopup(toStats(stats), popup), names.get(r.id) ?? 'Unknown'), draft,
    saved: STEP_NAMES.map((n) => !!by.get(n)?.saved_at), step: Math.min(4, Math.max(0, Number(review?.step ?? 0))), aiPrompt: r.ai_prompt,
    status: r.status, editable: EDITABLE_STATUSES.includes(r.status),
  }
}

// ---------------------------------------------------------------- save a draft (create / update)
async function lookups(db: Db, d: Draft): Promise<{ segment: SegmentInfo | null; templates: Map<string, TemplateInfo> }> {
  const sid = d.segment.segmentId
  let segment: SegmentInfo | null = null
  if (sid) {
    if (!isUuid(sid)) throw new CampaignError(422, 'invalid request: segment.segmentId is not a segment of this workspace')
    segment = await one<SegmentInfo>(db, 'segments', { id: sid })
    if (!segment) throw new CampaignError(422, 'invalid request: the chosen segment does not exist')
  }
  const ids = [d.content.templateId, d.content.whatsapp?.templateId].filter(isUuid)
  const rows = ids.length ? await db.select<TemplateInfo>('templates', { where: { id: { in: [...new Set(ids)] } }, columns: 'id,channel,html,wa_status' }) : []
  return { segment, templates: new Map(rows.map((t) => [t.id, t])) }
}

function rowFromDraft(d: Draft, segment: SegmentInfo | null) {
  const plan = planSchedule(d)
  return {
    name: d.name, channel: d.channel, type: TYPE_TO_DB[d.type], segment_id: segment?.id ?? null, smart_send: d.segment.smartSend !== false,
    goals: mapGoals(d), schedule: { ...plan.schedule, label: plan.label }, trigger_event: plan.triggerEvent, ab_test: mapAbTest(d),
    fallback_sms: d.channel === 'whatsapp' && d.content.whatsapp?.smsFallback !== false,
    send_at: plan.sendAt, audience_size: audienceFor(segment, d.channel),
  }
}

async function writeChildren(db: Db, id: string, b: SaveBody, templates: Map<string, TemplateInfo>): Promise<void> {
  const d = b.draft
  const now = new Date().toISOString()
  const data = { segment: d.segment, goals: d.goals, content: d.content, schedule: d.schedule, review: { step: b.step } }
  await db.insert('campaign_steps', STEP_NAMES.map((step, i) => ({ campaign_id: id, step, data: data[step], saved_at: b.saved[i] ? now : null })), { onConflict: 'campaign_id,step' })
  const versions = buildVersions(d, templates)
  await db.insert('campaign_versions', versions.map((v) => ({ campaign_id: id, ...v })), { onConflict: 'campaign_id,label' })
  const stale = (await db.select<{ id: string; label: string }>('campaign_versions', { where: { campaign_id: id }, columns: 'id,label' })).filter((v) => !versions.some((x) => x.label === v.label))
  if (stale.length) await db.delete('campaign_versions', { id: { in: stale.map((v) => v.id) } })
}

export async function createCampaign(db: Db, actor: Actor, b: SaveBody): Promise<{ id: string }> {
  const { segment, templates } = await lookups(db, b.draft)
  const [row] = await db.insert<{ id: string }>('campaigns', {
    ...rowFromDraft(b.draft, segment), status: 'draft', approval: {}, created_by: actor.id, ai_generated: !!b.aiPrompt, ai_prompt: b.aiPrompt ?? null,
  })
  try {
    await writeChildren(db, row!.id, b, templates)
  } catch (e) {
    await db.delete('campaigns', { id: row!.id }).catch(() => undefined)
    throw e
  }
  return { id: row!.id }
}

/** Editing an unreleased campaign: it goes back to draft (approval and release are cleared) and must be published again. */
export async function updateCampaign(db: Db, id: string, b: SaveBody): Promise<void> {
  const cur = await getRow(db, id)
  if (!EDITABLE_STATUSES.includes(cur.status)) throw new CampaignError(409, `A ${cur.status.replace(/_/g, ' ')} campaign cannot be edited. Pause or cancel it first, or duplicate it.`)
  if (cur.channel !== b.draft.channel) throw new CampaignError(422, 'invalid request: the channel of a campaign cannot change')
  const { segment, templates } = await lookups(db, b.draft)
  const patch = { ...rowFromDraft(b.draft, segment), status: 'draft', approval: {}, published_at: null, next_run_at: null, ...(b.aiPrompt ? { ai_prompt: b.aiPrompt } : {}) }
  const done = await db.update('campaigns', { id, status: { in: [...EDITABLE_STATUSES] } }, patch)
  if (!done.length) throw new CampaignError(409, 'The campaign changed status while you were editing it. Reload and try again.')
  await writeChildren(db, id, b, templates)
}

// ---------------------------------------------------------------- release: publish / approve / reject
async function loadForRelease(db: Db, row: CampaignRow) {
  const [steps, versions, segment] = await Promise.all([
    db.select<{ step: string; saved_at: string | null }>('campaign_steps', { where: { campaign_id: row.id }, columns: 'step,saved_at' }),
    db.select<{ label: string; template_id: string | null; content: Record<string, unknown> }>('campaign_versions', { where: { campaign_id: row.id }, order: ['label', 'asc'] }),
    row.segment_id ? one<SegmentInfo>(db, 'segments', { id: row.segment_id }) : Promise.resolve(null),
  ])
  const tids = [...new Set(versions.map((v) => v.template_id).filter((x): x is string => !!x))]
  const tpls = tids.length ? await db.select<TemplateInfo>('templates', { where: { id: { in: tids } }, columns: 'id,channel,html,wa_status' }) : []
  return { steps, versions, segment, templates: new Map(tpls.map((t) => [t.id, t])) }
}

function nextRunPatch(row: CampaignRow, now: Date): Record<string, unknown> {
  const p = row.schedule?.periodic
  return row.type === 'periodic' && p ? { next_run_at: firstPeriodicRun(p, now)?.toISOString() ?? null } : {}
}

async function notifyApproval(db: Db, row: CampaignRow, audience: number, limit: number, byExecutive: boolean): Promise<void> {
  // in-app bell only: the engine's notify() would also email managers, which a dashboard action must not trigger implicitly
  await db.insert('notifications', {
    user_id: null, type: 'approval_needed', title: `Campaign "${row.name}" is waiting for approval`,
    body: byExecutive ? 'A draft from the marketing team needs a manager to approve it before it can send.' : `Audience ${audience.toLocaleString('en-US')} exceeds the approval limit of ${limit.toLocaleString('en-US')}.`,
    severity: 'warning', link: `/campaigns/${row.id}`,
  }).catch(() => undefined)
}

/** draft -> pending_approval | scheduled | active. Returns the problems (and does nothing) if the campaign is not ready. */
export async function publishCampaign(db: Db, actor: Actor, id: string): Promise<{ status: string; needsApproval: boolean; audience: number }> {
  const row = await getRow(db, id)
  if (row.status !== 'draft') throw new CampaignError(409, `Only a draft can be published (this campaign is ${row.status.replace(/_/g, ' ')}).`)
  const now = new Date()
  const ctx = await loadForRelease(db, row)
  const problems = releaseProblems(row, ctx.versions, ctx.steps, ctx.segment, ctx.templates, now)
  if (problems.length) throw new CampaignError(422, `This campaign is not ready: ${problems[0]}`, problems)
  const audience = audienceFor(ctx.segment, row.channel)
  const ui = await uiThreshold(db, id)
  const limit = Math.min((await getSendingRules(db)).approval_audience_threshold, ui ?? Infinity)
  const { status, needsApproval } = releaseStatus({ canRelease: actor.canRelease, audience, approvalLimit: limit, alreadyApproved: !!row.approval?.approved_at, type: row.type })
  const patch: Record<string, unknown> = {
    status, audience_size: audience, published_at: now.toISOString(), approval: { ...row.approval, required: needsApproval },
    ...(needsApproval ? {} : nextRunPatch(row, now)),
  }
  const done = await db.update('campaigns', { id, status: 'draft' }, patch)
  if (!done.length) throw new CampaignError(409, 'The campaign changed while it was being published. Reload and try again.')
  if (needsApproval) await notifyApproval(db, row, audience, limit, !actor.canRelease)
  return { status, needsApproval, audience }
}

async function uiThreshold(db: Db, id: string): Promise<number | null> {
  const s = await one<{ data: { approvalThreshold?: number } }>(db, 'campaign_steps', { campaign_id: id, step: 'schedule' })
  const n = Number(s?.data?.approvalThreshold)
  return Number.isFinite(n) && n >= 1 ? n : null
}

export async function approveCampaign(db: Db, actor: Actor, id: string): Promise<{ status: string }> {
  const row = await getRow(db, id)
  if (row.status !== 'pending_approval') throw new CampaignError(409, 'This campaign is not waiting for approval.')
  const now = new Date()
  const ctx = await loadForRelease(db, row)
  const problems = releaseProblems(row, ctx.versions, ctx.steps, ctx.segment, ctx.templates, now)
  if (problems.length) throw new CampaignError(422, `It cannot be approved as it stands: ${problems[0]} Reject it so the creator can fix it.`, problems)
  const status = row.type === 'event' ? 'active' : 'scheduled'
  const done = await db.update('campaigns', { id, status: 'pending_approval' }, {
    status, audience_size: audienceFor(ctx.segment, row.channel), ...nextRunPatch(row, now),
    approval: { ...row.approval, required: true, approved_by: actor.id, approved_by_email: actor.email, approved_at: now.toISOString(), rejection: undefined },
  })
  if (!done.length) throw new CampaignError(409, 'The campaign changed while it was being approved. Reload and try again.')
  return { status }
}

export async function rejectCampaign(db: Db, actor: Actor, id: string, reason: string): Promise<void> {
  const row = await getRow(db, id)
  if (row.status !== 'pending_approval') throw new CampaignError(409, 'This campaign is not waiting for approval.')
  const done = await db.update('campaigns', { id, status: 'pending_approval' }, { status: 'draft', published_at: null, approval: { required: true, rejection: { reason, by: actor.email, at: new Date().toISOString() } } })
  if (!done.length) throw new CampaignError(409, 'The campaign changed while it was being rejected. Reload and try again.')
}

// ---------------------------------------------------------------- run control
export async function pauseCampaign(db: Db, id: string): Promise<void> {
  const row = await getRow(db, id)
  const done = await db.update('campaigns', { id, status: { in: ['scheduled', 'active', 'sending'] } }, { status: 'paused', paused_at: new Date().toISOString() })
  if (!done.length) throw new CampaignError(409, `A ${row.status.replace(/_/g, ' ')} campaign cannot be paused.`)
}

export async function resumeCampaign(db: Db, id: string): Promise<{ status: string }> {
  const row = await getRow(db, id)
  if (row.status !== 'paused') throw new CampaignError(409, 'Only a paused campaign can be resumed.')
  const status = resumeStatus(row)
  const done = await db.update('campaigns', { id, status: 'paused' }, { status, paused_at: null })
  if (!done.length) throw new CampaignError(409, 'The campaign changed while it was being resumed. Reload and try again.')
  return { status }
}

/** Stops the campaign and cancels every message not yet sent (the engine's cancelCampaign). */
export async function stopCampaign(db: Db, id: string): Promise<void> {
  const row = await getRow(db, id)
  if (!['scheduled', 'active', 'sending', 'paused', 'pending_approval'].includes(row.status)) throw new CampaignError(409, `A ${row.status.replace(/_/g, ' ')} campaign cannot be cancelled.`)
  await cancelCampaign(db, id)
}

// ---------------------------------------------------------------- duplicate / delete
export async function duplicateCampaign(db: Db, actor: Actor, id: string): Promise<{ id: string; name: string }> {
  const src = await getRow(db, id)
  const name = `Copy of ${src.name}`.slice(0, 200)
  const [copy] = await db.insert<{ id: string }>('campaigns', {
    name, channel: src.channel, type: src.type, status: 'draft', segment_id: src.segment_id, smart_send: src.smart_send, goals: src.goals, schedule: src.schedule,
    trigger_event: src.trigger_event, ab_test: src.ab_test, fallback_sms: src.fallback_sms, approval: {}, send_at: src.send_at, audience_size: src.audience_size,
    ai_generated: src.ai_generated, ai_prompt: src.ai_prompt, created_by: actor.id,
  })
  try {
    const steps = await db.select<{ step: string; data: unknown; saved_at: string | null }>('campaign_steps', { where: { campaign_id: id } })
    if (steps.length) await db.insert('campaign_steps', steps.map((s) => ({ campaign_id: copy!.id, step: s.step, data: s.data, saved_at: s.saved_at })))
    const versions = await db.select<{ label: string; template_id: string | null; content: unknown; weight: number }>('campaign_versions', { where: { campaign_id: id } })
    if (versions.length) await db.insert('campaign_versions', versions.map((v) => ({ campaign_id: copy!.id, label: v.label, template_id: v.template_id, content: v.content, weight: v.weight, is_winner: false })))
  } catch (e) {
    await db.delete('campaigns', { id: copy!.id }).catch(() => undefined)
    throw e
  }
  return { id: copy!.id, name }
}

export async function deleteCampaign(db: Db, id: string): Promise<{ name: string }> {
  const row = await getRow(db, id)
  if (row.status !== 'draft') throw new CampaignError(409, 'Only a draft can be deleted. Cancel a running campaign instead.')
  await db.delete('campaigns', { id, status: 'draft' })
  return { name: row.name }
}

// ---------------------------------------------------------------- options for the wizard: segments + templates, read straight from their tables
export interface SegmentOption { id: string; name: string; description: string; rules: string[]; size: number; reach: { email: number; sms: number; whatsapp: number; push: number }; trend: number[]; updatedAt: string; prebuilt: boolean }
export interface TemplateOption {
  id: string; name: string; channel: Channel; folder: string; language: 'English' | 'Urdu'; status?: 'pending' | 'approved' | 'rejected'
  subject?: string; preview: string; updatedAt: string; variables: Array<{ key: string; field: string; fallback: string }>
}

export async function campaignOptions(db: Db): Promise<{ segments: SegmentOption[]; templates: TemplateOption[]; approvalThreshold: number }> {
  const [segs, tpls, rules] = await Promise.all([
    db.select<{ id: string; name: string; description: string | null; rules: unknown; size: number; reach: Record<string, number> | null; is_prebuilt: boolean; updated_at: string }>('segments', { order: ['name', 'asc'], limit: 500 }),
    db.select<{ id: string; name: string; channel: Channel; folder: string; language: 'English' | 'Urdu'; subject: string | null; preheader: string | null; body: string | null; variables: Array<{ key: string; field: string; fallback?: string }> | null; wa_status: 'pending' | 'approved' | 'rejected' | null; updated_at: string }>('templates', {
      where: { is_reusable_block: false }, columns: 'id,name,channel,folder,language,subject,preheader,body,variables,wa_status,updated_at', order: ['updated_at', 'desc'], limit: 500,
    }),
    getSendingRules(db),
  ])
  return {
    approvalThreshold: rules.approval_audience_threshold,
    segments: segs.map((s) => ({
      id: s.id, name: s.name, description: s.description ?? '', rules: ruleChips(s.rules), size: n0(s.size),
      reach: { email: n0(s.reach?.email), sms: n0(s.reach?.sms), whatsapp: n0(s.reach?.whatsapp), push: n0(s.reach?.push) }, trend: [], updatedAt: s.updated_at, prebuilt: s.is_prebuilt,
    })),
    templates: tpls.map((t) => ({
      id: t.id, name: t.name, channel: t.channel, folder: t.folder, language: t.language, ...(t.channel === 'whatsapp' && t.wa_status ? { status: t.wa_status } : {}),
      ...(t.subject ? { subject: t.subject } : {}), preview: t.body ?? t.preheader ?? t.subject ?? '', updatedAt: t.updated_at,
      variables: (t.variables ?? []).map((v) => ({ key: v.key, field: v.field, fallback: v.fallback ?? '' })),
    })),
  }
}

// ---------------------------------------------------------------- report
export interface CampaignReport {
  campaign: CampaignSummary
  stats: CampaignStats & { ctr: number | null; cvr: number | null; roas: number | null }
  popup: { impressions: number; closes: number; clicks: number; signups: number; signupRate: number | null } | null
  versions: Array<{ id: string; label: string; isWinner: boolean; sent: number; delivered: number; opened: number; clicked: number; conversions: number; revenue: number }>
  daily: DayPoint[]
  dailyTruncated: boolean
  abTest: Record<string, unknown> | null
}

const DAILY_ROW_CAP = 50_000

export async function campaignReport(db: Db, id: string): Promise<CampaignReport> {
  const row = await getRow(db, id)
  const [statRow, versionRows, popupRow, names] = await Promise.all([
    one<Record<string, unknown>>(db, 'v_campaign_stats', { campaign_id: id }),
    db.select<Record<string, unknown>>('v_ab_results', { where: { campaign_id: id }, order: ['label', 'asc'] }),
    row.channel === 'popup' ? one<Record<string, unknown>>(db, 'v_popup_stats', { campaign_id: id }) : Promise.resolve(null),
    creators(db, [row]),
  ])
  const stats = toStats(statRow)
  const messages = row.channel === 'popup' ? [] : await selectAll<{ sent_at: string | null; delivered_at: string | null; read_at: string | null; clicked_at: string | null }>(
    db, 'messages', { where: { campaign_id: id, is_test: false }, columns: 'sent_at,delivered_at,read_at,clicked_at', order: ['created_at', 'asc'] }, 1000, DAILY_ROW_CAP)
  const attributions = await selectAll<{ attributed_at: string; revenue: unknown }>(db, 'attributions', { where: { campaign_id: id }, columns: 'attributed_at,revenue' }, 1000, DAILY_ROW_CAP)
  const impressions = n0(popupRow?.impressions)
  return {
    campaign: summarize(row, withPopup(stats, popupRow), names.get(row.id) ?? 'Unknown'),
    stats: {
      ...stats,
      ctr: statRow?.ctr == null ? null : n0(statRow.ctr), cvr: statRow?.cvr == null ? null : n0(statRow.cvr), roas: statRow?.roas == null ? null : n0(statRow.roas),
    },
    popup: row.channel === 'popup' ? { impressions, closes: n0(popupRow?.closes), clicks: n0(popupRow?.clicks), signups: n0(popupRow?.signups), signupRate: impressions > 0 ? n0(popupRow?.signup_rate) : null } : null,
    versions: versionRows.map((v) => ({ id: String(v.version_id), label: String(v.label), isWinner: !!v.is_winner, sent: n0(v.sent), delivered: n0(v.delivered), opened: n0(v.opened), clicked: n0(v.clicked), conversions: n0(v.conversions), revenue: n0(v.revenue) })),
    daily: buildDaily(messages, attributions), dailyTruncated: messages.length >= DAILY_ROW_CAP, abTest: row.ab_test,
  }
}
