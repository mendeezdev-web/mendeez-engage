// Audience admin logic: profiles (list, detail, create, update, consent, merge, CSV import) and segments (CRUD, live preview, refresh).
// Everything reads and writes the database; the screens call it through /api/admin/profiles/** and /api/admin/segments/**.
// Identity matching, merging, consent and the segment engine are reused from src/server/core and src/server/jobs.
import { z } from 'zod'
import { DbError, isUniqueViolation, one, selectAll, type Db, type Where } from '../db/rest'
import { mergeCustomers, resolveCustomer } from '../core/identity'
import { recordConsent } from '../core/consent'
import { findDuplicates, parseRows, runImport, type Mapping } from '../core/uploads'
import { previewSegment, refreshSegment } from '../jobs/segments'
import { formatPkPhone, normalizeEmail, normalizePkPhone } from '../lib/phone'
import type { Env } from '../types'
import { fromStoredRules, referencedSegmentIds, storedRules, uiRulesSchema } from './audience-rules'
import type {
  ConsentChannel, ConsentState, ImportSummary, Lifecycle, MergeEntry, MsgChannel, ProfileDetail, ProfileList, ProfileRow, ProfileStats,
  ReceivedMessage, SegmentDto, SegmentPreview, TimelineEntry, UploadPreview, UploadRecord, UploadStatus,
} from './audience-types'

/** An expected failure with the HTTP status the route should answer with. */
export class AudienceError extends Error {
  constructor(public status: 400 | 403 | 404 | 409 | 422, message: string, public extra?: Record<string, unknown>) {
    super(message)
  }
}

const MSG_CHANNELS: MsgChannel[] = ['whatsapp', 'sms', 'email', 'push']
const ALL_CHANNELS: ConsentChannel[] = [...MSG_CHANNELS, 'popup']
const day = 86_400_000

// ================================================================= profiles: list
export const listQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  lifecycle: z.enum(['new', 'active', 'at-risk', 'lapsed']).optional(),
  city: z.string().trim().max(60).optional(),
  gender: z.enum(['male', 'female', 'other']).optional(),
  language: z.enum(['English', 'Urdu']).optional(),
  consent: z.enum(['whatsapp', 'sms', 'email', 'push']).optional(),
  buyer: z.enum(['bought', 'never']).optional(),
  segment: z.guid().optional(),
  sort: z.enum(['name', 'totalOrders', 'totalSpent', 'lastOrder']).default('totalSpent'),
  dir: z.enum(['asc', 'desc']).default('desc'),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
})
export type ListQuery = z.infer<typeof listQuerySchema>
export const exportQuerySchema = listQuerySchema.extend({ limit: z.coerce.number().int().min(1).max(500).default(500) })

interface FactsRow {
  id: string; name: string | null; phone: string | null; email: string | null; city: string | null; gender: ProfileRow['gender']; language: 'English' | 'Urdu'
  lifecycle: Lifecycle; total_orders: number; total_spent: number; last_order_at: string | null
  consent_whatsapp: boolean; consent_sms: boolean; consent_email: boolean; consent_push: boolean
}

export const rowOf = (r: FactsRow): ProfileRow => ({
  id: r.id, name: r.name, phone: r.phone ? formatPkPhone(r.phone) : null, email: r.email, city: r.city, gender: r.gender, language: r.language,
  lifecycle: r.lifecycle, totalOrders: Number(r.total_orders ?? 0), totalSpent: Number(r.total_spent ?? 0), lastOrderAt: r.last_order_at,
  consent: { whatsapp: !!r.consent_whatsapp, sms: !!r.consent_sms, email: !!r.consent_email, push: !!r.consent_push },
})

const SORT_COL = { name: 'name', totalOrders: 'total_orders', totalSpent: 'total_spent', lastOrder: 'last_order_at' } as const
const COLUMNS = 'id,name,phone,email,city,gender,language,lifecycle,total_orders,total_spent,last_order_at,consent_whatsapp,consent_sms,consent_email,consent_push'
const SEARCH_CAP = 1000
const SEGMENT_CAP = 2000

/** Same ordering the database uses, for results merged in memory. Nulls last. */
function compareRows(a: ProfileRow, b: ProfileRow, sort: ListQuery['sort'], dir: ListQuery['dir']): number {
  const val = (r: ProfileRow) => (sort === 'name' ? r.name?.toLowerCase() ?? null : sort === 'totalOrders' ? r.totalOrders : sort === 'totalSpent' ? r.totalSpent : r.lastOrderAt)
  const x = val(a)
  const y = val(b)
  if (x === y) return a.id < b.id ? -1 : 1
  if (x === null) return 1
  if (y === null) return -1
  return (x < y ? -1 : 1) * (dir === 'asc' ? 1 : -1)
}

/** Filters shared by the list, the counts and the export. `q` is handled separately (it spans three columns). */
export function profileFilters(f: Pick<ListQuery, 'lifecycle' | 'city' | 'gender' | 'language' | 'consent' | 'buyer'>): Where {
  const w: Where = {}
  if (f.lifecycle) w.lifecycle = f.lifecycle
  if (f.city) w.city = { like: f.city.replace(/[%*,()]/g, '') }
  if (f.gender) w.gender = f.gender
  if (f.language) w.language = f.language
  if (f.consent) w[`consent_${f.consent}`] = true
  if (f.buyer === 'bought') w.total_orders = { gt: 0 }
  if (f.buyer === 'never') w.total_orders = 0
  return w
}

