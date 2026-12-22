// Template library (dashboard): list / get / create / update / duplicate / delete, plus WhatsApp "submit for approval" and
// "refresh status" through the existing provider module. Framework-free (no `server-only`) so vitest can import it.
//
// Rules this module enforces:
//   * a WhatsApp template is only 'approved' / 'rejected' / 'pending' because Meta said so; a draft has wa_status = null
//   * submit / refresh need WA_BUSINESS_ACCOUNT_ID: without it the answer is 409 and the template stays a draft
//   * a template that is pending review is locked; an approved one only changes after an explicit `reopen`
// There is no template-versions table in the schema, so version history is the designers' client-side undo history.
import { z } from 'zod'
import { DbError, isUniqueViolation, selectAll, type Db } from '../db/rest'
import { listWhatsAppTemplates, submitWhatsAppTemplate, type WaTemplateStatus, type WaTemplateSubmit } from '../providers/whatsapp'
import { checkWhatsAppTemplate } from '../core/wacheck'
import type { Env } from '../types'

export const CHANNELS = ['whatsapp', 'sms', 'email', 'push', 'popup'] as const
export type TemplateChannel = (typeof CHANNELS)[number]
export type TemplateStatus = 'draft' | 'pending' | 'approved' | 'rejected'

const MAX_JSON = 4_000_000 // characters; designs may embed data-URL images
const jsonObject = z.record(z.string(), z.unknown()).refine((v) => JSON.stringify(v).length <= MAX_JSON, 'design is too large')
const text = (max: number) => z.string().max(max)

// ---------------------------------------------------------------- request schemas
const fields = {
  name: z.string().trim().min(1, 'name is required').max(120),
  folder: z.string().trim().min(1).max(60),
  language: z.enum(['English', 'Urdu']),
  subject: text(300).nullable(),
  preheader: text(300).nullable(),
  body: text(20_000).nullable(),
  design: jsonObject.nullable(),
  html: text(MAX_JSON).nullable(),
  header: jsonObject.nullable(),
  footer: text(300).nullable(),
  buttons: z.array(jsonObject).max(10),
  variables: z.array(jsonObject).max(50),
  translations: z.record(z.string(), jsonObject),
  category: z.enum(['marketing', 'utility']).nullable(),
  isReusableBlock: z.boolean(),
}

export const createTemplateSchema = z.object({
  channel: z.enum(CHANNELS),
  name: fields.name,
  folder: fields.folder.default('General'),
  language: fields.language.default('English'),
  subject: fields.subject.optional(),
  preheader: fields.preheader.optional(),
  body: fields.body.optional(),
  design: fields.design.optional(),
  html: fields.html.optional(),
  header: fields.header.optional(),
  footer: fields.footer.optional(),
  buttons: fields.buttons.optional(),
  variables: fields.variables.optional(),
  translations: fields.translations.optional(),
  category: fields.category.optional(),
  isReusableBlock: fields.isReusableBlock.default(false),
}).superRefine((v, ctx) => {
  if ((v.channel === 'sms' || v.channel === 'push') && !v.body?.trim()) ctx.addIssue({ code: 'custom', path: ['body'], message: 'message is required' })
  if (v.channel !== 'whatsapp' && v.category) ctx.addIssue({ code: 'custom', path: ['category'], message: 'category applies to WhatsApp templates only' })
})
export type CreateTemplate = z.infer<typeof createTemplateSchema>

export const updateTemplateSchema = z.object({
  name: fields.name, folder: fields.folder, language: fields.language, subject: fields.subject, preheader: fields.preheader, body: fields.body,
  design: fields.design, html: fields.html, header: fields.header, footer: fields.footer, buttons: fields.buttons, variables: fields.variables,
  translations: fields.translations, category: fields.category,
  /** Approved WhatsApp templates are locked; `reopen` turns one back into a draft that must be submitted again. */
  reopen: z.boolean(),
}).partial().refine((v) => Object.keys(v).length > 0, 'nothing to update')
export type UpdateTemplate = z.infer<typeof updateTemplateSchema>

