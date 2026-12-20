// WhatsApp Business Platform (Cloud API) sender + template management.
import type { Env } from '../types'
import { toWhatsAppId } from '../lib/phone'
import { httpFailure, networkFailure, type SendResult } from './types'
import { httpFetch } from '../lib/http'

const graph = (env: Env) => `https://graph.facebook.com/${env.WA_GRAPH_VERSION || 'v21.0'}`
const auth = (env: Env) => ({ Authorization: `Bearer ${env.WA_ACCESS_TOKEN}`, 'Content-Type': 'application/json' })

export interface WaTemplateSend {
  name: string
  language: string // 'en' | 'ur'
  /** Body variable values in order ({{1}}, {{2}} ...). */
  bodyParams?: string[]
  header?: { type: 'text'; text: string } | { type: 'image' | 'video' | 'document'; link: string }
  /** Quick-reply button payloads, in button order (e.g. cod:<order>:confirm). */
  quickReplyPayloads?: string[]
  /** URL button suffix parameters (dynamic part), by button index. */
  urlButtonParams?: Array<{ index: number; text: string }>
}

/** Meta error codes that will never succeed on retry vs. ones that will. */
export function classifyWaError(code: number | undefined, status: number, message: string): SendResult {
  const error = `WhatsApp ${code ?? status}: ${message}`
  if (code === 131026 || code === 131021 || code === 1013) return { ok: false, retriable: false, error, code, permanent: 'invalid_number' } // not on WhatsApp / undeliverable
  if (code === 131047 || code === 131051) return { ok: false, retriable: false, error, code, permanent: 'policy' } // outside 24h window: template required
  if (code && code >= 132000 && code <= 132999) return { ok: false, retriable: false, error, code, permanent: 'template' } // template / parameter problems
  if (code === 131048 || code === 130429 || code === 131056 || code === 80007 || code === 4 || code === 2 || code === 131000 || status === 429 || status >= 500) {
    return { ok: false, retriable: true, error, code } // spam rate limit / throughput / transient
  }
  return { ok: false, retriable: false, error, code }
}

async function post(env: Env, body: unknown): Promise<SendResult> {
  try {
    const res = await httpFetch(`${graph(env)}/${env.WA_PHONE_NUMBER_ID}/messages`, { method: 'POST', headers: auth(env), body: JSON.stringify(body) })
    const text = await res.text()
    if (!res.ok) {
      try {
        const j = JSON.parse(text) as { error?: { code?: number; message?: string } }
        return classifyWaError(j.error?.code, res.status, j.error?.message ?? text.slice(0, 200))
      } catch {
        return httpFailure(res.status, text, res.headers.get('retry-after'))
      }
    }
    const j = JSON.parse(text) as { messages?: Array<{ id: string }> }
    const id = j.messages?.[0]?.id
    return id ? { ok: true, providerMessageId: id, raw: j } : { ok: false, retriable: true, error: 'WhatsApp: no message id in response', ambiguous: true }
  } catch (e) {
    return networkFailure(e)
  }
}

export function sendWhatsAppTemplate(env: Env, toE164: string, t: WaTemplateSend): Promise<SendResult> {
  const components: unknown[] = []
  if (t.header) {
    components.push({ type: 'header', parameters: [t.header.type === 'text' ? { type: 'text', text: t.header.text } : { type: t.header.type, [t.header.type]: { link: t.header.link } }] })
  }
  if (t.bodyParams?.length) components.push({ type: 'body', parameters: t.bodyParams.map((text) => ({ type: 'text', text })) })
  t.quickReplyPayloads?.forEach((payload, index) => components.push({ type: 'button', sub_type: 'quick_reply', index: String(index), parameters: [{ type: 'payload', payload }] }))
  t.urlButtonParams?.forEach((b) => components.push({ type: 'button', sub_type: 'url', index: String(b.index), parameters: [{ type: 'text', text: b.text }] }))
  return post(env, {
    messaging_product: 'whatsapp', to: toWhatsAppId(toE164), type: 'template',
    template: { name: t.name, language: { code: t.language }, ...(components.length ? { components } : {}) },
  })
}