/** Search text -> the three column conditions (name, email, phone digits). */
export function searchClauses(q: string): Array<[string, string]> {
  const term = q.replace(/[%*,()_]/g, ' ').trim()
  const out: Array<[string, string]> = []
  if (term) { out.push(['name', term], ['email', term]) }
  const digits = q.replace(/\D/g, '').replace(/^0+/, '').replace(/^92(?=3)/, '')
  if (digits.length >= 3) out.push(['phone', digits])
  return out
}

const matchesQ = (r: ProfileRow, q: string): boolean => {
  const t = q.toLowerCase()
  const d = q.replace(/\D/g, '').replace(/^0+/, '').replace(/^92(?=3)/, '')
  return (r.name ?? '').toLowerCase().includes(t) || (r.email ?? '').toLowerCase().includes(t) || (d.length >= 3 && (r.phone ?? '').replace(/\D/g, '').includes(d))
}

export async function listProfiles(db: Db, f: ListQuery): Promise<ProfileList> {
  const where = profileFilters(f)

  if (f.segment) {
    // members of one saved segment (capped), narrowed by the other filters in memory
    const members = await selectAll<{ customer_id: string }>(db, 'segment_members', { where: { segment_id: f.segment }, columns: 'customer_id', order: ['customer_id', 'asc'] }, 1000, SEGMENT_CAP + 1)
    const capped = members.length > SEGMENT_CAP
    const ids = members.slice(0, SEGMENT_CAP).map((m) => m.customer_id)
    let rows: ProfileRow[] = []
    for (let i = 0; i < ids.length; i += 100) {
      rows.push(...(await db.select<FactsRow>('customer_facts', { where: { ...where, id: { in: ids.slice(i, i + 100) } }, columns: COLUMNS })).map(rowOf))
    }
    if (f.q) rows = rows.filter((r) => matchesQ(r, f.q!))
    rows.sort((a, b) => compareRows(a, b, f.sort, f.dir))
    return { rows: rows.slice(f.offset, f.offset + f.limit), total: rows.length, limit: f.limit, offset: f.offset, capped }
  }

  const col = SORT_COL[f.sort]
  // PostgREST: a stable order (ties broken by id) with nulls last, so pages never repeat or skip a customer
  const order = [`${col}`, `${f.dir}.nullslast,id`] as unknown as [string, 'asc']
  const clauses = f.q ? searchClauses(f.q) : null
  if (clauses) {
    if (!clauses.length) return { rows: [], total: 0, limit: f.limit, offset: f.offset, capped: false }
    const seen = new Map<string, ProfileRow>()
    let capped = false
    for (const [column, term] of clauses) {
      const hits = await db.select<FactsRow>('customer_facts', { where: { ...where, [column]: { like: `%${term}%` } }, columns: COLUMNS, order, limit: SEARCH_CAP })
      if (hits.length >= SEARCH_CAP) capped = true
      for (const h of hits) seen.set(h.id, rowOf(h))
    }
    const rows = [...seen.values()].sort((a, b) => compareRows(a, b, f.sort, f.dir))
    return { rows: rows.slice(f.offset, f.offset + f.limit), total: rows.length, limit: f.limit, offset: f.offset, capped }
  }

  const [rows, total] = await Promise.all([
    db.select<FactsRow>('customer_facts', { where, columns: COLUMNS, order, limit: f.limit, offset: f.offset }),
    db.count('customer_facts', where),
  ])
  return { rows: rows.map(rowOf), total, limit: f.limit, offset: f.offset, capped: false }
}

export async function profileStats(db: Db): Promise<ProfileStats> {
  const [total, ordered, ...opted] = await Promise.all([
    db.count('customer_facts'),
    db.count('customer_facts', { total_orders: { gt: 0 } }),
    ...MSG_CHANNELS.map((c) => db.count('customer_facts', { [`consent_${c}`]: true })),
  ])
  return { total, ordered, optedIn: { whatsapp: opted[0]!, sms: opted[1]!, email: opted[2]!, push: opted[3]! } }
}

// ================================================================= profiles: detail
interface CustomerRecord {
  id: string; name: string | null; phone_e164: string | null; email: string | null; city: string | null; gender: ProfileRow['gender']; language: 'English' | 'Urdu'
  birthday: string | null; signup_at: string; total_orders: number; total_spent: number; aov: number; first_order_at: string | null; last_order_at: string | null
  online_orders: number; instore_orders: number; cod_orders: number; cod_delivered: number; cod_refused: number; cod_returned: number; cod_return_rate: number
  product_interest: Record<string, unknown>; last_engagement: Record<string, Record<string, string | undefined>>; last_site_visit_at: string | null
  rfm_r: number | null; rfm_f: number | null; rfm_m: number | null; lifecycle: Lifecycle; custom: Record<string, unknown>; merged_into: string | null; deleted_at: string | null
}

const topKeys = (m: unknown, n = 3): string[] =>
  Object.entries((m && typeof m === 'object' ? m : {}) as Record<string, unknown>).sort((a, b) => Number(b[1]) - Number(a[1])).slice(0, n).map(([k]) => k)

const rank = (s: string) => ['Queued', 'Sent', 'Delivered', 'Opened', 'Clicked', 'Replied'].indexOf(s)
interface MsgRow { id: string; channel: ConsentChannel; status: string; purpose_tag: string | null; campaign_id: string | null; journey_id: string | null; sent_at: string | null; queued_at: string | null; created_at: string; delivered_at: string | null; read_at: string | null; clicked_at: string | null; replied_at: string | null }

/** The furthest point a message reached, in the words the screens use. */
export function messageStatus(m: Pick<MsgRow, 'status' | 'sent_at' | 'delivered_at' | 'read_at' | 'clicked_at' | 'replied_at'>): string {
  if (m.replied_at) return 'Replied'
  if (m.clicked_at) return 'Clicked'
  if (m.read_at) return 'Opened'
  if (m.delivered_at) return 'Delivered'
  if (m.sent_at) return 'Sent'
  const s = m.status
  return s === 'failed' ? 'Failed' : s === 'suppressed' ? 'Suppressed' : s === 'skipped' ? 'Skipped' : s === 'cancelled' ? 'Cancelled' : 'Queued'
}

