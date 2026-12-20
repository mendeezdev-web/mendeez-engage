// Email designer document model: Email -> Rows -> Columns -> Blocks
import { uid } from '../merge'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type P = Record<string, any>

export type BlockType =
  | 'heading' | 'paragraph' | 'button' | 'image' | 'products' | 'video' | 'social' | 'divider'
  | 'timer' | 'menu' | 'table' | 'feedback' | 'html' | 'spacer' | 'coupon'

export interface Block { id: string; type: BlockType; props: P; mobile: P; hideDesktop: boolean; hideMobile: boolean }
export interface Column { id: string; blocks: Block[]; props: P }
export interface Row { id: string; layout: string; columns: Column[]; props: P; mobile: P; hideDesktop: boolean; hideMobile: boolean }
export interface Sender { fromName: string; fromLocal: string; subject: string; preheader: string; useVoucher: boolean }
export interface EmailDoc { body: P; rows: Row[]; sender: Sender; customHtml?: string }

export const FROM_DOMAIN = 'mendeez.com'

export const LAYOUTS: { id: string; weights: number[] }[] = [
  { id: '1', weights: [1] },
  { id: '2', weights: [1, 1] },
  { id: '3', weights: [1, 1, 1] },
  { id: '4', weights: [1, 1, 1, 1] },
  { id: '1-2', weights: [1, 2] },
  { id: '2-1', weights: [2, 1] },
  { id: '1-3', weights: [1, 3] },
  { id: '3-1', weights: [3, 1] },
]
export const layoutOf = (id: string) => LAYOUTS.find((l) => l.id === id) ?? LAYOUTS[0]

export const BLOCK_META: { type: BlockType; label: string; desc: string }[] = [
  { type: 'heading', label: 'Heading', desc: 'Title text' },
  { type: 'paragraph', label: 'Paragraph', desc: 'Body text' },
  { type: 'button', label: 'Button', desc: 'Call to action' },
  { type: 'image', label: 'Image', desc: 'Upload, library or URL' },
  { type: 'products', label: 'Products', desc: 'Live from Shopify' },
  { type: 'video', label: 'Video', desc: 'Thumbnail with play icon' },
  { type: 'social', label: 'Social', desc: 'Social icons' },
  { type: 'divider', label: 'Divider', desc: 'Horizontal line' },
  { type: 'timer', label: 'Timer', desc: 'Countdown' },
  { type: 'menu', label: 'Menu', desc: 'Row of links' },
  { type: 'table', label: 'Table', desc: 'Rows and columns' },
  { type: 'feedback', label: 'Customer Feedback', desc: 'Star or emoji rating' },
  { type: 'html', label: 'HTML', desc: 'Custom code' },
  { type: 'spacer', label: 'Spacer', desc: 'Vertical space' },
  { type: 'coupon', label: 'Coupon Code', desc: 'Unique discount code' },
]

const pad = (t = 10, r = 20, b = 10, l = 20): P => ({ padT: t, padR: r, padB: b, padL: l })
const frame = (): P => ({ bg: '', borderW: 0, borderColor: '#d4d4d4', borderStyle: 'solid' })

