import { BRAND_LOGO } from '../data'
import { seedIds } from '../merge'
import { defaultBody, emptyDoc, newBlock, newColumn, newRow, type Block, type BlockType, type EmailDoc, type P, type Row } from './model'

interface H { b: (type: BlockType, props?: P, mobile?: P) => Block; row: (layout: string, ...cols: Block[][]) => Row }

function build(seed: string, sender: Partial<EmailDoc['sender']>, fn: (h: H) => Row[], body: P = {}): EmailDoc {
  const idg = seedIds(seed)
  const h: H = {
    b: (type, props = {}, mobile = {}) => { const x = newBlock(type, idg); x.props = { ...x.props, ...props }; x.mobile = mobile; return x },
    row: (layout, ...cols) => {
      const r = newRow(layout, idg)
      r.columns = r.columns.map((c, i) => ({ ...newColumn(idg, cols[i] ?? []), id: c.id }))
      return r
    },
  }
  const d = emptyDoc()
  return { ...d, body: { ...defaultBody(), ...body }, sender: { ...d.sender, ...sender }, rows: fn(h) }
}

const logo = (h: H) => h.row('1', [h.b('image', { src: BRAND_LOGO, alt: 'Mendeez', widthPct: 40, padT: 20, padB: 20 })])

export const READY_MADE: { id: string; name: string; desc: string; build: () => EmailDoc }[] = [
  {
    id: 'blank', name: 'Blank', desc: 'Start from an empty canvas', build: () => emptyDoc(),
  },
  {
    id: 'welcome', name: 'Welcome', desc: 'Greeting with a first order code',
    build: () => build('w', { subject: 'Welcome to Mendeez, {{first_name|there}}', preheader: 'Here is 10% off your first order, just for joining us.', useVoucher: true }, (h) => [
      logo(h),
      h.row('1', [h.b('image', { src: 'https://placehold.co/1200x600/d4d4d4/404040?text=Welcome', alt: 'Welcome to Mendeez', padT: 0, padB: 0 })]),
      h.row('1', [h.b('heading', { html: 'Welcome, {{first_name|friend}}' }), h.b('paragraph', { html: 'Thank you for joining Mendeez. Enjoy 10% off your first order with the code below.', align: 'center' }), h.b('coupon', { code: '{{discount_code|WELCOME10}}', expiry: 'Valid for 7 days' }), h.b('button', { label: 'Start shopping' })]),
      h.row('1', [h.b('products', { collection: 'Bestsellers', count: 2, perRow: 2 })]),
    ]),
  },
  {
    id: 'white-friday', name: 'Sale announcement', desc: 'Big banner, countdown and products',
    build: () => build('wf', { subject: 'White Friday starts now', preheader: 'Up to 50% off sitewide, only until midnight on Sunday.' }, (h) => [
      logo(h),
      h.row('1', [h.b('image', { src: 'https://placehold.co/1200x400/262626/fafafa?text=WHITE+FRIDAY', alt: 'White Friday sale banner', padT: 0, padB: 0 })]),
      h.row('1', [h.b('heading', { html: 'Up to 50% off sitewide' }), h.b('timer', { target: '2026-12-25T23:59' }), h.b('button', { label: 'Shop the sale', btnBg: '#dc2626' })]),
      h.row('1', [h.b('products', { collection: 'Winter 2026', count: 4, perRow: 2, rows: 2 }, { perRow: 1 })]),
    ]),
  },
  {
    id: 'abandoned-cart', name: 'Abandoned cart', desc: 'Remind customers about their cart',
    build: () => build('ac', { subject: 'You left something behind, {{first_name|friend}}', preheader: 'Your cart is waiting. Complete your order before it sells out.', useVoucher: true }, (h) => [
      logo(h),
      h.row('1', [h.b('heading', { html: 'Still thinking it over?' }), h.b('paragraph', { html: 'The items in your cart are selling fast. Come back and complete your order.', align: 'center' })]),
      h.row('1', [h.b('products', { source: 'selected', productIds: ['p1', 'p2'], perRow: 2, rows: 1 })]),
      h.row('1', [h.b('button', { label: 'Return to my cart', url: 'https://mendeez.com/cart' }), h.b('coupon', { label: 'Extra 5% off', code: '{{discount_code|CART5}}', expiry: 'Valid for 48 hours' })]),
    ]),
  },
  {
    id: 'eid', name: 'Festive collection', desc: 'Two column feature with products',
    build: () => build('eid', { subject: 'The Eid collection is here', preheader: 'Festive picks you will love, handcrafted for the season.' }, (h) => [
      logo(h),
      h.row('2', [h.b('image', { src: 'https://placehold.co/600x700/e7e5e4/44403c?text=Eid', alt: 'Eid collection model', padT: 0, padB: 0, padL: 0, padR: 0 })], [h.b('heading', { html: 'Eid Collection 2026', align: 'left', padT: 40 }), h.b('paragraph', { html: 'Embroidered kurtas, waistcoats and shawls for every celebration.' }), h.b('button', { label: 'Explore', align: 'left' })]),
      h.row('1', [h.b('divider'), h.b('menu')]),
      h.row('1', [h.b('social')]),
    ]),
  },
  {
    id: 'newsletter', name: 'Newsletter', desc: 'Text-first update with feedback',
    build: () => build('nl', { subject: 'This week at Mendeez', preheader: 'New arrivals, bestsellers and a quick question for you.' }, (h) => [
      logo(h),
      h.row('1', [h.b('heading', { html: 'This week at Mendeez', align: 'left' }), h.b('paragraph', { html: 'Hi {{first_name|there}}, here is what is new this week.' })]),
      h.row('3', [h.b('image', { src: 'https://placehold.co/400x400/e5e5e5/525252?text=One' })], [h.b('image', { src: 'https://placehold.co/400x400/e5e5e5/525252?text=Two' })], [h.b('image', { src: 'https://placehold.co/400x400/e5e5e5/525252?text=Three' })]),
      h.row('1', [h.b('feedback'), h.b('spacer')]),
    ]),
  },
]

const BY_TEMPLATE: Record<string, string> = { tp4: 'white-friday', tp7: 'welcome', tp8: 'abandoned-cart', tp9: 'eid' }

export function docForTemplate(id: string): EmailDoc {
  const fresh = id.startsWith('new') ? (id.split('-')[1] ?? 'blank') : null
  const rid = BY_TEMPLATE[id]
  const ready = READY_MADE.find((r) => r.id === (fresh ?? rid ?? id))
  return (ready ?? READY_MADE[0]).build()
}

export function seedSavedBlocks(): { id: string; name: string; row: Row }[] {
  const header = build('sh', {}, (h) => [logo(h)]).rows[0]
  const footer = build('sf', {}, (h) => [h.row('1', [h.b('divider'), h.b('social'), h.b('paragraph', { html: 'Mendeez, Lahore, Pakistan. Free delivery on orders over Rs 5,000.', align: 'center', fontSize: 12, color: '#737373' })])]).rows[0]
  return [{ id: 'sb1', name: 'Standard header', row: header }, { id: 'sb2', name: 'Standard footer', row: footer }]
}
