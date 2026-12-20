// Personalisation: {{name}}, {{name|there}} (fallback), {{order.number}} ... plus the variable builder.
import type { CustomerRow } from '../types'

export interface RenderResult { text: string; missing: string[] }

/**
 * Replaces {{var}} / {{var|fallback}}. Unknown vars with no fallback render empty and are reported (Audit warns about them).
 * `escape: 'html'` HTML-escapes every substituted VARIABLE value (customer-controlled: name, city, custom.* ...) while the template
 * markup and its `|fallback` text, written by staff, stay raw.
 */
export function renderTemplate(template: string, vars: Record<string, string | number | null | undefined>, keepUnknown: string[] = [], opts: { escape?: 'html' } = {}): RenderResult {
  const missing: string[] = []
  const esc = (v: string) => (opts.escape === 'html' ? escapeHtml(v) : v)
  const text = template.replace(/\{\{\s*([\w.]+)\s*(?:\|\s*([^}]*?)\s*)?\}\}/g, (whole, key: string, fallback?: string) => {
    if (keepUnknown.includes(key)) return whole // send-time tokens (discount_code, unsubscribe_url ...)
    const v = vars[key]
    if (v !== undefined && v !== null && String(v).trim() !== '') return esc(String(v))
    if (fallback !== undefined) return fallback
    missing.push(key)
    return ''
  })
  return { text, missing }
}

/** Tokens resolved at send time rather than at enqueue time. */
export const SEND_TIME_TOKENS = ['discount_code', 'discount_expiry', 'unsubscribe_url']

export function firstName(name: string | null | undefined): string {
  return (name ?? '').trim().split(/\s+/)[0] ?? ''
}

export interface OrderVars {
  number?: string | null
  total?: number | null
  items?: string | null
  address?: string | null
  tracking_link?: string | null
  courier?: string | null
  last_product?: string | null
}

/** Customer-controlled text must not smuggle links into messages (our shortener / tracked links would make them look trusted). */
export function stripLinks(v: string | null | undefined): string | null | undefined {
  if (v == null) return v
  return v.replace(/\b(?:https?:\/\/|www\.)\S+/gi, '').replace(/\s{2,}/g, ' ').trim()
}

export function buildVars(c: Pick<CustomerRow, 'name' | 'city' | 'email' | 'phone_e164' | 'language'> & { custom?: Record<string, unknown> }, order?: OrderVars, extra: Record<string, string | number | null | undefined> = {}): Record<string, string | number | null | undefined> {
  const fmt = (n: number | null | undefined) => (n == null ? null : `Rs ${Math.round(n).toLocaleString('en-US')}`)
  const custom = Object.fromEntries(Object.entries(c.custom ?? {}).map(([k, v]) => [`custom.${k}`, v == null ? null : stripLinks(String(v))]))
  return {
    name: stripLinks(firstName(c.name)), first_name: stripLinks(firstName(c.name)), full_name: stripLinks(c.name), city: stripLinks(c.city), email: c.email, phone: c.phone_e164,
    language: c.language,
    order_number: order?.number, order_total: fmt(order?.total), order_items: order?.items, delivery_address: stripLinks(order?.address),
    tracking_link: order?.tracking_link, courier: order?.courier, last_product: order?.last_product,
    ...custom, ...extra,
  }
}

/** Escape for safe insertion into HTML emails. */
export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}
