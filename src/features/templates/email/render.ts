// Renders the email document model to email-safe HTML strings (used by canvas, preview, test send & HTML mode).
import { BRAND_LOGO, catalog, type CatalogProduct } from '../data'
import DOMPurify from 'dompurify'
import { esc, fillTags } from '../merge'
import { resolve, type Block, type EmailDoc, type P, type Row, layoutOf } from './model'

export type Device = 'desktop' | 'mobile' | 'responsive'

export interface RenderCtx {
  device: Device
  /** Customer values: tags are replaced. null: keep raw tags (canvas / export). */
  vars: Record<string, string> | null
  /** Show merge tags as highlighted chips (canvas only). */
  highlight?: boolean
  /** Add UTM tags to http links. */
  utm?: boolean
  /** Collected mobile-only CSS (responsive mode). */
  mq?: string[]
}

export const fmt = (n: number) => `Rs ${n.toLocaleString('en-PK')}`
const NOW = Date.parse('2026-12-20T00:00:00+05:00') // "today" in the app, fixed for deterministic rendering
const TZ: Record<string, string> = { 'Asia/Karachi': '+05:00', UTC: '+00:00', 'Asia/Dubai': '+04:00', 'Europe/London': '+00:00', 'America/New_York': '-05:00' }

/** The one sanitiser for user HTML (html block, rich text, custom HTML). Without a DOM (SSR) everything is escaped. */
export function safeHtml(s: string) {
  return DOMPurify.isSupported ? DOMPurify.sanitize(s) : esc(s)
}

const escVars = (v: Record<string, string>) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, esc(x)]))