export const listQuerySchema = z.object({
  channel: z.enum(CHANNELS).optional(),
  status: z.enum(['draft', 'pending', 'approved', 'rejected']).optional(),
  folder: z.string().max(60).optional(),
  q: z.string().max(100).optional(),
  reusable: z.enum(['true', 'false']).optional(),
  include: z.enum(['design']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(24),
  offset: z.coerce.number().int().min(0).default(0),
})
export type ListQuery = z.infer<typeof listQuerySchema>

// ---------------------------------------------------------------- rows and API shapes
interface Row {
  id: string; name: string; channel: TemplateChannel; folder: string; language: 'English' | 'Urdu'
  subject: string | null; preheader: string | null; body: string | null; design: Record<string, unknown> | null; html: string | null
  header: Record<string, unknown> | null; footer: string | null; buttons: unknown[] | null; variables: unknown[] | null; translations: Record<string, unknown> | null
  wa_template_name: string | null; wa_category: 'marketing' | 'utility' | null; wa_status: 'pending' | 'approved' | 'rejected' | null
  wa_reject_reason: string | null; wa_meta_id: string | null; is_reusable_block: boolean
  created_by: string | null; created_at: string; updated_at: string
}

const LIST_COLUMNS = 'id,name,channel,folder,language,subject,preheader,body,wa_category,wa_status,wa_reject_reason,wa_template_name,is_reusable_block,created_at,updated_at'

const statusOf = (r: Pick<Row, 'channel' | 'wa_status'>): TemplateStatus | null => (r.channel === 'whatsapp' ? r.wa_status ?? 'draft' : null)

export function toListItem(r: Row) {
  return {
    id: r.id, name: r.name, channel: r.channel, folder: r.folder, language: r.language, subject: r.subject ?? null,
    preview: r.body ?? r.preheader ?? r.subject ?? '', status: statusOf(r), rejectReason: r.wa_reject_reason ?? null,
    waTemplateName: r.wa_template_name ?? null, category: r.wa_category ?? null, isReusableBlock: !!r.is_reusable_block, createdAt: r.created_at, updatedAt: r.updated_at,
  }
}
export type TemplateListItem = ReturnType<typeof toListItem>

export function toApi(r: Row) {
  return {
    ...toListItem(r), preheader: r.preheader ?? null, body: r.body ?? null, design: r.design ?? null, html: r.html ?? null, header: r.header ?? null, footer: r.footer ?? null,
    buttons: r.buttons ?? [], variables: r.variables ?? [], translations: r.translations ?? {}, waMetaId: r.wa_meta_id ?? null,
  }
}
export type TemplateFull = ReturnType<typeof toApi>

export type Result<T> = { ok: true; data: T } | { ok: false; status: number; error: string; details?: unknown }
const bad = (status: number, error: string, details?: unknown): { ok: false; status: number; error: string; details?: unknown } => ({ ok: false, status, error, details })

const getRow = async (db: Db, id: string): Promise<Row | null> => (await db.select<Row>('templates', { where: { id }, limit: 1 }))[0] ?? null

// ---------------------------------------------------------------- list / get
export interface TemplateList { items: Array<TemplateListItem & { design?: unknown }>; total: number; counts: Record<string, number>; folders: Record<string, number> }

export async function listTemplates(db: Db, q: ListQuery): Promise<TemplateList> {
  // One light query (no designs, no html); filtering and paging happen in memory. The library is a few hundred rows at most.
  const rows = await selectAll<Row>(db, 'templates', { columns: LIST_COLUMNS, where: { is_reusable_block: q.reusable === 'true' }, order: ['updated_at', 'desc'] }, 1000, 5000)
  const counts: Record<string, number> = {}
  for (const r of rows) counts[r.channel] = (counts[r.channel] ?? 0) + 1
  const inChannel = q.channel ? rows.filter((r) => r.channel === q.channel) : rows
  const folders: Record<string, number> = {}
  for (const r of inChannel) folders[r.folder] = (folders[r.folder] ?? 0) + 1
  const needle = q.q?.trim().toLowerCase()
  const matched = inChannel.filter((r) =>
    (!q.folder || r.folder === q.folder)
    && (!q.status || statusOf(r) === q.status)
    && (!needle || `${r.name} ${r.subject ?? ''} ${r.body ?? ''}`.toLowerCase().includes(needle)))
  const items: TemplateList['items'] = matched.slice(q.offset, q.offset + q.limit).map(toListItem)
  if (q.include === 'design' && items.length) {
    const designs = await db.select<{ id: string; design: unknown }>('templates', { columns: 'id,design', where: { id: { in: items.map((i) => i.id) } } })
    const byId = new Map(designs.map((d) => [d.id, d.design]))
    for (const i of items) i.design = byId.get(i.id) ?? null
  }
  return { items, total: matched.length, counts, folders }
}

export async function getTemplate(db: Db, id: string): Promise<TemplateFull | null> {
  const r = await getRow(db, id)
  return r ? toApi(r) : null
}

// ---------------------------------------------------------------- create / update / duplicate / delete
const toColumns = (v: Partial<CreateTemplate & UpdateTemplate>): Record<string, unknown> => {
  const c: Record<string, unknown> = {}
  const map: Record<string, string> = { name: 'name', folder: 'folder', language: 'language', subject: 'subject', preheader: 'preheader', body: 'body', design: 'design', html: 'html', header: 'header', footer: 'footer', buttons: 'buttons', variables: 'variables', translations: 'translations', category: 'wa_category', isReusableBlock: 'is_reusable_block' }
  for (const [k, col] of Object.entries(map)) if ((v as Record<string, unknown>)[k] !== undefined) c[col] = (v as Record<string, unknown>)[k]
  return c
}

export async function createTemplate(db: Db, v: CreateTemplate, userId: string | null): Promise<TemplateFull> {
  const [row] = await db.insert<Row>('templates', {
    buttons: [], variables: [], translations: {}, ...toColumns(v), channel: v.channel, is_reusable_block: v.isReusableBlock, created_by: userId,
    // a WhatsApp draft has no Meta status; wa_template_name is set only when it is submitted
    ...(v.channel === 'whatsapp' ? { wa_category: v.category ?? 'marketing' } : {}),
  })
  return toApi(row)
}

const WA_CONTENT = ['name', 'language', 'body', 'header', 'footer', 'buttons', 'variables', 'category'] as const

export async function updateTemplate(db: Db, id: string, patch: UpdateTemplate): Promise<Result<TemplateFull>> {
  const row = await getRow(db, id)
  if (!row) return bad(404, 'template not found')
  const { reopen, ...rest } = patch
  const touchesContent = WA_CONTENT.some((k) => rest[k] !== undefined)
  const cols = toColumns(rest)
  if (row.channel === 'whatsapp') {
    if (row.wa_status === 'pending' && touchesContent) return bad(409, 'This template is locked while Meta reviews it.')
    if (row.wa_status === 'approved') {
      if (touchesContent && !reopen) return bad(409, 'An approved template cannot be edited. Reopen it as a draft first; it must then be submitted again.')
      if (reopen) { cols.wa_status = null; cols.wa_reject_reason = null } // back to a draft: Meta has not approved the new wording
    }
  } else if (rest.category) return bad(422, 'category applies to WhatsApp templates only')
  if (Object.keys(cols).length === 0) return { ok: true, data: toApi(row) }
  const [updated] = await db.update<Row>('templates', { id }, cols)
  return { ok: true, data: toApi(updated ?? { ...row, ...cols } as Row) }
}

export async function duplicateTemplate(db: Db, id: string, userId: string | null): Promise<TemplateFull | null> {
  const r = await getRow(db, id)
  if (!r) return null
  const wa = r.channel === 'whatsapp'
  const [copy] = await db.insert<Row>('templates', {
    name: wa ? `${r.name}_copy`.slice(0, 120) : `${r.name} (copy)`.slice(0, 120), channel: r.channel, folder: r.folder, language: r.language,
    subject: r.subject, preheader: r.preheader, body: r.body, design: r.design, html: r.html, header: r.header, footer: r.footer,
    buttons: r.buttons ?? [], variables: r.variables ?? [], translations: r.translations ?? {}, is_reusable_block: r.is_reusable_block, created_by: userId,
    // the copy is a brand-new draft: it carries nothing from Meta (status, name, id, reason)
    ...(wa ? { wa_category: r.wa_category } : {}),
  })
  return toApi(copy)
}

export async function deleteTemplate(db: Db, id: string): Promise<Result<{ name: string; channel: TemplateChannel }>> {
  const row = await getRow(db, id)
  if (!row) return bad(404, 'template not found')
  try {
    await db.delete('templates', { id })
  } catch (e) {
    if (e instanceof DbError && (e.code === '23503' || e.status === 409)) return bad(409, 'A campaign still uses this template. Change the campaign first.')
    throw e
  }
  return { ok: true, data: { name: row.name, channel: row.channel } }
}

// ---------------------------------------------------------------- WhatsApp: submit / refresh
export const WA_NOT_CONFIGURED = 'WhatsApp Business Account ID is not configured'

const LANG_CODE = { English: 'en', Urdu: 'ur' } as const

export function mapMetaStatus(s: string): 'pending' | 'approved' | 'rejected' {
  const v = s.toLowerCase()
  return v === 'approved' ? 'approved' : v === 'rejected' ? 'rejected' : 'pending' // same mapping as the status poll job
}

const varNumbers = (s: string): number[] => [...new Set([...s.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1])))].sort((a, b) => a - b)

