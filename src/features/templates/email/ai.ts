// Simulated AI helpers for the email designer (no network; keyword driven drafts).
import { BRAND_LOGO } from '../data'
import { stripHtml, uid } from '../merge'
import { allBlocks, newBlock, newRow, removeBlock, type Block, type BlockType, type EmailDoc, type P, type Row } from './model'

const TYPE_WORDS: [RegExp, BlockType][] = [
  [/countdown|timer/, 'timer'], [/coupon|discount code|promo code|voucher/, 'coupon'], [/product/, 'products'],
  [/image|banner|photo|picture/, 'image'], [/button|cta/, 'button'], [/social/, 'social'], [/divider|line/, 'divider'],
  [/video/, 'video'], [/menu|navigation/, 'menu'], [/feedback|rating|survey/, 'feedback'], [/table/, 'table'],
  [/spacer|space/, 'spacer'], [/heading|title|headline/, 'heading'], [/paragraph|text/, 'paragraph'],
]
const COLORS: Record<string, string> = { red: '#dc2626', blue: '#2563eb', green: '#16a34a', black: '#111827', orange: '#ea580c', purple: '#7c3aed', pink: '#db2777' }

const URDU: [RegExp, string][] = [
  [/welcome/gi, 'خوش آمدید'], [/shop now/gi, 'ابھی خریدیں'], [/sale/gi, 'سیل'], [/off/gi, 'رعایت'], [/new/gi, 'نیا'], [/collection/gi, 'کلیکشن'], [/thank you/gi, 'شکریہ'], [/order/gi, 'آرڈر'],
]

function mkRow(blocks: Block[], layout = '1'): Row {
  return newRow(layout, () => uid('r'), blocks)
}
const withProps = (type: BlockType, props: P = {}): Block => { const b = newBlock(type); b.props = { ...b.props, ...props }; return b }

export function aiDraftDoc(prompt: string, doc: EmailDoc): { doc: EmailDoc; summary: string } {
  const p = prompt.toLowerCase()
  const editVerb = /^(add|insert|remove|delete|change|make|replace|shorten|translate|set|turn)\b/.test(p.trim()) || /urdu/.test(p) && doc.rows.length > 0
  if (editVerb && doc.rows.length > 0) {
    const edited = aiEdit(p, doc)
    if (edited) return edited
  }
  const pct = p.match(/(\d{1,2})\s*%/)?.[1]
  const days = p.match(/(\d+)\s*days?/)?.[1]
  const collection = /winter|kurta/.test(p) ? 'Winter 2026' : /new arrival|new in/.test(p) ? 'New Arrivals' : /bestsell/.test(p) ? 'Bestsellers' : /essential|shirt|trouser/.test(p) ? 'Essentials' : 'Winter 2026'
  const theme = /white friday|black friday|sale|clearance/.test(p) ? 'sale' : /welcome|new customer|sign/.test(p) ? 'welcome' : /cart|abandon/.test(p) ? 'cart' : /eid|festive/.test(p) ? 'eid' : /launch|new collection|arrival/.test(p) ? 'launch' : 'general'
  const titles: Record<string, string> = {
    sale: pct ? `${pct}% off, this week only` : 'Our biggest sale of the year', welcome: 'Welcome to Mendeez, {{first_name|friend}}', cart: 'You left something in your cart',
    eid: 'The Eid collection is here', launch: `Meet the new ${collection} collection`, general: 'Something new from Mendeez',
  }
  const body: Record<string, string> = {
    sale: 'Prices have dropped across the store. Grab your favourites before they are gone.', welcome: 'We are so happy to have you. Here is a little something to get you started.',
    cart: 'Your picks are still waiting. Complete your order before they sell out.', eid: 'Handcrafted pieces for every celebration, designed to be loved.',
    launch: 'Fresh designs, soft fabrics and a fit made for you.', general: 'Hi {{first_name|there}}, we have something we think you will love.',
  }
  const rows: Row[] = []
  rows.push(mkRow([withProps('image', { src: BRAND_LOGO, alt: 'Mendeez', widthPct: 40, padT: 20, padB: 20 })]))
  rows.push(mkRow([withProps('image', { src: `https://placehold.co/1200x500/262626/fafafa?text=${encodeURIComponent(titles[theme].slice(0, 24))}`, alt: titles[theme], padT: 0, padB: 0 })]))
  const main: Block[] = [withProps('heading', { html: titles[theme] }), withProps('paragraph', { html: body[theme], align: 'center' })]
  if (pct || /discount|code|voucher|off/.test(p) || theme === 'welcome') main.push(withProps('coupon', { label: pct ? `${pct}% off code` : 'Your exclusive code', expiry: days ? `Valid for ${days} days` : 'Valid for 7 days' }))
  if (days || theme === 'sale') main.push(withProps('timer', { target: '2026-12-25T23:59' }))
  main.push(withProps('button', { label: theme === 'cart' ? 'Return to my cart' : 'Shop now' }))
  rows.push(mkRow(main))
  rows.push(mkRow([withProps('products', { collection, count: 4, perRow: 2, rows: 2 })]))
  rows.push(mkRow([withProps('divider'), withProps('social')]))
  const sender = { ...doc.sender }
  if (!sender.subject) sender.subject = titles[theme]
  if (!sender.preheader) sender.preheader = body[theme].slice(0, 90)
  if (pct || /code|voucher/.test(p)) sender.useVoucher = true
  return { doc: { ...doc, sender, rows: doc.rows.length ? [...doc.rows, ...rows] : rows }, summary: `Drafted a ${theme} email with ${rows.length} sections${pct ? `, a ${pct}% code` : ''} and products from ${collection}.` }
}