/** One line per campaign / journey and channel, keeping the furthest status and the first send time. */
export function summarizeMessages(rows: MsgRow[], names: { campaigns: Map<string, string>; journeys: Map<string, string> }): ReceivedMessage[] {
  const out = new Map<string, ReceivedMessage>()
  for (const m of rows) {
    const kind = m.campaign_id ? 'campaign' : m.journey_id ? 'journey' : null
    const ref = m.campaign_id ?? m.journey_id
    if (!kind || !ref) continue
    const key = `${ref}:${m.channel}`
    const status = messageStatus(m)
    const at = m.sent_at ?? m.queued_at ?? m.created_at
    const cur = out.get(key)
    if (!cur) out.set(key, { ref, name: (kind === 'campaign' ? names.campaigns : names.journeys).get(ref) ?? (kind === 'campaign' ? 'Campaign' : 'Journey'), kind, channel: m.channel, sentAt: at, status })
    else {
      if (rank(status) > rank(cur.status)) cur.status = status
      if (at && (!cur.sentAt || at < cur.sentAt)) cur.sentAt = at
    }
  }
  return [...out.values()].sort((a, b) => (b.sentAt ?? '').localeCompare(a.sentAt ?? ''))
}

function eventDetail(p: Record<string, unknown>): string | undefined {
  const pick = p.product ?? p.collection ?? (p.search_term ? `“${p.search_term}”${p.results !== undefined ? ` · ${p.results} results` : ''}` : null) ?? (p.page_type ? `${p.page_type} page${p.device ? ` · ${p.device}` : ''}` : null) ?? (p.source ? `Source: ${p.source}` : null)
  return pick ? String(pick) : undefined
}

