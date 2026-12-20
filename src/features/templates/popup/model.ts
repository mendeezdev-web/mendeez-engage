import { seedIds, uid } from '../merge'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type P = Record<string, any>
export type PopupFormat = 'centre' | 'fullscreen' | 'slidein' | 'bar' | 'teaser'
export type ElType = 'text' | 'image' | 'button' | 'countdown' | 'discount' | 'field' | 'products'
export type FieldKind = 'name' | 'email' | 'phone' | 'birthday' | 'gender' | 'consent'

export interface PopupEl { id: string; type: ElType; props: P }
export interface PopupDoc {
  format: PopupFormat
  slidePos: 'bottom-right' | 'bottom-left'
  barPos: 'top' | 'bottom'
  width: number
  bg: string
  color: string
  radius: number
  overlay: boolean
  closeButton: boolean
  teaserLabel: string
  elements: PopupEl[]
  successHeading: string
  successMessage: string
  successCode: string
  sendVia: { whatsapp: boolean; sms: boolean; email: boolean }
}

export const FORMATS: { id: PopupFormat; label: string; desc: string }[] = [
  { id: 'centre', label: 'Centre', desc: 'Pop-up in the middle of the page' },
  { id: 'fullscreen', label: 'Full screen', desc: 'Covers the whole page' },
  { id: 'slidein', label: 'Slide-in', desc: 'Small box in a corner' },
  { id: 'bar', label: 'Top or bottom bar', desc: 'Thin banner' },
  { id: 'teaser', label: 'Teaser tab', desc: 'Small tab that opens the pop-up' },
]

export const EL_META: { type: ElType; label: string }[] = [
  { type: 'text', label: 'Text' }, { type: 'image', label: 'Image' }, { type: 'button', label: 'Button' }, { type: 'countdown', label: 'Countdown' },
  { type: 'discount', label: 'Discount code' }, { type: 'field', label: 'Form field' }, { type: 'products', label: 'Products' },
]
export const FIELD_KINDS: { id: FieldKind; label: string }[] = [
  { id: 'name', label: 'Name' }, { id: 'email', label: 'Email' }, { id: 'phone', label: 'Phone' }, { id: 'birthday', label: 'Birthday' }, { id: 'gender', label: 'Gender' }, { id: 'consent', label: 'Consent checkbox' },
]

export function defaultEl(type: ElType, field?: FieldKind): P {
  switch (type) {
    case 'text': return { text: 'Get 10% off your first order', fontSize: 24, weight: 700, color: '', align: 'center' }
    case 'image': return { src: 'https://placehold.co/600x300/e5e5e5/525252?text=Image', alt: '', widthPct: 100, radius: 8, align: 'center' }
    case 'button': return { label: 'Get my code', action: 'submit', url: 'https://mendeez.com', bg: '#111827', textColor: '#ffffff', radius: 8, fullWidth: true }
    case 'countdown': return { target: '2026-12-25T23:59', bg: '#111827', textColor: '#ffffff', labels: true }
    case 'discount': return { label: 'Your code', code: 'WELCOME10', expiry: 'Valid for 7 days', bg: '#fafafa', border: '#111827', textColor: '#111827' }
    case 'products': return { collection: 'Bestsellers', count: 2, perRow: 2, showPrice: true, showButton: false, buttonText: 'Shop' }
    case 'field': {
      const f = field ?? 'email'
      const label = FIELD_KINDS.find((k) => k.id === f)!.label
      return { field: f, label: f === 'consent' ? '' : label, placeholder: f === 'email' ? 'you@example.com' : f === 'phone' ? '+92 3xx xxxxxxx' : f === 'name' ? 'Your name' : '', required: f === 'email' || f === 'consent', consentText: 'I agree to receive offers by email, SMS and WhatsApp.', consentChannel: 'all' }
    }
  }
}

export function newEl(type: ElType, field?: FieldKind, idg: () => string = () => uid('e')): PopupEl {
  return { id: idg(), type, props: defaultEl(type, field) }
}

export function blankPopup(): PopupDoc {
  const idg = seedIds('pe')
  return {
    format: 'centre', slidePos: 'bottom-right', barPos: 'top', width: 420, bg: '#ffffff', color: '#111827', radius: 12, overlay: true, closeButton: true, teaserLabel: 'Get 10% off',
    elements: [
      newEl('text', undefined, idg),
      { ...newEl('text', undefined, idg), props: { ...defaultEl('text'), text: 'Join Mendeez and enjoy 10% off your first order.', fontSize: 14, weight: 400 } },
      newEl('field', 'email', idg), newEl('field', 'consent', idg), newEl('button', undefined, idg),
    ],
    successHeading: 'You are in', successMessage: 'Use this code at checkout. We also sent it to you.', successCode: 'WELCOME10', sendVia: { whatsapp: true, sms: false, email: true },
  }
}

export function popupForTemplate(id: string): PopupDoc {
  const d = blankPopup()
  const idg = seedIds('pq')
  if (id === 'tp12') {
    return { ...d, teaserLabel: 'Before you go', elements: [
      { ...newEl('text', undefined, idg), props: { ...defaultEl('text'), text: 'Before you go', fontSize: 28 } },
      { ...newEl('text', undefined, idg), props: { ...defaultEl('text'), text: 'Take 10% off your order today.', fontSize: 15, weight: 400 } },
      newEl('discount', undefined, idg), { ...newEl('button', undefined, idg), props: { ...defaultEl('button'), label: 'Continue shopping', action: 'close' } },
    ] }
  }
  if (id === 'tp6') {
    return { ...d, elements: [newEl('image', undefined, idg), ...d.elements.slice(0, 1), newEl('field', 'name', idg), ...d.elements.slice(2)] }
  }
  return d
}