function aiEdit(p: string, doc: EmailDoc): { doc: EmailDoc; summary: string } | null {
  const type = TYPE_WORDS.find(([re]) => re.test(p))?.[1]
  if (/^(remove|delete)/.test(p) && type) {
    const ids = allBlocks(doc).filter((b) => b.type === type).map((b) => b.id)
    if (!ids.length) return { doc, summary: `There is no ${type} block to remove.` }
    let d = doc
    for (const id of ids) d = removeBlock(d, id)
    d = { ...d, rows: d.rows.filter((r) => r.columns.some((c) => c.blocks.length)) }
    return { doc: d, summary: `Removed ${ids.length} ${type} block${ids.length > 1 ? 's' : ''}.` }
  }
  if (/^(add|insert)/.test(p) && type) {
    const block = withProps(type)
    return { doc: { ...doc, rows: [...doc.rows, mkRow([block])] }, summary: `Added a ${type} block at the bottom. Drag it where you want it.` }
  }
  const color = Object.keys(COLORS).find((c) => p.includes(c))
  if (color && /button/.test(p)) {
    let d = doc
    const n = allBlocks(doc).filter((b) => b.type === 'button')
    for (const b of n) d = { ...d, rows: d.rows.map((r) => ({ ...r, columns: r.columns.map((c) => ({ ...c, blocks: c.blocks.map((x) => (x.id === b.id ? { ...x, props: { ...x.props, btnBg: COLORS[color] } } : x)) })) })) }
    return { doc: d, summary: `Changed ${n.length} button${n.length === 1 ? '' : 's'} to ${color}.` }
  }
  if (/urdu/.test(p) || /shorten|shorter/.test(p)) {
    let n = 0
    const map = (b: Block): Block => {
      if (b.type !== 'heading' && b.type !== 'paragraph' && b.type !== 'button') return b
      const key = b.type === 'button' ? 'label' : 'html'
      const v = b.props[key] as string
      const nv = /urdu/.test(p) ? aiRewrite(v, 'urdu') : aiRewrite(v, 'shorten')
      if (nv !== v) n++
      return { ...b, props: { ...b.props, [key]: nv } }
    }
    const d = { ...doc, rows: doc.rows.map((r) => ({ ...r, columns: r.columns.map((c) => ({ ...c, blocks: c.blocks.map(map) })) })) }
    return { doc: d, summary: /urdu/.test(p) ? `Translated ${n} text blocks to Urdu where a translation was available.` : `Shortened ${n} text blocks.` }
  }
  return null
}

export function aiRewrite(text: string, mode: 'shorten' | 'friendly' | 'punchy' | 'urdu'): string {
  if (mode === 'shorten') {
    const plain = stripHtml(text)
    const first = plain.split(/(?<=[.!?])\s+/)[0]
    return first.length < plain.length ? first : plain.split(' ').slice(0, 8).join(' ')
  }
  if (mode === 'friendly') return /^hi\b|^hey\b/i.test(stripHtml(text)) ? text : `Hey {{first_name|there}}, ${stripHtml(text).replace(/^./, (c) => c.toLowerCase())}`
  if (mode === 'punchy') return stripHtml(text).replace(/[.!]+$/, '').toUpperCase() + '!'
  let out = text
  for (const [re, ur] of URDU) out = out.replace(re, ur)
  return out
}

export function aiEditBlock(b: Block, instruction: string): { block: Block; summary: string } {
  const i = instruction.toLowerCase()
  const key = b.type === 'button' ? 'label' : b.type === 'coupon' ? 'label' : b.type === 'feedback' ? 'question' : 'html'
  const textual = ['heading', 'paragraph', 'button', 'coupon', 'feedback'].includes(b.type)
  if (textual && typeof b.props[key] === 'string') {
    const mode = /urdu|translate/.test(i) ? 'urdu' : /short|trim|concise/.test(i) ? 'shorten' : /friend|warm|casual/.test(i) ? 'friendly' : /punch|bold|urgent|exclaim/.test(i) ? 'punchy' : null
    if (mode) return { block: { ...b, props: { ...b.props, [key]: aiRewrite(b.props[key], mode) } }, summary: `Rewrote this ${b.type} (${mode}).` }
  }
  const color = Object.keys(COLORS).find((c) => i.includes(c))
  if (color && b.type === 'button') return { block: { ...b, props: { ...b.props, btnBg: COLORS[color] } }, summary: `Set the button colour to ${color}.` }
  if (/space|padding|breath/.test(i)) return { block: { ...b, props: { ...b.props, padT: (b.props.padT ?? 0) + 10, padB: (b.props.padB ?? 0) + 10 } }, summary: 'Added breathing room above and below.' }
  if (/center|centre/.test(i) && 'align' in b.props) return { block: { ...b, props: { ...b.props, align: 'center' } }, summary: 'Centred the block.' }
  return { block: b, summary: 'No change made. Try "shorter", "friendlier", "translate to Urdu", "more punchy" or "add padding".' }
}

export function aiSubjectIdeas(doc: EmailDoc): string[] {
  const h = allBlocks(doc).find((b) => b.type === 'heading')
  const base = h ? stripHtml(h.props.html) : 'our latest collection'
  return [`${base}`, `{{first_name|Hi}}, ${base.toLowerCase()}`, `Don't miss out: ${base.toLowerCase()}`, `Just for you: ${base.toLowerCase()}`].map((s) => s.slice(0, 68))
}
