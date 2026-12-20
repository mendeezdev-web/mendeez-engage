// Turns a template / campaign version into the final per-customer payload of a message.
import type { Channel, CustomerRow, Dict, Env } from '../types'
import type { Db } from '../db/rest'
import { one } from '../db/rest'
import { getSetting } from '../lib/settings'
import { buildVars, escapeHtml, renderTemplate, SEND_TIME_TOKENS, type OrderVars } from './render'
import type { DiscountSpec } from './discount'

export interface TemplateRow {
  id: string; channel: Channel; language: 'English' | 'Urdu'; subject: string | null; preheader: string | null; body: string | null; html: string | null
  header: { type: 'text' | 'image' | 'video' | 'document'; text?: string; link?: string } | null; footer: string | null
  buttons: Array<{ type: 'quick_reply' | 'url' | 'phone'; text: string; url?: string; phone?: string }>
  variables: Array<{ key: string; field: string; fallback?: string }>
  translations: Record<string, { subject?: string; body?: string; html?: string; preheader?: string }>
  wa_template_name: string | null; wa_category: 'marketing' | 'utility' | null; wa_status: string | null
}

export interface ContentSpec {
  channel: Channel
  templateId?: string | null
  /** Inline overrides (campaign version content / journey node content) */
  inline?: Dict
  discount?: DiscountSpec
  fallbackToSms?: boolean
}

export interface BuiltContent { payload: Dict; templateId: string | null }

const LANG_CODE = { English: 'en', Urdu: 'ur' } as const

const render = (t: string | null | undefined, vars: Record<string, string | number | null | undefined>) => renderTemplate(t ?? '', vars, SEND_TIME_TOKENS)
/** Email HTML: every substituted value is HTML-escaped (a customer name of `"><a href=...>` must stay text). */
const renderHtml = (t: string | null | undefined, vars: Record<string, string | number | null | undefined>) => renderTemplate(t ?? '', vars, SEND_TIME_TOKENS, { escape: 'html' })

/** Replaces <div data-products='{"source":"collection","id":"...","count":4}'> with live products (in stock only). */
export async function renderProductBlocks(db: Db, html: string): Promise<string> {
  const re = /<div[^>]*data-products='([^']+)'[^>]*><\/div>/g
  const blocks = [...html.matchAll(re)]
  let out = html
  for (const b of blocks) {
    let cfg: { source: 'selected' | 'collection'; ids?: string[]; id?: string; count?: number; columns?: number; button?: string; showSale?: boolean }
    try { cfg = JSON.parse(b[1]!) } catch { continue }
    const where = cfg.source === 'selected' && cfg.ids?.length ? { shopify_id: { in: cfg.ids }, in_stock: true } : { in_stock: true }
    let products = await db.select<{ title: string; price: number; sale_price: number | null; image_url: string | null; handle: string | null; collections: string[] }>('products', { where, limit: 200 })
    if (cfg.source === 'collection' && cfg.id) products = products.filter((p) => p.collections?.includes(cfg.id!))
    products = products.slice(0, cfg.count ?? 4)
    const cols = Math.min(4, Math.max(1, cfg.columns ?? 2))
    const cell = (p: (typeof products)[number]) => `<td style="width:${Math.floor(100 / cols)}%;padding:8px;vertical-align:top;text-align:center">`
      + (p.image_url ? `<img src="${escapeHtml(p.image_url)}" alt="${escapeHtml(p.title)}" style="max-width:100%">` : '')
      + `<div style="font-weight:600">${escapeHtml(p.title)}</div>`
      + (p.sale_price ? `<div><s>Rs ${Math.round(p.price).toLocaleString('en-US')}</s> <strong>Rs ${Math.round(p.sale_price).toLocaleString('en-US')}</strong></div>` : `<div>Rs ${Math.round(p.price).toLocaleString('en-US')}</div>`)
      + `<a href="https://${'{{shop_domain}}'}/products/${escapeHtml(p.handle ?? '')}" style="display:inline-block;margin-top:6px;padding:8px 14px;background:#111;color:#fff;text-decoration:none">${escapeHtml(cfg.button ?? 'Shop now')}</a></td>`
    const rows: string[] = []
    for (let i = 0; i < products.length; i += cols) rows.push(`<tr>${products.slice(i, i + cols).map(cell).join('')}</tr>`)
    out = out.replace(b[0], `<table width="100%" role="presentation">${rows.join('')}</table>`)
  }
  return out
}