export async function getProfileDetail(db: Db, id: string): Promise<ProfileDetail> {
  const c = await one<CustomerRecord>(db, 'customers', { id })
  if (!c) throw new AudienceError(404, 'Customer not found')

  const [consents, orders, events, messages, consentLog, merges, memberships, suggestions] = await Promise.all([
    db.select<{ channel: ConsentChannel; status: ConsentState; source: string | null; changed_at: string }>('consents', { where: { customer_id: id }, columns: 'channel,status,source,changed_at' }),
    db.select<{ id: string; order_number: string | null; total: number; payment_method: string; source: string; oms_stage: string; placed_at: string }>('orders', { where: { customer_id: id }, columns: 'id,order_number,total,payment_method,source,oms_stage,placed_at', order: ['placed_at', 'desc'], limit: 100 }),
    db.select<{ id: string; name: string; occurred_at: string; properties: Record<string, unknown> }>('events', { where: { customer_id: id }, columns: 'id,name,occurred_at,properties', order: ['occurred_at', 'desc'], limit: 150 }),
    db.select<MsgRow>('messages', { where: { customer_id: id, is_test: false }, columns: 'id,channel,status,purpose_tag,campaign_id,journey_id,sent_at,queued_at,created_at,delivered_at,read_at,clicked_at,replied_at', order: ['created_at', 'desc'], limit: 300 }),
    db.select<{ id: number; channel: ConsentChannel; status: ConsentState; source: string | null; at: string }>('consent_log', { where: { customer_id: id }, order: ['at', 'desc'], limit: 50 }),
    db.select<{ id: string; secondary_id: string; merged_by: string | null; reason: string | null; snapshot: { profile?: { name?: string | null; phone_e164?: string | null; email?: string | null } }; merged_at: string }>('customer_merges', { where: { primary_id: id }, order: ['merged_at', 'desc'], limit: 50 }),
    db.select<{ segment_id: string }>('segment_members', { where: { customer_id: id }, columns: 'segment_id', limit: 200 }),
    db.select<{ customer_a: string; customer_b: string }>('merge_suggestions', { where: { status: 'open' }, columns: 'customer_a,customer_b', limit: 1000 }).then((rows) => rows.filter((r) => r.customer_a === id || r.customer_b === id)),
  ])

  const campaignIds = [...new Set(messages.map((m) => m.campaign_id).filter((x): x is string => !!x))]
  const journeyIds = [...new Set(messages.map((m) => m.journey_id).filter((x): x is string => !!x))]
  const segIds = memberships.map((m) => m.segment_id)
  const dupIds = suggestions.map((s) => (s.customer_a === id ? s.customer_b : s.customer_a))
  const [campaigns, journeys, segs, dups, intoRow] = await Promise.all([
    campaignIds.length ? db.select<{ id: string; name: string }>('campaigns', { where: { id: { in: campaignIds } }, columns: 'id,name' }) : [],
    journeyIds.length ? db.select<{ id: string; name: string }>('journeys', { where: { id: { in: journeyIds } }, columns: 'id,name' }) : [],
    segIds.length ? db.select<{ id: string; name: string; description: string | null; is_prebuilt: boolean }>('segments', { where: { id: { in: segIds } }, columns: 'id,name,description,is_prebuilt', order: ['name', 'asc'] }) : [],
    dupIds.length ? db.select<FactsRow>('customer_facts', { where: { id: { in: dupIds } }, columns: COLUMNS }) : [],
    c.merged_into ? one<{ name: string | null }>(db, 'customers', { id: c.merged_into }) : null,
  ])
  const names = { campaigns: new Map(campaigns.map((x) => [x.id, x.name])), journeys: new Map(journeys.map((x) => [x.id, x.name])) }

  const timeline: TimelineEntry[] = []
  for (const o of orders) {
    timeline.push({ id: `o-${o.id}`, at: o.placed_at, kind: 'order', title: `Order #${o.order_number ?? o.id.slice(0, 8)} placed`, detail: `Rs ${Number(o.total).toLocaleString('en-PK')} · ${o.payment_method === 'cod' ? 'COD' : 'Prepaid'} · ${o.source === 'online' ? 'Online' : 'Outlet'} · ${o.oms_stage}` })
  }
  for (const e of events) {
    if (e.name.startsWith('Message ') || e.name === 'Complete Order' || e.name === 'Order Stage Changed') continue // orders and messages are listed from their own tables
    timeline.push({ id: `e-${e.id}`, at: e.occurred_at, kind: 'event', title: e.name, detail: eventDetail(e.properties ?? {}) })
  }
  for (const m of messages) {
    const label = (m.campaign_id && names.campaigns.get(m.campaign_id)) || (m.journey_id && names.journeys.get(m.journey_id)) || m.purpose_tag || 'Message'
    timeline.push({ id: `m-${m.id}`, at: m.sent_at ?? m.queued_at ?? m.created_at, kind: 'message', title: `${label} · ${messageStatus(m)}`, detail: m.campaign_id ? 'Campaign' : m.journey_id ? 'Journey' : 'Automated message', channel: m.channel })
  }
  for (const l of consentLog) {
    timeline.push({ id: `c-${l.id}`, at: l.at, kind: 'event', title: `Consent: ${l.channel} ${l.status.replace('_', ' ')}`, detail: l.source ? `Source: ${l.source}` : undefined })
  }
  timeline.sort((a, b) => b.at.localeCompare(a.at))

  const byChannel = new Map(consents.map((x) => [x.channel, x]))
  const eng = c.last_engagement ?? {}
  const interest = (c.product_interest ?? {}) as Record<string, unknown>
  const customRaw = (c.custom ?? {}) as Record<string, unknown>

  return {
    profile: {
      id: c.id, name: c.name, phone: c.phone_e164 ? formatPkPhone(c.phone_e164) : null, email: c.email, city: c.city, gender: c.gender, language: c.language,
      birthday: c.birthday, signupAt: c.signup_at, totalOrders: Number(c.total_orders), totalSpent: Number(c.total_spent), aov: Number(c.aov),
      firstOrderAt: c.first_order_at, lastOrderAt: c.last_order_at, onlineOrders: c.online_orders, instoreOrders: c.instore_orders,
      codOrders: c.cod_orders, codDelivered: c.cod_delivered, codRefused: c.cod_refused, codReturned: c.cod_returned, codReturnRate: Number(c.cod_return_rate),
      interest: { categories: topKeys(interest.categories), sizes: topKeys(interest.sizes), colors: topKeys(interest.colors) },
      engagement: Object.fromEntries(MSG_CHANNELS.map((ch) => [ch, { openedAt: eng[ch]?.opened_at ?? null, clickedAt: eng[ch]?.clicked_at ?? null, repliedAt: eng[ch]?.replied_at ?? null }])),
      lastSiteVisitAt: c.last_site_visit_at,
      rfm: c.rfm_r && c.rfm_f && c.rfm_m ? { r: c.rfm_r, f: c.rfm_f, m: c.rfm_m } : null,
      lifecycle: c.lifecycle, custom: Object.fromEntries(Object.entries(customRaw).map(([k, v]) => [k, v == null ? '' : String(v)])), mergedInto: c.merged_into,
    },
    consent: ALL_CHANNELS.map((ch) => ({ channel: ch, status: byChannel.get(ch)?.status ?? 'unknown', source: byChannel.get(ch)?.source ?? null, changedAt: byChannel.get(ch)?.changed_at ?? null })),
    timeline: timeline.slice(0, 200),
    received: summarizeMessages(messages, names),
    segments: segs.map((s) => ({ id: s.id, name: s.name, description: s.description ?? '', prebuilt: s.is_prebuilt })),
    merges: merges.map((m): MergeEntry => ({ id: m.id, secondaryId: m.secondary_id, secondaryName: m.snapshot?.profile?.name ?? null, secondaryPhone: m.snapshot?.profile?.phone_e164 ? formatPkPhone(m.snapshot.profile.phone_e164) : null, secondaryEmail: m.snapshot?.profile?.email ?? null, mergedAt: m.merged_at, reason: m.reason, mergedBy: m.merged_by })),
    duplicates: dups.map(rowOf),
    mergedIntoName: intoRow?.name ?? null,
  }
}

// ================================================================= profiles: create / update / consent / delete
const text = (max: number) => z.string().trim().max(max)
const customMap = z.record(z.string().trim().min(1).max(60), z.string().trim().max(200)).refine((m) => Object.keys(m).length <= 50, 'at most 50 custom fields')
export const createProfileSchema = z.object({
  name: text(120).optional(),
  phone: text(40).optional(),
  email: text(200).optional(),
  city: text(60).optional(),
  gender: z.enum(['male', 'female', 'other']).optional(),
  language: z.enum(['English', 'Urdu']).optional(),
  birthday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  custom: customMap.optional(),
})
export const updateProfileSchema = z.object({
  name: text(120).nullable().optional(),
  phone: text(40).nullable().optional(),
  email: text(200).nullable().optional(),
  city: text(60).nullable().optional(),
  gender: z.enum(['male', 'female', 'other']).nullable().optional(),
  language: z.enum(['English', 'Urdu']).optional(),
  birthday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  custom: customMap.optional(),
}).refine((p) => Object.keys(p).length > 0, 'nothing to change')

