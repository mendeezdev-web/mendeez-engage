import { fillTags, isValidEmail, listTags, stripHtml } from '../merge'
import { allBlocks, type EmailDoc } from './model'
import { byteSize, pickProducts, renderEmailHtml, timerParts } from './render'

export interface Issue { id: string; severity: 'error' | 'warning'; title: string; detail: string; blockId?: string }

const okUrl = (u: string) => /^(https?:\/\/[^\s/]+\.[^\s]+|\{\{[^}]+\}\}.*)$/i.test(u.trim())

/** Design audit. When `vars` is given (a chosen customer / sample), empty personalization values are reported too. */
export function auditDoc(doc: EmailDoc, vars?: Record<string, string> | null): Issue[] {
  const out: Issue[] = []
  const add = (i: Issue) => out.push(i)
  const s = doc.sender
  if (!s.subject.trim()) add({ id: 'subject', severity: 'error', title: 'Subject line is empty', detail: 'Add a subject in Sender Details.' })
  else if (s.subject.length > 70) add({ id: 'subject-len', severity: 'warning', title: 'Subject is long', detail: `${s.subject.length} characters. Keep it under 60 so it is not cut off in the inbox.` })
  if (!s.preheader.trim()) add({ id: 'pre', severity: 'warning', title: 'Pre-header is empty', detail: 'Inbox apps will show the first line of the email instead.' })
  else if (s.preheader.length < 40 || s.preheader.length > 100) add({ id: 'pre-len', severity: 'warning', title: 'Pre-header length', detail: `${s.preheader.length} characters. Aim for 40 to 100.` })

  const blocks = allBlocks(doc)
  if (!doc.customHtml && !blocks.length) add({ id: 'empty', severity: 'error', title: 'The email has no content', detail: 'Drag blocks onto the canvas.' })

  const tagSeen = new Set<string>()
  const scan = (text: string, where: string, blockId?: string) => {
    for (const t of listTags(text)) {
      const key = t.tag + (t.fallback ?? '') + where
      if (tagSeen.has(key)) continue
      tagSeen.add(key)
      if (!t.fallback && t.tag !== 'unsubscribe_url') add({ id: 'tag-' + key + (blockId ?? ''), severity: 'warning', title: `{{${t.tag}}} has no fallback`, detail: `Used in ${where}. Customers with an empty ${t.tag} will see a blank. Use {{${t.tag}|fallback}}.`, blockId })
    }
  }
  scan(s.subject, 'the subject')
  scan(s.preheader, 'the pre-header')

  for (const b of blocks) {
    const p = b.props
    const label = b.type
    if (b.type === 'image') {
      if (!p.alt?.trim()) add({ id: 'alt-' + b.id, severity: 'warning', title: 'Image is missing alt text', detail: 'Add alt text so the image makes sense when images are blocked.', blockId: b.id })
      if (p.link && !okUrl(p.link)) add({ id: 'link-' + b.id, severity: 'error', title: 'Broken image link', detail: `"${p.link}" is not a valid URL.`, blockId: b.id })
    }
    if (b.type === 'button') {
      const bad = p.actionType === 'email' ? !isValidEmail(p.url) : p.actionType === 'phone' ? !/^\+?[\d\s-]{7,}$/.test(p.url) : !okUrl(p.url)
      if (bad) add({ id: 'link-' + b.id, severity: 'error', title: 'Broken button link', detail: `Button "${p.label}" has an invalid ${p.actionType === 'website' ? 'URL' : p.actionType}.`, blockId: b.id })
    }
    if ((b.type === 'heading' || b.type === 'paragraph')) {
      if (!stripHtml(p.html)) add({ id: 'empty-' + b.id, severity: 'warning', title: `Empty ${label}`, detail: 'This text block has no text.', blockId: b.id })
      if (p.link && !okUrl(p.link)) add({ id: 'link-' + b.id, severity: 'error', title: 'Broken text link', detail: `"${p.link}" is not a valid URL.`, blockId: b.id })
      scan(p.html, `a ${label} block`, b.id)
    }
    if (b.type === 'menu' || b.type === 'social') {
      for (const it of p.items as { url: string; label?: string; network?: string }[]) if (!okUrl(it.url)) add({ id: `link-${b.id}-${it.url}`, severity: 'error', title: `Broken ${label} link`, detail: `"${it.label ?? it.network}" points to "${it.url || '(empty)'}".`, blockId: b.id })
    }
    if (b.type === 'video' && p.sourceType === 'link' && !okUrl(p.url)) add({ id: 'link-' + b.id, severity: 'error', title: 'Broken video link', detail: `"${p.url}" is not a valid URL.`, blockId: b.id })
    if (b.type === 'timer' && timerParts(p.target, p.tz).ended) add({ id: 'timer-' + b.id, severity: 'warning', title: 'Timer has already ended', detail: 'The countdown date is in the past; customers will see the expired message.', blockId: b.id })
    if (b.type === 'coupon' && !s.useVoucher) add({ id: 'voucher-' + b.id, severity: 'warning', title: 'Coupon block without voucher system', detail: 'Turn on "Use voucher system" in Sender Details so each customer gets a unique code.', blockId: b.id })
    if (b.type === 'image' && !p.src) add({ id: 'img-' + b.id, severity: 'warning', title: 'Image block has no image', detail: 'Upload an image or paste an image URL. Empty images are shown as a grey placeholder.', blockId: b.id })
    if (b.type === 'products' && pickProducts(p).length === 0) add({ id: 'prodnone-' + b.id, severity: 'warning', title: 'Products block has no products', detail: 'Connect Shopify in Settings, then pick products or a collection.', blockId: b.id })
    if (b.type === 'coupon' || b.type === 'button' || b.type === 'table') scan(JSON.stringify(p), `a ${label} block`, b.id)
  }

  const html = renderEmailHtml(doc, { vars: null })
  if (!/href=["']?[^"'>]*unsubscribe/i.test(html)) add({ id: 'unsub', severity: 'error', title: 'Unsubscribe link is missing', detail: 'Every marketing email must contain an unsubscribe link.' })
  const size = byteSize(html)
  if (size > 102400) add({ id: 'size', severity: 'error', title: 'Email is very large', detail: `${(size / 1024).toFixed(0)} KB. Gmail clips emails over 102 KB.` })
  else if (size > 80000) add({ id: 'size', severity: 'warning', title: 'Email is getting large', detail: `${(size / 1024).toFixed(0)} KB. Gmail clips emails over 102 KB.` })

  if (vars) {
    const empties = new Set<string>()
    const all = [s.subject, s.preheader, JSON.stringify(blocks.map((b) => b.props))].join(' ')
    fillTags(all, vars).empty.forEach((t) => empties.add(t))
    for (const t of empties) add({ id: 'empty-var-' + t, severity: 'warning', title: `Empty variable: ${t}`, detail: `This profile has no value for {{${t}}} and no fallback is set, so it will render blank.` })
  }
  return out
}