/** Row -> Meta payload. Returns the problems that stop a submission instead of sending a template Meta cannot accept. */
export function buildWaSubmit(r: Pick<Row, 'name' | 'language' | 'wa_category' | 'body' | 'header' | 'footer' | 'buttons' | 'variables'>): { ok: true; payload: WaTemplateSubmit } | { ok: false; errors: string[] } {
  const errors: string[] = []
  const body = r.body ?? ''
  const hdr = (r.header ?? {}) as { type?: string; text?: string }
  const fallbacks = new Map<number, string>()
  for (const v of (r.variables ?? []) as Array<{ key?: unknown; fallback?: unknown }>) fallbacks.set(Number(v.key), typeof v.fallback === 'string' ? v.fallback : '')
  const nums = varNumbers(body)
  const examples = nums.map((n) => (fallbacks.get(n) ?? '').trim())
  if (examples.some((e) => !e)) errors.push('Give every variable a fallback value: Meta needs a sample for each one.')
  const buttons = ((r.buttons ?? []) as Array<{ type?: string; label?: string; value?: string }>).map((b) => ({ type: b.type === 'link' ? 'url' : b.type === 'call' ? 'phone' : 'quick_reply', text: b.label ?? '', url: b.value }))
  for (const w of checkWhatsAppTemplate({
    name: r.name, category: r.wa_category ?? 'marketing', body, footer: r.footer, examples,
    header: hdr.type === 'text' ? { type: 'text', text: hdr.text } : null,
    buttons: buttons.map((b) => ({ type: b.type === 'phone' ? 'call' : b.type, text: b.text, url: b.url })),
  })) if (w.severity === 'error') errors.push(w.message)
  if (hdr.type && hdr.type !== 'none' && hdr.type !== 'text') errors.push('Image, video and document headers cannot be submitted from here yet (Meta needs an uploaded sample). Use a text header or no header.')
  if (hdr.type === 'text' && /\{\{\d+\}\}/.test(hdr.text ?? '')) errors.push('A variable in the header cannot be submitted from here yet. Move it to the body.')
  if (errors.length) return { ok: false, errors: [...new Set(errors)] }

  const out: WaTemplateSubmit = {
    name: r.name, language: LANG_CODE[r.language], category: r.wa_category === 'utility' ? 'UTILITY' : 'MARKETING', body,
    ...(examples.length ? { bodyExamples: examples } : {}),
    ...(hdr.type === 'text' ? { header: { format: 'TEXT' as const, text: hdr.text } } : {}),
    ...(r.footer ? { footer: r.footer } : {}),
    ...(buttons.length ? { buttons: buttons.map((b) => (b.type === 'url' ? { type: 'URL' as const, text: b.text, url: b.url ?? '' } : b.type === 'phone' ? { type: 'PHONE_NUMBER' as const, text: b.text, phone_number: (b.url ?? '').replace(/\s/g, '') } : { type: 'QUICK_REPLY' as const, text: b.text })) } : {}),
  }
  return { ok: true, payload: out }
}