export async function createProfile(db: Db, input: z.infer<typeof createProfileSchema>): Promise<{ id: string }> {
  if (input.phone && !normalizePkPhone(input.phone)) throw new AudienceError(422, 'That is not a valid Pakistani mobile number (expected +92 3xx xxxxxxx).')
  if (input.email && !normalizeEmail(input.email)) throw new AudienceError(422, 'That is not a valid email address.')
  if (!input.phone && !input.email) throw new AudienceError(422, 'A profile needs a phone number or an email.')
  const ident = { phone: input.phone, email: input.email, source: 'dashboard' }
  const existing = await resolveCustomer(db, ident, { create: false, untrusted: true }) // match only: never modifies the profile it finds
  if (existing) throw new AudienceError(409, 'A customer with this phone or email already exists.', { existingId: existing.customer.id })
  const res = await resolveCustomer(db, { ...ident, name: input.name || null, city: input.city || null, gender: input.gender ?? null, language: input.language ?? 'English', birthday: input.birthday ?? null, custom: input.custom ?? {} })
  if (!res) throw new AudienceError(422, 'Could not create the profile.')
  return { id: res.customer.id }
}

export async function updateProfile(db: Db, id: string, input: z.infer<typeof updateProfileSchema>): Promise<void> {
  const cur = await one<CustomerRecord>(db, 'customers', { id })
  if (!cur || cur.merged_into || cur.deleted_at) throw new AudienceError(404, 'Customer not found')
  const patch: Record<string, unknown> = {}
  for (const k of ['name', 'city', 'gender', 'language', 'birthday'] as const) if (input[k] !== undefined) patch[k] = input[k] === '' ? null : input[k]
  if (input.custom !== undefined) patch.custom = input.custom

  const identities: Array<['phone' | 'email', string]> = []
  if (input.phone !== undefined) {
    const p = input.phone ? normalizePkPhone(input.phone) : null
    if (input.phone && !p) throw new AudienceError(422, 'That is not a valid Pakistani mobile number (expected +92 3xx xxxxxxx).')
    patch.phone_e164 = p
    if (p) identities.push(['phone', p])
  }
  if (input.email !== undefined) {
    const e = input.email ? normalizeEmail(input.email) : null
    if (input.email && !e) throw new AudienceError(422, 'That is not a valid email address.')
    patch.email = e
    if (e) identities.push(['email', e])
  }
  for (const [type, value] of identities) {
    const owner = await one<{ customer_id: string }>(db, 'customer_identities', { type, value })
    if (owner && owner.customer_id !== id) throw new AudienceError(409, `Another customer already uses this ${type === 'phone' ? 'phone number' : 'email'}. Merge the two profiles instead.`, { existingId: owner.customer_id })
  }
  try {
    await db.update('customers', { id }, patch)
  } catch (e) {
    if (isUniqueViolation(e)) throw new AudienceError(409, 'Another customer already uses this phone number or email.')
    throw e
  }
  for (const [type, value] of identities) await db.insert('customer_identities', { customer_id: id, type, value, source: 'dashboard' }, { onConflict: 'type,value', ignoreDuplicates: true })
}

export const consentSchema = z.object({ channel: z.enum(['whatsapp', 'sms', 'email', 'push', 'popup']), status: z.enum(['opted_in', 'opted_out']) })
export async function setConsent(db: Db, id: string, input: z.infer<typeof consentSchema>): Promise<void> {
  const cur = await one<{ id: string; merged_into: string | null }>(db, 'customers', { id })
  if (!cur || cur.merged_into) throw new AudienceError(404, 'Customer not found')
  await recordConsent(db, id, input.channel, input.status, 'dashboard', { explicit: true, detail: { by: 'dashboard' } })
}

/** Removes a profile. Customers with history are only hidden (deleted_at), so orders and messages keep their reports. */
export async function deleteProfile(db: Db, id: string): Promise<{ removed: 'deleted' | 'hidden' }> {
  const cur = await one<{ id: string }>(db, 'customers', { id })
  if (!cur) throw new AudienceError(404, 'Customer not found')
  try {
    await db.delete('customers', { id })
    return { removed: 'deleted' }
  } catch (e) {
    if (!(e instanceof DbError) || (e.code !== '23503' && e.status !== 409)) throw e
    await db.update('customers', { id }, { deleted_at: new Date().toISOString() })
    return { removed: 'hidden' }
  }
}

// ================================================================= merge
export const mergeSchema = z.object({
  secondaryId: z.guid(),
  reason: text(300).optional(),
  /** which side's value to keep when the two profiles differ (default: this profile's, else the duplicate's) */
  keep: z.object({ name: z.enum(['primary', 'secondary']), phone: z.enum(['primary', 'secondary']), email: z.enum(['primary', 'secondary']), city: z.enum(['primary', 'secondary']) }).partial().optional(),
})
export async function mergeProfiles(db: Db, primaryId: string, input: z.infer<typeof mergeSchema>, userId: string | null): Promise<void> {
  if (primaryId === input.secondaryId) throw new AudienceError(422, 'Pick a different profile to merge.')
  const [a, b] = await Promise.all([one<CustomerRecord>(db, 'customers', { id: primaryId }), one<CustomerRecord>(db, 'customers', { id: input.secondaryId })])
  if (!a || a.merged_into || a.deleted_at) throw new AudienceError(404, 'This profile is not available to merge into.')
  if (!b || b.merged_into || b.deleted_at) throw new AudienceError(404, 'The duplicate was not found or is already merged.')
  await mergeCustomers(db, primaryId, input.secondaryId, userId, input.reason)
  // the SQL merge keeps the primary's values and fills blanks from the duplicate; apply the values the person chose to take from the duplicate
  const patch: Record<string, unknown> = {}
  const take = (k: 'name' | 'phone' | 'email' | 'city', col: 'name' | 'phone_e164' | 'email' | 'city') => { if (input.keep?.[k] === 'secondary' && b[col] && a[col] !== b[col]) patch[col] = b[col] }
  take('name', 'name'); take('phone', 'phone_e164'); take('email', 'email'); take('city', 'city')
  if (Object.keys(patch).length) await db.update('customers', { id: primaryId }, patch)
}

