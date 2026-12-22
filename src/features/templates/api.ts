// Client side of /api/admin/templates: shared types, row <-> editor conversions (pure, unit tested) and URL helpers.
import type { TemplateFull, TemplateList, TemplateListItem } from '@/server/admin/templates'
import type { EmailDoc } from './email/model'
import type { PopupDoc } from './popup/model'
import type { WaButton, WaTemplate } from './whatsapp/model'

export type { TemplateFull, TemplateList, TemplateListItem }
export type TemplateChannel = TemplateFull['channel']

export const TEMPLATES_API = '/api/admin/templates'
export const templateUrl = (id: string) => `${TEMPLATES_API}/${id}`
export const isNewId = (id: string) => id.startsWith('new')

/** Where each designer lives. */
export const designerPath = (channel: TemplateChannel, id: string): string | null =>
  channel === 'email' ? `/templates/email/${id}` : channel === 'popup' ? `/templates/popup/${id}` : channel === 'whatsapp' ? `/templates/whatsapp/${id}` : null

/** Fields every channel can send; the server ignores what a channel does not use. */
export interface SavePayload {
  name: string
  folder: string
  language?: 'English' | 'Urdu'
  subject?: string | null
  preheader?: string | null
  body?: string | null
  design?: Record<string, unknown> | null
  html?: string | null
  header?: Record<string, unknown> | null
  footer?: string | null
  buttons?: Array<Record<string, unknown>>
  variables?: Array<Record<string, unknown>>
  category?: 'marketing' | 'utility'
}

// ---------------------------------------------------------------- WhatsApp
export function waFromRow(row: TemplateFull): WaTemplate {
  const header = (row.header ?? {}) as Partial<WaTemplate['header']>
  const vars: WaTemplate['vars'] = {}
  for (const v of row.variables as Array<{ key?: string; field?: string; fallback?: string }>) if (v.key) vars[String(v.key)] = { field: v.field ?? '', fallback: v.fallback ?? '' }
  return {
    name: row.name,
    category: row.category ?? 'marketing',
    language: row.language,
    header: { type: header.type ?? 'none', text: header.text ?? '', url: header.url ?? '', filename: header.filename ?? '' },
    body: row.body ?? '',
    footer: row.footer ?? '',
    buttons: row.buttons as WaButton[],
    vars,
    status: row.status === 'pending' || row.status === 'approved' || row.status === 'rejected' ? row.status : 'draft',
    rejectionReason: row.rejectReason ?? undefined,
  }
}

/** Editor -> API. Approval status is never sent: only Meta decides it. */
export function waToPayload(t: WaTemplate, folder: string): SavePayload {
  return {
    name: t.name, folder, language: t.language, category: t.category, body: t.body, footer: t.footer || null,
    header: t.header.type === 'none' ? null : { ...t.header },
    buttons: t.buttons.map((b) => ({ ...b })),
    variables: Object.entries(t.vars).map(([key, v]) => ({ key, field: v.field, fallback: v.fallback })),
  }
}

// ---------------------------------------------------------------- email / pop-up
/** A stored design is only trusted when it has the shape the designer needs. */
export function emailDocFromRow(row: TemplateFull, fallback: () => EmailDoc): EmailDoc {
  const d = row.design as Partial<EmailDoc> | null
  return d && Array.isArray(d.rows) && d.sender && d.body ? (d as EmailDoc) : fallback()
}
export function popupDocFromRow(row: TemplateFull, fallback: () => PopupDoc): PopupDoc {
  const d = row.design as Partial<PopupDoc> | null
  return d && Array.isArray(d.elements) && d.format ? (d as PopupDoc) : fallback()
}

export function emailToPayload(doc: EmailDoc, name: string, folder: string, html: string): SavePayload {
  return { name, folder, language: 'English', subject: doc.sender.subject || null, preheader: doc.sender.preheader || null, design: doc as unknown as Record<string, unknown>, html }
}

export function popupToPayload(doc: PopupDoc, name: string, folder: string): SavePayload {
  const first = doc.elements.find((e) => e.type === 'text')?.props.text
  return { name, folder, language: 'English', body: typeof first === 'string' && first ? first : null, design: doc as unknown as Record<string, unknown> }
}