/** Provider calls, injectable so tests never reach Meta. */
export interface WaApi {
  submit: (env: Env, t: WaTemplateSubmit) => Promise<{ ok: boolean; id?: string; status?: string; error?: string }>
  list: (env: Env) => Promise<WaTemplateStatus[]>
}
export const metaApi: WaApi = { submit: submitWhatsAppTemplate, list: listWhatsAppTemplates }

/** 409 when WhatsApp is not configured. Always checked before anything is loaded or sent. */
export function waConfigError(env: Pick<Env, 'WA_BUSINESS_ACCOUNT_ID' | 'WA_ACCESS_TOKEN'>): string | null {
  if (!env.WA_BUSINESS_ACCOUNT_ID) return WA_NOT_CONFIGURED
  if (!env.WA_ACCESS_TOKEN) return 'WhatsApp access token is not configured'
  return null
}

export async function submitTemplate(db: Db, env: Env, id: string, wa: WaApi = metaApi): Promise<Result<TemplateFull>> {
  const cfg = waConfigError(env)
  if (cfg) return bad(409, cfg)
  const row = await getRow(db, id)
  if (!row) return bad(404, 'template not found')
  if (row.channel !== 'whatsapp') return bad(422, 'only WhatsApp templates are submitted for approval')
  if (row.wa_status === 'pending') return bad(409, 'This template is already waiting for Meta review.')
  if (row.wa_status === 'approved') return bad(409, 'This template is already approved.')
  const built = buildWaSubmit(row)
  if (!built.ok) return bad(422, built.errors[0], built.errors)
  const res = await wa.submit(env, built.payload)
  if (!res.ok) return bad(502, `Meta did not accept the template: ${res.error ?? 'unknown error'}`)
  try {
    const [updated] = await db.update<Row>('templates', { id }, { wa_template_name: row.name, wa_status: mapMetaStatus(res.status ?? 'PENDING'), wa_reject_reason: null, wa_meta_id: res.id ?? null })
    return { ok: true, data: toApi(updated ?? row) }
  } catch (e) {
    if (isUniqueViolation(e)) return bad(409, 'Another template already uses this name and language.')
    throw e
  }
}