// ================================================================= segments
interface SegmentRecord { id: string; name: string; description: string | null; kind: string; rules: unknown; size: number; reach: Partial<Record<MsgChannel, number>> | null; is_prebuilt: boolean; last_refreshed_at: string | null; updated_at: string }
const emptyReach = () => ({ whatsapp: 0, sms: 0, email: 0, push: 0 })

/** Up to six values, about one a month, from the daily size history (oldest first). Fewer than two points means no trend yet. */
export function monthlyTrend(history: Array<{ day: string; size: number }>, now = new Date()): number[] {
  const sorted = [...history].sort((a, b) => a.day.localeCompare(b.day))
  const out: number[] = []
  for (let k = 5; k >= 0; k--) {
    const cutoff = new Date(now.getTime() - k * 30 * day).toISOString().slice(0, 10)
    const hit = [...sorted].reverse().find((h) => h.day <= cutoff)
    if (hit) out.push(hit.size)
  }
  return out.length >= 2 ? out : []
}

const toDto = (s: SegmentRecord, trend: number[]): SegmentDto => ({
  id: s.id, name: s.name, description: s.description ?? '', prebuilt: s.is_prebuilt, rules: fromStoredRules(s.rules),
  size: s.size, reach: { ...emptyReach(), ...(s.reach ?? {}) }, trend, updatedAt: s.updated_at, lastRefreshedAt: s.last_refreshed_at,
})

export async function listSegments(db: Db): Promise<SegmentDto[]> {
  const segs = await db.select<SegmentRecord>('segments', { order: ['name', 'asc'], limit: 500 })
  if (!segs.length) return []
  const since = new Date(Date.now() - 190 * day).toISOString().slice(0, 10)
  const hist = await selectAll<{ segment_id: string; day: string; size: number }>(db, 'segment_size_history', { where: { segment_id: { in: segs.map((s) => s.id) }, day: { gte: since } }, columns: 'segment_id,day,size' }, 1000, 50_000)
  const by = new Map<string, Array<{ day: string; size: number }>>()
  for (const h of hist) (by.get(h.segment_id) ?? by.set(h.segment_id, []).get(h.segment_id)!).push(h)
  return segs.map((s) => toDto(s, monthlyTrend(by.get(s.id) ?? [])))
}

export async function getSegment(db: Db, id: string): Promise<SegmentDto> {
  const s = await one<SegmentRecord>(db, 'segments', { id })
  if (!s) throw new AudienceError(404, 'Segment not found')
  const hist = await db.select<{ day: string; size: number }>('segment_size_history', { where: { segment_id: id, day: { gte: new Date(Date.now() - 190 * day).toISOString().slice(0, 10) } }, columns: 'day,size', limit: 400 })
  return toDto(s, monthlyTrend(hist))
}

export const segmentSchema = z.object({
  name: z.string().trim().min(1, 'give the segment a name').max(80),
  description: z.string().trim().max(400).default(''),
  rules: uiRulesSchema,
  aiPrompt: z.string().trim().max(500).optional(),
})
export type SegmentInput = z.infer<typeof segmentSchema>

async function checkSegmentRules(db: Db, input: SegmentInput, selfId: string | null): Promise<void> {
  const all = await db.select<{ id: string; name: string; rules: unknown }>('segments', { columns: 'id,name,rules', limit: 1000 })
  if (all.some((s) => s.id !== selfId && s.name.toLowerCase() === input.name.toLowerCase())) throw new AudienceError(409, `A segment named “${input.name}” already exists.`)
  const refs = input.rules.flatMap((r) => (r.type === 'segment' ? [r.segmentId] : []))
  if (selfId && refs.includes(selfId)) throw new AudienceError(422, 'A segment cannot include itself.')
  // a chain of "In segment" rules that comes back to this segment would never settle
  if (selfId) {
    const byId = new Map(all.map((s) => [s.id, s]))
    const seen = new Set<string>()
    const stack = [...refs]
    while (stack.length) {
      const next = stack.pop()!
      if (next === selfId) throw new AudienceError(422, 'These rules would make the segment depend on itself.')
      if (seen.has(next)) continue
      seen.add(next)
      stack.push(...referencedSegmentIds(byId.get(next)?.rules))
    }
  }
  for (const ref of refs) if (!all.some((s) => s.id === ref)) throw new AudienceError(422, 'A segment used in these rules no longer exists.')
}

/** Count members and reach now (bounded; the nightly job continues what a request cannot finish). */
async function refreshNow(env: Env, db: Db, id: string): Promise<void> {
  try {
    await db.delete('sync_state', { key: `seg_refresh:${id}` })
    await refreshSegment(env, db, id, 40)
  } catch (e) {
    console.error('[audience] segment refresh failed', e instanceof DbError ? e.message : 'error')
  }
}

export async function createSegment(env: Env, db: Db, input: SegmentInput, userId: string | null): Promise<SegmentDto> {
  await checkSegmentRules(db, input, null)
  const rules = storedRules(input.rules) // throws RuleError for rules the engine cannot evaluate (the route answers 422)
  const [row] = await db.insert<SegmentRecord>('segments', { name: input.name, description: input.description, kind: 'dynamic', rules, created_by: userId, ai_generated: !!input.aiPrompt, ai_prompt: input.aiPrompt ?? null })
  await refreshNow(env, db, row!.id)
  return getSegment(db, row!.id)
}