function txt(s: string, ctx: RenderCtx) {
  if (ctx.vars) return fillTags(s, escVars(ctx.vars)).text
  if (ctx.highlight) return s.replace(/\{\{\s*([a-z_]+)\s*(?:\|\s*([^}]*?))?\s*\}\}/g, (m) => `<span style="background:#e0e7ff;color:#3730a3;border-radius:3px;padding:0 3px;font-size:0.9em">${esc(m)}</span>`)
  return s
}
function url(u: string, ctx: RenderCtx) {
  let out = ctx.vars ? fillTags(u, ctx.vars).text : u
  if (ctx.utm && /^https?:\/\//.test(out) && !out.includes('utm_source')) out += `${out.includes('?') ? '&' : '?'}utm_source=mendeez&utm_medium=email`
  return /^(javascript|data|vbscript):/i.test(out.replace(/[\u0000-\u0020]/g, '')) ? '#' : esc(out)
}
const sides = (p: P, prefix = 'pad') => esc(`${p[prefix + 'T'] ?? 0}px ${p[prefix + 'R'] ?? 0}px ${p[prefix + 'B'] ?? 0}px ${p[prefix + 'L'] ?? 0}px`)
const border = (p: P) => (p.borderW > 0 ? `border:${esc(p.borderW)}px ${esc(p.borderStyle || 'solid')} ${esc(p.borderColor)};` : '')
const ff = (p: P) => (p.fontFamily ? `font-family:${esc(p.fontFamily)};` : '')

function placeholderTile(label: string, height: number, widthPct: number) {
  return `<div style="box-sizing:border-box;display:flex;align-items:center;justify-content:center;width:${esc(widthPct)}%;max-width:100%;height:${height}px;margin:0 auto;background:#f5f5f5;border:1px dashed #d4d4d4;color:#737373;font:13px Arial,sans-serif">${label}</div>`
}

export function pickProducts(p: P): CatalogProduct[] {
  let list: CatalogProduct[]
  if (p.source === 'selected') list = (p.productIds as string[]).map((id) => catalog.find((c) => c.id === id)).filter((x): x is CatalogProduct => !!x)
  else {
    list = catalog.filter((c) => c.collection === p.collection)
    if (p.sort === 'bestsellers') list = [...list].sort((a, b) => b.sales - a.sales)
    else if (p.sort === 'newest') list = [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    else if (p.sort === 'price-asc') list = [...list].sort((a, b) => (a.salePrice ?? a.price) - (b.salePrice ?? b.price))
    else if (p.sort === 'price-desc') list = [...list].sort((a, b) => (b.salePrice ?? b.price) - (a.salePrice ?? a.price))
    list = list.slice(0, p.count)
  }
  if (p.skipOOS) list = list.filter((c) => c.inStock)
  return list.slice(0, Math.max(1, p.rows) * Math.max(1, p.perRow))
}

export function timerParts(target: string, tz: string) {
  const t = Date.parse(`${target}:00${TZ[tz] ?? '+00:00'}`)
  const diff = Math.max(0, t - NOW)
  return { ended: !(t > NOW), d: Math.floor(diff / 86400000), h: Math.floor(diff / 3600000) % 24, m: Math.floor(diff / 60000) % 60, s: Math.floor(diff / 1000) % 60 }
}

const SOCIAL: Record<string, { c: string; t: string }> = {
  instagram: { c: '#E4405F', t: 'IG' }, facebook: { c: '#1877F2', t: 'f' }, tiktok: { c: '#000000', t: 'TT' },
  whatsapp: { c: '#25D366', t: 'WA' }, youtube: { c: '#FF0000', t: 'YT' },
}
export const SOCIAL_NETWORKS = Object.keys(SOCIAL)

function inner(b: Block, p: P, ctx: RenderCtx): string {
  switch (b.type) {
    case 'heading':
    case 'paragraph': {
      const tag = b.type === 'heading' ? `h${Math.min(6, Math.max(1, Math.trunc(Number(p.level)) || 2))}` : 'p'
      let content = txt(safeHtml(p.html), ctx)
      if (p.link) content = `<a href="${url(p.link, ctx)}" style="color:inherit">${content}</a>`
      return `<${tag} class="tx-${b.id}" style="margin:0;${ff(p)}font-size:${esc(p.fontSize)}px;font-weight:${esc(p.fontWeight)};color:${esc(p.color)};line-height:${esc(p.lineHeight)};letter-spacing:${esc(p.letterSpacing)}px;text-align:${esc(p.align)}">${content}</${tag}>`
    }
    case 'button': {
      const href = p.actionType === 'email' ? `mailto:${esc(p.url)}` : p.actionType === 'phone' ? `tel:${esc(p.url)}` : url(p.url, ctx)
      const w = p.widthMode === 'custom' ? `width:${esc(p.widthPct)}%;` : ''
      return `<div class="tx-${b.id}" style="text-align:${esc(p.align)}"><a href="${href}" ${p.newTab && p.actionType === 'website' ? 'target="_blank"' : ''} style="display:inline-block;box-sizing:border-box;text-decoration:none;text-align:center;${w}background:${esc(p.btnBg)};color:${esc(p.btnColor)};font-size:${esc(p.fontSize)}px;font-weight:${esc(p.fontWeight)};line-height:${esc(p.lineHeight)};letter-spacing:${esc(p.letterSpacing)}px;padding:${sides(p, 'bp')};${p.bW > 0 ? `border:${esc(p.bW)}px solid ${esc(p.bColor)};` : ''}border-radius:${esc(p.rTL)}px ${esc(p.rTR)}px ${esc(p.rBR)}px ${esc(p.rBL)}px">${txt(esc(p.label), ctx)}</a></div>`
    }
    case 'image': {
      if (!p.src) return placeholderTile(`Image${p.alt ? `: ${esc(p.alt)}` : ''}`, 160, Number(p.widthPct) || 100)
      const img = `<img class="im-${b.id}" src="${esc(p.src)}" alt="${esc(p.alt)}" style="display:inline-block;border:0;width:${esc(p.widthPct)}%;max-width:100%;height:auto;border-radius:${esc(p.radius)}px">`
      return `<div style="text-align:${esc(p.align)};font-size:0;line-height:0">${p.link ? `<a href="${url(p.link, ctx)}">${img}</a>` : img}</div>`
    }
    case 'products': {
      const list = pickProducts(p)
      if (!list.length) {
        // No Shopify products yet: labelled placeholder tiles so the layout is still visible. Audit warns before sending.
        const n = Math.max(1, Number(p.perRow) || 1)
        const w = 100 / n
        return `<div style="font-size:0;text-align:center">${Array.from({ length: n }, () => `<div style="display:inline-block;vertical-align:top;box-sizing:border-box;width:${w}%;padding:6px">${placeholderTile('Product placeholder', 140, 100)}<div style="font-size:13px;color:#737373;padding-top:6px">Product name and price</div></div>`).join('')}</div>`
      }
      const pct = 100 / Math.max(1, Number(p.perRow) || 1)
      const ratio = p.imageRatio === 'square' ? 'aspect-ratio:1/1;object-fit:cover;' : p.imageRatio === 'landscape' ? 'aspect-ratio:4/3;object-fit:cover;' : ''
      const cells = list.map((c) => {
        const onSale = c.salePrice != null && c.salePrice < c.price
        const pr = onSale && p.showSale
          ? `<span style="text-decoration:line-through;color:#737373;margin-right:6px">${fmt(c.price)}</span><strong>${fmt(c.salePrice!)}</strong>`
          : `<strong>${fmt(c.price)}</strong>`
        const badge = onSale && p.showBadge ? `<div style="display:inline-block;background:#dc2626;color:#fff;font-size:11px;padding:2px 6px;border-radius:3px;margin-bottom:6px">-${Math.round((1 - c.salePrice! / c.price) * 100)}%</div>` : ''
        const href = url(`https://mendeez.com/products/${c.id}`, ctx)
        return `<div class="pc-${b.id}" style="display:inline-block;vertical-align:top;box-sizing:border-box;width:${pct}%;padding:${(Number(p.gap) || 0) / 2}px;text-align:${esc(p.align)};font-size:${esc(p.fontSize)}px;color:${esc(p.color)};${ff(p)}">`
          + (p.showImage ? `<a href="${href}"><img src="${esc(c.image)}" alt="${esc(c.title)}" style="width:100%;height:auto;display:block;border:0;${ratio}"></a>` : '')
          + `<div style="padding-top:8px">${badge}`
          + (p.showName ? `<div style="font-weight:600;margin-bottom:2px">${esc(c.title)}</div>` : '')
          + (p.showDesc ? `<div style="color:#737373;font-size:0.9em;margin-bottom:2px">${esc(c.description)}</div>` : '')
          + (p.showPrice ? `<div>${pr}</div>` : '')
          + (p.showButton ? `<a href="${href}" style="display:inline-block;margin-top:8px;text-decoration:none;background:${esc(p.btnBg)};color:${esc(p.btnColor)};border-radius:${esc(p.btnRadius)}px;padding:8px 16px;font-size:13px;font-weight:600">${esc(p.buttonText)}</a>` : '')
          + `</div></div>`
      })
      if (ctx.mq && b.mobile.perRow) ctx.mq.push(`.pc-${b.id}{width:${100 / b.mobile.perRow}%!important}`)
      return `<div style="font-size:0;text-align:${esc(p.align)}">${cells.join('')}</div>`
    }
    case 'video': {
      if (!p.thumb) return placeholderTile('Video thumbnail', 180, Number(p.widthPct) || 100)
      const href = p.sourceType === 'upload' ? `https://video.mendeez.com/${esc(encodeURIComponent(p.fileName || 'video.mp4'))}` : url(p.url, ctx)
      const icon = p.playStyle === 'none' ? '' : `<span style="position:absolute;left:50%;top:50%;margin:-28px 0 0 -28px;width:56px;height:56px;line-height:56px;text-align:center;background:rgba(0,0,0,.65);color:#fff;font-size:22px;border-radius:${p.playStyle === 'square' ? '8px' : '50%'}">&#9654;</span>`
      return `<div style="text-align:${esc(p.align)};font-size:0"><a href="${href}" style="display:inline-block;position:relative;width:${esc(p.widthPct)}%;max-width:100%"><img class="im-${b.id}" src="${esc(p.thumb)}" alt="Play video" style="display:block;width:100%;height:auto;border:0;border-radius:${esc(p.radius)}px">${icon}</a></div>`
    }
    case 'social': {
      const items = (p.items as { network: string; url: string }[]).map((it) => {
        const s = SOCIAL[it.network] ?? { c: '#737373', t: '?' }
        const shape = p.style === 'circle' ? '50%' : p.style === 'square' ? '4px' : '0'
        const plain = p.style === 'plain'
        return `<a href="${url(it.url, ctx)}" style="display:inline-block;margin:0 ${(Number(p.spacing) || 0) / 2}px;width:${esc(p.size)}px;height:${esc(p.size)}px;line-height:${esc(p.size)}px;text-align:center;text-decoration:none;font:700 ${Math.round(Number(p.size) * 0.38) || 0}px/${esc(p.size)}px Arial,sans-serif;border-radius:${shape};background:${plain ? 'transparent' : s.c};color:${plain ? s.c : '#ffffff'}">${s.t}</a>`
      })
      return `<div style="text-align:${esc(p.align)}">${items.join('')}</div>`
    }
    case 'divider':
      return `<div style="text-align:${esc(p.align)};font-size:0;line-height:0"><div style="display:inline-block;width:${esc(p.widthPct)}%;border-top:${esc(p.thickness)}px ${esc(p.lineStyle)} ${esc(p.color)}">&nbsp;</div></div>`
    case 'timer': {
      const t = timerParts(p.target, p.tz)
      if (t.ended) return `<div style="text-align:${esc(p.align)};font-size:15px;color:${esc(p.labelColor)}">${txt(esc(p.expiredText), ctx)}</div>`
      const parts: [string, number][] = [...(p.showDays ? ([[p.labels.d, t.d]] as [string, number][]) : []), [p.labels.h, t.h], [p.labels.m, t.m], [p.labels.s, t.s]]
      const cells = parts.map(([l, v]) => `<td style="padding:0 4px;text-align:center"><div style="background:${esc(p.timerBg)};color:${esc(p.timerColor)};font:700 26px/1 Arial,sans-serif;padding:12px 10px;border-radius:6px;min-width:42px">${String(v).padStart(2, '0')}</div><div style="color:${esc(p.labelColor)};font:11px Arial,sans-serif;margin-top:4px">${esc(l)}</div></td>`)
      return `<div style="text-align:${esc(p.align)}"><table role="presentation" cellpadding="0" cellspacing="0" style="display:inline-table"><tr>${cells.join('')}</tr></table></div>`
    }
    case 'menu': {
      const links = (p.items as { label: string; url: string }[]).map((it) => `<a href="${url(it.url, ctx)}" style="color:${esc(p.color)};text-decoration:${p.underline ? 'underline' : 'none'};font-weight:${p.bold ? 700 : 400}">${txt(esc(it.label), ctx)}</a>`)
      return `<div class="tx-${b.id}" style="text-align:${esc(p.align)};font-size:${esc(p.fontSize)}px;color:${esc(p.color)}">${links.join(`<span style="padding:0 10px;opacity:.6">${esc(p.separator)}</span>`)}</div>`
    }
    case 'table': {
      const cells = p.cells as string[][]
      const rows = Array.from({ length: Number(p.rowsN) || 0 }, (_, r) => {
        const head = p.headerRow && r === 0
        const tds = Array.from({ length: Number(p.colsN) || 0 }, (_, c) => `<${head ? 'th' : 'td'} style="border:1px solid ${esc(p.borderColor)};padding:${esc(p.cellPad)}px;text-align:left;font-size:${esc(p.fontSize)}px;color:${esc(p.color)};${head ? `background:${esc(p.headerBg)};font-weight:700;` : ''}">${txt(esc(cells[r]?.[c] ?? ''), ctx)}</${head ? 'th' : 'td'}>`)
        return `<tr>${tds.join('')}</tr>`
      })
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-family:inherit">${rows.join('')}</table>`
    }
    case 'feedback': {
      const faces = ['\u{1F620}', '\u{1F641}', '\u{1F610}', '\u{1F642}', '\u{1F60D}']
      const stars = [1, 2, 3, 4, 5].map((n) => `<a href="${esc(`https://mendeez.com/feedback?rating=${n}&c={{customer_id}}`)}" style="text-decoration:none;font-size:30px;padding:0 3px;color:${esc(p.color)}">${p.ratingType === 'emoji' ? faces[n - 1] : '&#9733;'}</a>`)
      return `<div style="text-align:${esc(p.align)}"><div style="font-size:16px;font-weight:600;color:${esc(p.textColor)};margin-bottom:8px">${txt(esc(p.question), ctx)}</div>${stars.join('')}</div>`
    }
    case 'html':
      return txt(safeHtml(p.code), ctx)
    case 'spacer':
      return `<div class="sp-${b.id}" style="height:${esc(p.height)}px;line-height:${esc(p.height)}px;font-size:1px">&nbsp;</div>`
    case 'coupon':
      return `<div style="text-align:${esc(p.align)}"><div style="display:inline-block;border:2px dashed ${esc(p.couponBorder)};background:${esc(p.couponBg)};color:${esc(p.couponColor)};padding:14px 28px;text-align:center"><div style="font-size:12px;opacity:.75;text-transform:uppercase;letter-spacing:1px">${txt(esc(p.label), ctx)}</div><div style="font:700 ${esc(p.fontSize)}px/1.4 'Courier New',monospace;letter-spacing:2px">${txt(esc(p.code), ctx)}</div><div style="font-size:12px;opacity:.75">${txt(esc(p.expiry), ctx)}</div></div></div>`
  }
}

/** One block (with its padding/border frame). */
export function renderBlock(b: Block, ctx: RenderCtx): string {
  const p = resolve(b, ctx.device)
  const m = b.mobile
  if (ctx.device !== 'responsive' && ((ctx.device === 'desktop' && b.hideDesktop) || (ctx.device === 'mobile' && b.hideMobile))) return ''
  if (ctx.mq) {
    const css: string[] = []
    if (['padT', 'padR', 'padB', 'padL'].some((k) => m[k] != null)) css.push(`.bk-${b.id}{padding:${sides({ ...b.props, ...m })}!important}`)
    const tx = ['fontSize', 'lineHeight', 'letterSpacing', 'align'].filter((k) => m[k] != null).map((k) => ({ fontSize: `font-size:${m[k]}px`, lineHeight: `line-height:${m[k]}`, letterSpacing: `letter-spacing:${m[k]}px`, align: `text-align:${m[k]}` }[k]))
    if (tx.length) css.push(`.tx-${b.id}{${tx.join('!important;')}!important}`)
    if (m.widthPct != null) css.push(`.im-${b.id}{width:${m.widthPct}%!important}`)
    if (m.height != null) css.push(`.sp-${b.id}{height:${m.height}px!important;line-height:${m.height}px!important}`)
    ctx.mq.push(...css)
  }
  const cls = `bk bk-${b.id} ${b.hideDesktop && ctx.device === 'responsive' ? 'hd' : ''} ${b.hideMobile && ctx.device === 'responsive' ? 'hm' : ''}`
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="${cls}"><tr><td class="bk-${b.id}" style="padding:${sides(p)};${p.bg ? `background:${esc(p.bg)};` : ''}${border(p)}">${inner(b, p, ctx)}</td></tr></table>`
}

export function renderRow(row: Row, body: P, ctx: RenderCtx): string {
  const p = resolve(row, ctx.device)
  if (ctx.device !== 'responsive' && ((ctx.device === 'desktop' && row.hideDesktop) || (ctx.device === 'mobile' && row.hideMobile))) return ''
  const weights = layoutOf(row.layout).weights
  const total = weights.reduce((a, b) => a + b, 0)
  const stacked = row.mobile.stack !== false
  const forceStack = ctx.device === 'mobile' && stacked
  const cols = row.columns.map((c, i) => {
    const w = `${(weights[i] / total) * 100}%`
    const content = c.blocks.map((b) => renderBlock(b, ctx)).join('') || '&nbsp;'
    return `<td class="col" width="${w}" valign="top" style="${forceStack ? 'display:block;width:100%;' : `width:${w};`}vertical-align:top;padding:${sides(c.props)};${c.props.bg ? `background:${esc(c.props.bg)};` : ''}${c.props.borderW > 0 ? `border:${esc(c.props.borderW)}px solid ${esc(c.props.borderColor)};` : ''}">${content}</td>`
  })
  const bgImg = p.bgImage ? `background-image:url('${esc(p.bgImage)}');background-size:cover;background-position:center;` : ''
  const cls = `rw ${stacked ? 'stack' : ''} ${row.hideDesktop && ctx.device === 'responsive' ? 'hd' : ''} ${row.hideMobile && ctx.device === 'responsive' ? 'hm' : ''}`
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="${cls}"><tr><td align="center" style="padding:${sides(p)};${p.bg ? `background:${esc(p.bg)};` : ''}${bgImg}"><table role="presentation" width="${esc(body.width)}" cellpadding="0" cellspacing="0" style="width:100%;max-width:${esc(body.width)}px;background:${esc(p.contentBg || body.contentBg)}"><tr>${cols.join('')}</tr></table></td></tr></table>`
}

export function renderFooter(body: P): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 16px;font:12px/1.6 Arial,sans-serif;color:#737373"><div style="max-width:${esc(body.width)}px">You are receiving this email because you subscribed at mendeez.com.<br>Mendeez, Lahore, Pakistan<br><a href="{{unsubscribe_url}}" style="color:#737373;text-decoration:underline">Unsubscribe</a> &nbsp;|&nbsp; <a href="https://mendeez.com/preferences" style="color:#737373">Manage preferences</a><div style="margin-top:12px"><img src="${BRAND_LOGO}" alt="Mendeez" height="14" style="height:14px;width:auto;opacity:.6"></div></div></td></tr></table>`
}

export function byteSize(s: string) {
  return new TextEncoder().encode(s).length
}

const BASE_CSS = `a{color:inherit}img{border:0;-ms-interpolation-mode:bicubic}.hd{}.hm{}@media (min-width:481px){.hd{display:none!important}}@media (max-width:480px){.hm{display:none!important}.rw.stack .col{display:block!important;width:100%!important}.bk,.rw table{width:100%!important}}`

export interface DocOpts { device?: Device; vars?: Record<string, string> | null; utm?: boolean; subject?: string }

/** Email clients need absolute image URLs: point root-relative brand assets at the current origin. */
const absolutize = (html: string) => html.replace(/(src=["'])(\/brand\/)/g, (_m, a: string, b: string) => a + (typeof window !== "undefined" ? window.location.origin : "https://mendeez.com") + b)

/** Full responsive HTML document. */
export function renderEmailHtml(doc: EmailDoc, opts: DocOpts = {}): string {
  const vars = opts.vars === undefined ? null : opts.vars ? { unsubscribe_url: 'https://mendeez.com/unsubscribe?t=preview', ...opts.vars } : null
  const mq: string[] = []
  const ctx: RenderCtx = { device: opts.device ?? 'responsive', vars, utm: opts.utm, mq }
  const preheader = doc.sender.preheader ? (vars ? fillTags(doc.sender.preheader, vars).text : doc.sender.preheader) : ''
  const subject = opts.subject ?? doc.sender.subject
  if (doc.customHtml) {
    return vars ? fillTags(safeHtml(doc.customHtml), escVars(vars)).text : safeHtml(doc.customHtml)
  }
  const rows = doc.rows.map((r) => renderRow(r, doc.body, ctx)).join('\n')
  const footer = vars ? fillTags(renderFooter(doc.body), escVars(vars)).text : renderFooter(doc.body)
  const b = doc.body
  return absolutize(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title>
<style>${BASE_CSS}${mq.length ? `@media (max-width:480px){${mq.join('')}}` : ''}</style></head>
<body style="margin:0;padding:0;background:${esc(b.bg)};font-family:${esc(b.fontFamily)};font-size:${esc(b.fontSize)}px;color:${esc(b.textColor)}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader)}</div>
<style>a{color:${esc(b.linkColor)}}</style>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${esc(b.bg)}"><tr><td align="center">
${rows}
${footer}
</td></tr></table></body></html>`)
}