export async function refreshTemplateStatus(db: Db, env: Env, id: string, wa: WaApi = metaApi): Promise<Result<TemplateFull>> {
  const cfg = waConfigError(env)
  if (cfg) return bad(409, cfg)
  const row = await getRow(db, id)
  if (!row) return bad(404, 'template not found')
  if (row.channel !== 'whatsapp') return bad(422, 'only WhatsApp templates have an approval status')
  if (!row.wa_template_name) return bad(409, 'This template has not been submitted to Meta yet.')
  let remote: WaTemplateStatus[]
  try { remote = await wa.list(env) } catch { return bad(502, 'Could not read template status from Meta. Try again in a moment.') }
  const code = LANG_CODE[row.language]
  const hit = remote.find((t) => t.name === row.wa_template_name && t.language.toLowerCase().split('_')[0] === code)
  if (!hit) return bad(404, 'Meta does not list a template with this name and language.')
  const status = mapMetaStatus(hit.status)
  if (status === row.wa_status && hit.id === row.wa_meta_id) return { ok: true, data: toApi(row) }
  const [updated] = await db.update<Row>('templates', { id }, { wa_status: status, wa_reject_reason: status === 'rejected' ? hit.rejected_reason ?? 'Rejected by Meta' : null, wa_meta_id: hit.id })
  return { ok: true, data: toApi(updated ?? row) }
}