export async function updateSegment(env: Env, db: Db, id: string, input: SegmentInput): Promise<SegmentDto> {
  const cur = await one<SegmentRecord>(db, 'segments', { id })
  if (!cur) throw new AudienceError(404, 'Segment not found')
  if (cur.is_prebuilt) throw new AudienceError(403, 'Ready-made segments cannot be changed. Save a copy instead.')
  await checkSegmentRules(db, input, id)
  await db.update('segments', { id }, { name: input.name, description: input.description, rules: storedRules(input.rules) })
  await refreshNow(env, db, id)
  return getSegment(db, id)
}

export async function refreshSegmentNow(env: Env, db: Db, id: string): Promise<SegmentDto> {
  if (!(await one(db, 'segments', { id }))) throw new AudienceError(404, 'Segment not found')
  await refreshNow(env, db, id)
  return getSegment(db, id)
}

export async function deleteSegment(db: Db, id: string): Promise<{ name: string }> {
  const cur = await one<SegmentRecord>(db, 'segments', { id })
  if (!cur) throw new AudienceError(404, 'Segment not found')
  if (cur.is_prebuilt) throw new AudienceError(403, 'Ready-made segments cannot be deleted.')
  const others = await db.select<{ id: string; name: string; rules: unknown }>('segments', { where: { id: { neq: id } }, columns: 'id,name,rules', limit: 1000 })
  const users = others.filter((s) => referencedSegmentIds(s.rules).includes(id))
  if (users.length) throw new AudienceError(409, `Used in the rules of ${users.map((s) => `“${s.name}”`).join(', ')}. Remove it from those segments first.`)
  try {
    await db.delete('segments', { id })
  } catch (e) {
    if (e instanceof DbError && (e.code === '23503' || e.status === 409)) throw new AudienceError(409, 'A campaign or journey uses this segment. Change its audience first.')
    throw e
  }
  return { name: cur.name }
}

export const previewSchema = z.object({ rules: uiRulesSchema })
/** Live count and reach for rules that are not saved yet (the builder's "reachable audience"). */
export async function previewRules(db: Db, input: z.infer<typeof previewSchema>): Promise<SegmentPreview> {
  const group = storedRules(input.rules)
  const [p, profiles] = await Promise.all([previewSegment(db, group, { maxBatches: 30 }), db.count('customer_facts')])
  return { size: p.size, scanned: p.total, profiles, reach: p.reach, complete: p.complete }
}

export async function segmentMembers(db: Db, id: string, limit: number, offset: number): Promise<ProfileList> {
  if (!(await one(db, 'segments', { id }))) throw new AudienceError(404, 'Segment not found')
  const [page, total] = await Promise.all([
    db.select<{ customer_id: string }>('segment_members', { where: { segment_id: id }, columns: 'customer_id', order: ['customer_id', 'asc'], limit, offset }),
    db.count('segment_members', { segment_id: id }),
  ])
  const ids = page.map((m) => m.customer_id)
  const facts = ids.length ? await db.select<FactsRow>('customer_facts', { where: { id: { in: ids } }, columns: COLUMNS }) : []
  const byId = new Map(facts.map((f) => [f.id, f]))
  return { rows: ids.flatMap((i) => (byId.has(i) ? [rowOf(byId.get(i)!)] : [])), total, limit, offset, capped: false }
}

// ================================================================= CSV import
const FIELD = z.union([z.enum(['name', 'phone', 'email', 'city', 'gender', 'language', 'birthday', 'signup_at', 'shopify_id', 'ignore']), z.string().regex(/^custom\.[^.\s][^.]{0,59}$/)])
export const importCommon = z.object({
  mapping: z.record(z.string().max(200), FIELD),
  existing: z.enum(['update', 'skip']).default('update'),
})
export const previewImportSchema = importCommon.extend({ rows: z.array(z.record(z.string().max(200), z.string().max(500))).min(1).max(20_000) })
export const importChunkSchema = importCommon.extend({
  rows: z.array(z.record(z.string().max(200), z.string().max(500))).min(1).max(50),
  /** original line number (1 = header) of each row, so error rows point at the right line of the file */
  lines: z.array(z.number().int().min(2)).max(50),
  fileName: z.string().trim().min(1).max(200),
  source: z.string().trim().min(1, 'record where these contacts opted in').max(200),
  consent: z.object({ whatsapp: z.boolean(), sms: z.boolean(), email: z.boolean(), push: z.boolean(), popup: z.boolean().default(false) }),
  uploadId: z.guid().optional(),
  /** only read on the first chunk: what the preview already set aside */
  initial: z.object({ total: z.number().int().min(0), skipped: z.number().int().min(0), duplicates: z.number().int().min(0), errors: z.number().int().min(0) }).optional(),
  last: z.boolean().default(false),
}).refine((b) => b.lines.length === b.rows.length, { message: 'lines must match rows', path: ['lines'] })

async function existingIdentities(db: Db, type: 'phone' | 'email' | 'shopify_id', values: string[]): Promise<Set<string>> {
  const out = new Set<string>()
  const uniq = [...new Set(values)]
  for (let i = 0; i < uniq.length; i += 100) {
    for (const r of await db.select<{ value: string }>('customer_identities', { where: { type, value: { in: uniq.slice(i, i + 100) } }, columns: 'value' })) out.add(r.value)
  }
  return out
}