/** Free-form text: only valid inside the 24-hour customer-service window (the send gate checks this). */
export function sendWhatsAppText(env: Env, toE164: string, text: string): Promise<SendResult> {
  return post(env, { messaging_product: 'whatsapp', to: toWhatsAppId(toE164), type: 'text', text: { body: text, preview_url: true } })
}

export async function markWhatsAppRead(env: Env, waMessageId: string): Promise<void> {
  await httpFetch(`${graph(env)}/${env.WA_PHONE_NUMBER_ID}/messages`, { method: 'POST', headers: auth(env), body: JSON.stringify({ messaging_product: 'whatsapp', status: 'read', message_id: waMessageId }) }).catch(() => undefined)
}

// ---- template management (submit to Meta, poll status)
export interface WaTemplateSubmit {
  name: string
  language: string
  category: 'MARKETING' | 'UTILITY'
  header?: { format: 'TEXT' | 'IMAGE' | 'VIDEO' | 'DOCUMENT'; text?: string; example?: string }
  body: string
  bodyExamples?: string[]
  footer?: string
  buttons?: Array<{ type: 'QUICK_REPLY'; text: string } | { type: 'URL'; text: string; url: string } | { type: 'PHONE_NUMBER'; text: string; phone_number: string }>
}

export async function submitWhatsAppTemplate(env: Env, t: WaTemplateSubmit): Promise<{ ok: boolean; id?: string; status?: string; error?: string }> {
  const components: unknown[] = []
  if (t.header) components.push({ type: 'HEADER', format: t.header.format, ...(t.header.text ? { text: t.header.text } : {}), ...(t.header.example ? { example: { header_handle: [t.header.example] } } : {}) })
  components.push({ type: 'BODY', text: t.body, ...(t.bodyExamples?.length ? { example: { body_text: [t.bodyExamples] } } : {}) })
  if (t.footer) components.push({ type: 'FOOTER', text: t.footer })
  if (t.buttons?.length) components.push({ type: 'BUTTONS', buttons: t.buttons })
  const res = await httpFetch(`${graph(env)}/${env.WA_BUSINESS_ACCOUNT_ID}/message_templates`, {
    method: 'POST', headers: auth(env), body: JSON.stringify({ name: t.name, language: t.language, category: t.category, components }),
  })
  const j = (await res.json().catch(() => ({}))) as { id?: string; status?: string; error?: { message?: string } }
  return res.ok ? { ok: true, id: j.id, status: j.status } : { ok: false, error: j.error?.message ?? `HTTP ${res.status}` }
}

export interface WaTemplateStatus { id: string; name: string; language: string; status: string; rejected_reason?: string }

export async function listWhatsAppTemplates(env: Env): Promise<WaTemplateStatus[]> {
  const res = await httpFetch(`${graph(env)}/${env.WA_BUSINESS_ACCOUNT_ID}/message_templates?fields=id,name,language,status,rejected_reason&limit=200`, { headers: auth(env) })
  if (!res.ok) throw new Error(`WhatsApp list templates ${res.status}`)
  return ((await res.json()) as { data: WaTemplateStatus[] }).data
}

export async function getWhatsAppHealth(env: Env): Promise<{ quality_rating?: string; messaging_limit_tier?: string; display_phone_number?: string }> {
  const res = await httpFetch(`${graph(env)}/${env.WA_PHONE_NUMBER_ID}?fields=quality_rating,messaging_limit_tier,display_phone_number,status`, { headers: auth(env) })
  if (!res.ok) throw new Error(`WhatsApp health ${res.status}`)
  return (await res.json()) as { quality_rating?: string; messaging_limit_tier?: string; display_phone_number?: string }
}