/** Resolve a path like "customer.name" / "order.number" used by WhatsApp variable mappings. */
function mapField(field: string, vars: Record<string, string | number | null | undefined>): string | null | undefined {
  const alias: Record<string, string> = { 'customer.name': 'name', 'customer.city': 'city', 'order.number': 'order_number', 'order.total': 'order_total', 'order.tracking_link': 'tracking_link', 'discount.code': 'discount_code', 'product.link': 'product_link', 'order.last_product': 'last_product' }
  const k = alias[field] ?? field
  const v = vars[k]
  if (k === 'discount_code' && (v === undefined || v === null)) return '{{discount_code}}' // issued at send time
  return v == null ? null : String(v)
}

export async function buildContent(env: Env, db: Db, spec: ContentSpec, customer: CustomerRow, order?: OrderVars, extraVars: Record<string, string | number | null | undefined> = {}): Promise<BuiltContent> {
  const tpl = spec.templateId ? await one<TemplateRow>(db, 'templates', { id: spec.templateId }) : null
  const inline = (spec.inline ?? {}) as Dict & { subject?: string; preheader?: string; body?: string; html?: string; title?: string; message?: string; link?: string; image?: string; icon?: string; fromName?: string; fromLocal?: string; actions?: Array<{ title: string; link: string }>; ttlSeconds?: number }
  const lang = customer.language
  const tr = tpl?.translations?.[lang]
  const vars = { shop_domain: env.SHOPIFY_SHOP_DOMAIN, ...buildVars(customer, order, extraVars) }
  const pick = <K extends 'subject' | 'body' | 'html' | 'preheader'>(k: K): string | null => (inline[k] as string | undefined) ?? tr?.[k] ?? tpl?.[k] ?? null

  switch (spec.channel) {
    case 'sms': {
      const text = render(pick('body'), vars).text.trim()
      return { templateId: tpl?.id ?? null, payload: { text, ...(spec.discount ? { discount: spec.discount } : {}) } }
    }
    case 'whatsapp': {
      if (!tpl?.wa_template_name) throw new Error('WhatsApp content needs an approved template')
      if (tpl.wa_status !== 'approved') throw new Error(`WhatsApp template "${tpl.wa_template_name}" is ${tpl.wa_status ?? 'not submitted'}`)
      const bodyParams = [...tpl.variables].sort((a, b) => Number(a.key) - Number(b.key)).map((v) => mapField(v.field, vars) ?? v.fallback ?? '')
      const smsText = render(pick('body'), vars).text.replace(/\n{3,}/g, '\n\n')
      return {
        templateId: tpl.id,
        payload: {
          kind: 'template', waCategory: tpl.wa_category ?? 'marketing', sms_fallback_text: smsText,
          template: {
            name: tpl.wa_template_name, language: LANG_CODE[tpl.language],
            bodyParams,
            ...(tpl.header && tpl.header.type !== 'text' && tpl.header.link ? { header: { type: tpl.header.type, link: tpl.header.link } } : {}),
            quickReplyPayloads: tpl.buttons.filter((b) => b.type === 'quick_reply').map((b) => `qr:${tpl.id}:${b.text}`),
          },
          ...(spec.discount ? { discount: spec.discount } : {}),
        },
      }
    }
    case 'email': {
      const settings = await getSetting(db, 'email', { from_name: 'Mendeez' })
      let html = renderHtml(pick('html'), vars).text
      html = await renderProductBlocks(db, html)
      const preheader = render(pick('preheader'), vars).text // plain text: escaped once, where it is embedded
      if (preheader) html = `<span style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(preheader)}</span>${html}`
      return {
        templateId: tpl?.id ?? null,
        payload: { fromName: inline.fromName ?? settings.from_name, fromLocal: inline.fromLocal ?? 'hello', subject: render(pick('subject'), vars).text, preheader, html, ...(spec.discount ? { discount: spec.discount } : {}) },
      }
    }
    case 'push': {
      return {
        templateId: tpl?.id ?? null,
        payload: {
          title: render(inline.title ?? pick('subject'), vars).text, body: render(inline.message ?? pick('body'), vars).text, link: inline.link ?? `https://${env.SHOPIFY_SHOP_DOMAIN}`,
          icon: inline.icon, image: inline.image, actions: inline.actions, ttlSeconds: inline.ttlSeconds,
        },
      }
    }
    default:
      throw new Error(`channel ${spec.channel} has no message content`)
  }
}