/** Dry run: every row classified (new / updated / skipped / duplicate / error) without writing anything. Uses a few bulk lookups, not one per row. */
export async function previewImport(db: Db, input: z.infer<typeof previewImportSchema>): Promise<UploadPreview> {
  const { ok, errors } = parseRows(input.rows, input.mapping as Mapping)
  const { unique, duplicates } = findDuplicates(ok)
  const [phones, emails, shopify] = await Promise.all([
    existingIdentities(db, 'phone', unique.flatMap((r) => (r.profile.phone ? [r.profile.phone] : []))),
    existingIdentities(db, 'email', unique.flatMap((r) => (r.profile.email ? [r.profile.email] : []))),
    existingIdentities(db, 'shopify_id', unique.flatMap((r) => (r.profile.shopifyId ? [r.profile.shopifyId] : []))),
  ])
  const summary: ImportSummary = { new: 0, updated: 0, skipped: 0, duplicates: duplicates.length, errors: errors.length }
  const lines: UploadPreview['lines'] = errors.map((e) => ({ line: e.line, status: 'error' as UploadStatus, error: e.error }))
  for (const d of duplicates) lines.push({ line: d.line, status: 'duplicate', error: 'The same phone number or email appears earlier in this file' })
  for (const r of unique) {
    const p = r.profile
    const exists = (!!p.phone && phones.has(p.phone)) || (!!p.email && emails.has(p.email)) || (!!p.shopifyId && shopify.has(p.shopifyId))
    const status: UploadStatus = exists ? (input.existing === 'update' ? 'updated' : 'skipped') : 'new'
    summary[status === 'new' ? 'new' : status]++
    lines.push({ line: r.line, status })
  }
  lines.sort((a, b) => a.line - b.line)
  return { summary, lines }
}

const sumOf = (s: unknown): ImportSummary & { total: number; actor?: string } => {
  const x = (s ?? {}) as Partial<ImportSummary & { total: number; actor: string }>
  return { new: x.new ?? 0, updated: x.updated ?? 0, skipped: x.skipped ?? 0, duplicates: x.duplicates ?? 0, errors: x.errors ?? 0, total: x.total ?? 0, actor: x.actor }
}

/** Imports one chunk of rows (the browser sends the file in small chunks so no request runs for minutes). The first chunk opens the upload record, the last closes it. */
export async function importChunk(db: Db, input: z.infer<typeof importChunkSchema>, actor: { id: string | null; email: string }): Promise<{ uploadId: string; summary: ImportSummary; errors: Array<{ line: number; error: string }>; done: boolean }> {
  let uploadId = input.uploadId
  let total = sumOf(null)
  if (!uploadId) {
    const init = input.initial ?? { total: input.rows.length, skipped: 0, duplicates: 0, errors: 0 }
    total = { ...sumOf(null), skipped: init.skipped, duplicates: init.duplicates, errors: init.errors, total: init.total, actor: actor.email }
    const [row] = await db.insert<{ id: string }>('uploads', { file_name: input.fileName, uploaded_by: actor.id, status: 'importing', mapping: input.mapping, existing_mode: input.existing, consent: Object.fromEntries(Object.entries(input.consent).map(([c, on]) => [c, on ? 'opted_in' : 'unknown'])), source: input.source, summary: total })
    uploadId = row!.id
    const keys = [...new Set(Object.values(input.mapping).filter((v) => v.startsWith('custom.')).map((v) => v.slice(7)))]
    if (keys.length) await db.insert('custom_field_defs', keys.map((key) => ({ key, label: key })), { onConflict: 'key', ignoreDuplicates: true })
  } else {
    const rec = await one<{ id: string; status: string; summary: unknown }>(db, 'uploads', { id: uploadId })
    if (!rec || rec.status !== 'importing') throw new AudienceError(404, 'This upload is not in progress.')
    total = sumOf(rec.summary)
  }

  const consent = Object.fromEntries(Object.entries(input.consent).filter(([, on]) => on).map(([c]) => [c, 'opted_in' as const]))
  const r = await runImport(db, input.rows, input.mapping as Mapping, { existing: input.existing, consent, source: input.source })
  const errors = r.errors.map((e) => ({ line: input.lines[e.line - 2] ?? e.line, error: e.error }))
  total = { ...total, new: total.new + r.summary.new, updated: total.updated + r.summary.updated, skipped: total.skipped + r.summary.skipped, duplicates: total.duplicates + r.summary.duplicates, errors: total.errors + r.summary.errors }
  await db.update('uploads', { id: uploadId }, { summary: total, ...(input.last ? { status: 'completed', completed_at: new Date().toISOString() } : {}) })
  return { uploadId, summary: r.summary, errors, done: input.last }
}

export async function listUploads(db: Db): Promise<UploadRecord[]> {
  const rows = await db.select<{ id: string; file_name: string; status: string; source: string | null; summary: unknown; created_at: string }>('uploads', { order: ['created_at', 'desc'], limit: 50 })
  return rows.map((u) => {
    const s = sumOf(u.summary)
    const status: UploadRecord['status'] = u.status === 'importing' ? 'importing' : u.status === 'failed' ? 'failed' : s.errors > 0 ? 'completed with errors' : 'completed'
    return { id: u.id, file: u.file_name, by: s.actor ?? 'Team member', at: u.created_at, rows: s.total, created: s.new, updated: s.updated, skipped: s.skipped, errors: s.errors, source: u.source ?? '', status }
  })
}

/** Removes an import record from the history (the customers it created stay). Admin only; the removal is logged by the route. */
export async function deleteUpload(db: Db, id: string): Promise<{ file: string }> {
  const rec = await one<{ file_name: string }>(db, 'uploads', { id })
  if (!rec) throw new AudienceError(404, 'Upload not found')
  await db.delete('uploads', { id })
  return { file: rec.file_name }
}