export function defaultProps(type: BlockType): P {
  const base = { ...pad(), ...frame() }
  switch (type) {
    case 'heading':
      return { ...base, html: 'Your heading here', level: 2, fontFamily: '', fontSize: 28, fontWeight: 700, color: '#111827', lineHeight: 1.3, letterSpacing: 0, align: 'center', link: '' }
    case 'paragraph':
      return { ...base, html: 'Write something compelling for {{first_name|there}}. Click to edit this text directly on the canvas.', fontFamily: '', fontSize: 15, fontWeight: 400, color: '#374151', lineHeight: 1.6, letterSpacing: 0, align: 'left', link: '' }
    case 'button':
      return { ...base, ...pad(12, 20, 12, 20), label: 'Shop now', actionType: 'website', url: 'https://mendeez.com/collections/new-arrivals', newTab: true, btnBg: '#111827', btnColor: '#ffffff', widthMode: 'auto', widthPct: 60, fontSize: 15, fontWeight: 600, lineHeight: 1.2, letterSpacing: 0, align: 'center', bpT: 12, bpR: 28, bpB: 12, bpL: 28, bW: 0, bColor: '#111827', rTL: 6, rTR: 6, rBR: 6, rBL: 6 }
    case 'image':
      return { ...base, ...pad(0, 0, 0, 0), src: 'https://placehold.co/1200x600/d4d4d4/404040?text=Image', alt: '', link: '', widthPct: 100, align: 'center', radius: 0 }
    case 'products':
      return { ...base, source: 'collection', productIds: ['p1', 'p2', 'p3', 'p4'], collection: 'Winter 2026', count: 4, sort: 'collection', rows: 1, perRow: 2, showImage: true, showName: true, showPrice: true, showSale: true, showBadge: true, showDesc: false, showButton: true, buttonText: 'Shop now', btnBg: '#111827', btnColor: '#ffffff', btnRadius: 6, skipOOS: true, gap: 12, imageRatio: 'portrait', align: 'center', fontFamily: '', fontSize: 14, color: '#111827' }
    case 'video':
      return { ...base, sourceType: 'link', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', fileName: '', thumb: 'https://placehold.co/1200x675/262626/fafafa?text=Video', widthPct: 100, align: 'center', radius: 0, playStyle: 'circle', tracking: true }
    case 'social':
      return { ...base, items: [{ network: 'instagram', url: 'https://instagram.com/mendeez' }, { network: 'facebook', url: 'https://facebook.com/mendeez' }, { network: 'whatsapp', url: 'https://wa.me/923001234567' }], style: 'circle', size: 32, spacing: 8, align: 'center' }
    case 'divider':
      return { ...base, lineStyle: 'solid', thickness: 1, color: '#d4d4d4', widthPct: 100, align: 'center' }
    case 'timer':
      return { ...base, target: '2026-12-25T23:59', tz: 'Asia/Karachi', timerBg: '#111827', timerColor: '#ffffff', labelColor: '#737373', showDays: true, labels: { d: 'Days', h: 'Hours', m: 'Mins', s: 'Secs' }, expiredText: 'This offer has ended.', align: 'center', savedName: '' }
    case 'menu':
      return { ...base, items: [{ label: 'Shop', url: 'https://mendeez.com/collections/all' }, { label: 'New In', url: 'https://mendeez.com/collections/new' }, { label: 'Sale', url: 'https://mendeez.com/collections/sale' }], separator: '|', fontSize: 14, color: '#111827', bold: true, underline: false, align: 'center' }
    case 'table':
      return { ...base, rowsN: 3, colsN: 3, headerRow: true, cells: [['Item', 'Qty', 'Price'], ['Winter Kurta', '1', 'Rs 4,900'], ['Wool Shawl', '1', 'Rs 3,800']], borderColor: '#d4d4d4', cellPad: 8, headerBg: '#f5f5f5', fontSize: 14, color: '#111827' }
    case 'feedback':
      return { ...base, question: 'How was your experience with us?', ratingType: 'stars', color: '#f59e0b', align: 'center', textColor: '#111827' }
    case 'html':
      return { ...base, code: '<div style="text-align:center;padding:12px;font-family:Arial,sans-serif">Custom HTML here</div>' }
    case 'spacer':
      return { padT: 0, padR: 0, padB: 0, padL: 0, ...frame(), height: 24 }
    case 'coupon':
      return { ...base, label: 'Your exclusive code', code: '{{discount_code|WELCOME10}}', expiry: 'Valid for 5 days', couponBg: '#fafafa', couponColor: '#111827', couponBorder: '#111827', fontSize: 24, align: 'center' }
  }
}

export function newBlock(type: BlockType, idg: () => string = () => uid('b')): Block {
  return { id: idg(), type, props: defaultProps(type), mobile: {}, hideDesktop: false, hideMobile: false }
}

export function newColumn(idg: () => string = () => uid('c'), blocks: Block[] = []): Column {
  return { id: idg(), blocks, props: { bg: '', padT: 0, padR: 0, padB: 0, padL: 0, borderW: 0, borderColor: '#d4d4d4' } }
}

export function newRow(layout = '1', idg: () => string = () => uid('r'), blocksFirst: Block[] = []): Row {
  const l = layoutOf(layout)
  return {
    id: idg(), layout: l.id,
    columns: l.weights.map((_, i) => newColumn(idg, i === 0 ? blocksFirst : [])),
    props: { bg: '', contentBg: '', bgImage: '', padT: 0, padR: 0, padB: 0, padL: 0 },
    mobile: { stack: true }, hideDesktop: false, hideMobile: false,
  }
}

export function defaultBody(): P {
  return { width: 600, bg: '#f4f4f5', contentBg: '#ffffff', fontFamily: 'Arial, Helvetica, sans-serif', textColor: '#374151', linkColor: '#2563eb', fontSize: 15 }
}

export function emptyDoc(): EmailDoc {
  return { body: defaultBody(), rows: [], sender: { fromName: 'Mendeez', fromLocal: 'hello', subject: '', preheader: '', useVoucher: false } }
}

// ---- tree helpers (immutable) ----
export function cloneRow(row: Row, idg: () => string = () => uid('r')): Row {
  return {
    ...row, id: idg(),
    props: { ...row.props }, mobile: { ...row.mobile },
    columns: row.columns.map((c) => ({ ...c, id: idg(), props: { ...c.props }, blocks: c.blocks.map((b) => cloneBlock(b, idg)) })),
  }
}
export function cloneBlock(b: Block, idg: () => string = () => uid('b')): Block {
  return { ...b, id: idg(), props: JSON.parse(JSON.stringify(b.props)), mobile: JSON.parse(JSON.stringify(b.mobile)) }
}

export function findBlock(doc: EmailDoc, id: string) {
  for (let ri = 0; ri < doc.rows.length; ri++) {
    const row = doc.rows[ri]
    for (let ci = 0; ci < row.columns.length; ci++) {
      const bi = row.columns[ci].blocks.findIndex((b) => b.id === id)
      if (bi >= 0) return { ri, ci, bi, row, column: row.columns[ci], block: row.columns[ci].blocks[bi] }
    }
  }
  return null
}

export function updateBlock(doc: EmailDoc, id: string, fn: (b: Block) => Block): EmailDoc {
  return { ...doc, rows: doc.rows.map((r) => ({ ...r, columns: r.columns.map((c) => ({ ...c, blocks: c.blocks.map((b) => (b.id === id ? fn(b) : b)) })) })) }
}
export function updateRow(doc: EmailDoc, id: string, fn: (r: Row) => Row): EmailDoc {
  return { ...doc, rows: doc.rows.map((r) => (r.id === id ? fn(r) : r)) }
}
export function removeBlock(doc: EmailDoc, id: string): EmailDoc {
  return { ...doc, rows: doc.rows.map((r) => ({ ...r, columns: r.columns.map((c) => ({ ...c, blocks: c.blocks.filter((b) => b.id !== id) })) })) }
}
export function insertBlock(doc: EmailDoc, columnId: string, block: Block, index?: number): EmailDoc {
  return {
    ...doc,
    rows: doc.rows.map((r) => ({
      ...r,
      columns: r.columns.map((c) => {
        if (c.id !== columnId) return c
        const blocks = [...c.blocks]
        blocks.splice(index ?? blocks.length, 0, block)
        return { ...c, blocks }
      }),
    })),
  }
}
export function findColumn(doc: EmailDoc, columnId: string) {
  for (const row of doc.rows) {
    const ci = row.columns.findIndex((c) => c.id === columnId)
    if (ci >= 0) return { row, column: row.columns[ci], ci }
  }
  return null
}

/** Change a row's layout, moving blocks of removed columns into the last remaining column. */
export function relayout(row: Row, layout: string, idg: () => string = () => uid('c')): Row {
  const l = layoutOf(layout)
  const cols = row.columns.slice(0, l.weights.length)
  const overflow = row.columns.slice(l.weights.length).flatMap((c) => c.blocks)
  while (cols.length < l.weights.length) cols.push(newColumn(idg))
  if (overflow.length) cols[cols.length - 1] = { ...cols[cols.length - 1], blocks: [...cols[cols.length - 1].blocks, ...overflow] }
  return { ...row, layout: l.id, columns: cols }
}

export function allBlocks(doc: EmailDoc): Block[] {
  return doc.rows.flatMap((r) => r.columns.flatMap((c) => c.blocks))
}

export function resolve(item: { props: P; mobile: P }, device: 'desktop' | 'mobile' | 'responsive'): P {
  return device === 'mobile' ? { ...item.props, ...item.mobile } : item.props
}
