export type WaCategory = 'marketing' | 'utility'
export type WaStatus = 'draft' | 'pending' | 'approved' | 'rejected'
export type HeaderType = 'none' | 'text' | 'image' | 'video' | 'document'
export interface WaButton { id: string; type: 'quick' | 'link' | 'call'; label: string; value: string }
export interface WaTemplate {
  name: string
  category: WaCategory
  language: 'English' | 'Urdu'
  header: { type: HeaderType; text: string; url: string; filename: string }
  body: string
  footer: string
  buttons: WaButton[]
  vars: Record<string, { field: string; fallback: string }>
  status: WaStatus
  rejectionReason?: string
  submittedAt?: string
}

export const VAR_FIELDS = [
  { value: 'first_name', label: 'First name' }, { value: 'name', label: 'Full name' }, { value: 'city', label: 'City' },
  { value: 'order_number', label: 'Order number' }, { value: 'order_total', label: 'Order total' }, { value: 'last_product', label: 'Last product bought' },
  { value: 'discount_code', label: 'Discount code' }, { value: 'product_link', label: 'Product link' }, { value: 'tracking_link', label: 'Tracking link' },
]

export function blankWa(): WaTemplate {
  return { name: 'new_template', category: 'marketing', language: 'English', header: { type: 'none', text: '', url: '', filename: '' }, body: 'Hi {{1}}, our new collection is here. Use code {{2}} to get 10% off your next order.', footer: 'Reply STOP to unsubscribe', buttons: [{ id: 'b1', type: 'link', label: 'Shop now', value: 'https://mendeez.com/collections/new' }], vars: {}, status: 'draft' }
}

const v = (field: string, fallback: string) => ({ field, fallback })
export function waForTemplate(id: string): WaTemplate {
  const b = blankWa()
  switch (id) {
    case 'tp1': return { ...b, name: 'cod_order_confirmation', category: 'utility', body: 'Hi {{1}}, please confirm your order {{2}} for Rs {{3}}. Reply with a button below to confirm or cancel.', footer: '', buttons: [{ id: 'q1', type: 'quick', label: 'Confirm order', value: '' }, { id: 'q2', type: 'quick', label: 'Cancel order', value: '' }], vars: { 1: v('first_name', 'there'), 2: v('order_number', 'your order'), 3: v('order_total', '0') }, status: 'approved' }
    case 'tp2': return { ...b, name: 'winter_launch', header: { type: 'image', text: '', url: 'https://placehold.co/800x420/e5e5e5/525252?text=Winter+Launch', filename: '' }, body: 'Our new winter kurta collection is here. Enjoy 15% off for 5 days with code {{1}}. Tap below to shop.', vars: { 1: v('discount_code', 'WINTER15') }, status: 'pending', submittedAt: '2026-12-10 11:20' }
    case 'tp3': return { ...b, name: 'order_shipped_ur', category: 'utility', language: 'Urdu', body: 'آپ کا آرڈر روانہ کر دیا گیا ہے {{1}}', footer: '', buttons: [{ id: 'l1', type: 'link', label: 'ٹریک کریں', value: 'https://mendeez.com/track' }], vars: { 1: v('tracking_link', 'https://mendeez.com/track') }, status: 'rejected', rejectionReason: 'Rejected by Meta: the template category does not match its content, and the body ends with a variable. Add text after the variable and review the category.', submittedAt: '2026-10-20 09:05' }
    case 'tp13': return { ...b, name: 'birthday_wish', body: 'Happy birthday {{1}}! Here is a gift from Mendeez: use code {{2}} for 20% off this week.', vars: { 1: v('first_name', 'friend'), 2: v('discount_code', 'BDAY20') }, status: 'approved' }
    case 'tp14': return { ...b, name: 'cart_reminder_ur', language: 'Urdu', body: 'آپ کی کارٹ آپ کا انتظار کر رہی ہے، {{1}}۔ ابھی آرڈر مکمل کریں۔', vars: { 1: v('first_name', 'دوست') }, buttons: [{ id: 'l1', type: 'link', label: 'کارٹ دیکھیں', value: 'https://mendeez.com/cart' }], status: 'pending', submittedAt: '2026-12-14 16:40' }
    default: return b
  }
}

export function varsOf(t: WaTemplate): string[] {
  const set = new Set<string>()
  for (const m of `${t.header.type === 'text' ? t.header.text : ''} ${t.body}`.matchAll(/\{\{(\d+)\}\}/g)) set.add(m[1])
  return Array.from(set).sort((a, b) => Number(a) - Number(b))
}

export function fillWa(text: string, t: WaTemplate, values: Record<string, string>) {
  return text.replace(/\{\{(\d+)\}\}/g, (_m, n: string) => {
    const map = t.vars[n]
    return (map && values[map.field]) || map?.fallback || `{{${n}}}`
  })
}

export interface Finding { id: string; level: 'high' | 'medium' | 'low'; title: string; detail: string }

/** "Likely to be rejected by Meta" checker (rule based simulation of the AI check). */
export function checkWa(t: WaTemplate): { risk: 'low' | 'medium' | 'high'; findings: Finding[] } {
  const f: Finding[] = []
  const add = (id: string, level: Finding['level'], title: string, detail: string) => f.push({ id, level, title, detail })
  const body = t.body.trim()
  const ids = varsOf(t)
  if (!/^[a-z0-9_]+$/.test(t.name)) add('name', 'high', 'Template name format', 'Use only lowercase letters, numbers and underscores, for example winter_launch.')
  if (body.length < 10) add('short', 'high', 'Body is too short', 'Meta expects a meaningful message. Add more text.')
  if (body.length > 1024) add('long', 'high', 'Body is over 1024 characters', `Currently ${body.length}. Shorten it.`)
  if (/^\{\{\d+\}\}/.test(body)) add('start-var', 'high', 'Body starts with a variable', 'Meta rejects templates that begin with a variable. Add text first, for example "Hi {{1}}".')
  if (/\{\{\d+\}\}[\s.!?,\u06D4\u060C]*$/.test(body)) add('end-var', 'high', 'Body ends with a variable', 'Meta rejects templates that end with a variable. Add a closing sentence after it.')
  if (/\{\{\d+\}\}\s*\{\{\d+\}\}/.test(body)) add('adjacent', 'high', 'Two variables are next to each other', 'Separate variables with words.')
  if (ids.some((n, i) => Number(n) !== i + 1)) add('seq', 'high', 'Variables are not numbered in order', 'Use {{1}}, {{2}}, {{3}} in order with no gaps.')
  const words = body.replace(/\{\{\d+\}\}/g, '').split(/\s+/).filter(Boolean).length
  if (ids.length && words < ids.length * 3) add('ratio', 'medium', 'Too many variables for the amount of text', 'Add more fixed text around the variables (about 3 words per variable).')
  ids.forEach((n) => { if (!t.vars[n]?.field) add('map-' + n, 'high', `Variable {{${n}}} is not mapped`, 'Map it to a profile or order field and set a fallback value.'); else if (!t.vars[n].fallback) add('fb-' + n, 'medium', `Variable {{${n}}} has no fallback`, 'Meta needs a sample value, and customers with an empty field would see a blank.') })
  if (t.category === 'utility' && /(\d+\s*%|discount|sale|offer|promo|limited time|buy now|free|deal|coupon|voucher|cashback)/i.test(`${body} ${t.footer}`)) add('promo', 'high', 'Promotional wording in a Utility template', 'Utility templates must be transactional. Meta will reject it or re-categorise it as Marketing. Switch the category to Marketing or remove the offer wording.')
  if (t.category === 'marketing' && /(order .*(confirm|shipped|delivered)|tracking|your order)/i.test(body) && !/(sale|offer|%|discount)/i.test(body)) add('util-hint', 'low', 'This looks like a Utility message', 'Order updates fit the Utility category, which is cheaper per message.')
  if ((body.match(/!/g) ?? []).length > 2) add('excl', 'medium', 'Too many exclamation marks', 'Excessive punctuation is a common rejection reason.')
  if ((body.match(/\b[A-Z]{4,}\b/g) ?? []).length >= 2) add('caps', 'medium', 'Too much capital lettering', 'Avoid writing whole words in capitals.')
  if ((body.match(/\p{Extended_Pictographic}/gu) ?? []).length > 3) add('emoji', 'low', 'Many emoji', 'Keep to one or two emoji.')
  if (/(bit\.ly|tinyurl|t\.co|goo\.gl|cutt\.ly)/i.test(`${body} ${t.buttons.map((b) => b.value).join(' ')}`)) add('short-url', 'high', 'Public URL shortener used', 'Meta rejects bit.ly style links. Use your own domain.')
  if (/(otp|password|cvv|card number|cnic|pin code)/i.test(body)) add('sensitive', 'high', 'Asks for sensitive information', 'Never ask customers to share passwords, card numbers, CNIC or PINs.')
  if (t.language === 'Urdu' && !/[\u0600-\u06FF]/.test(body)) add('lang', 'medium', 'Language mismatch', 'The language is Urdu but the body has no Urdu script. Meta checks the language matches.')
  if (t.language === 'English' && /[\u0600-\u06FF]/.test(body)) add('lang2', 'medium', 'Language mismatch', 'The language is English but the body contains Urdu script.')
  if (t.header.type === 'text' && t.header.text.length > 60) add('hlen', 'high', 'Header is over 60 characters', `Currently ${t.header.text.length}.`)
  if (t.header.type === 'text' && /[\n*_~]/.test(t.header.text)) add('hfmt', 'medium', 'Header has formatting', 'Header text cannot contain line breaks or formatting characters.')
  if (t.header.type === 'text' && !t.header.text.trim()) add('hempty', 'high', 'Header text is empty', 'Add header text or choose no header.')
  if (['image', 'video', 'document'].includes(t.header.type) && !t.header.url && !t.header.filename) add('hmedia', 'high', `Header ${t.header.type} is missing`, 'Add a sample file. Meta needs an example for media headers.')
  if (t.footer.length > 60) add('flen', 'high', 'Footer is over 60 characters', `Currently ${t.footer.length}.`)
  if (/\{\{\d+\}\}/.test(t.footer)) add('fvar', 'high', 'Footer has a variable', 'Footers cannot contain variables.')
  if (t.category === 'marketing' && !/stop|unsubscribe|opt.?out/i.test(`${body} ${t.footer} ${t.buttons.map((b) => b.label).join(' ')}`)) add('optout', 'low', 'No opt-out option', 'Marketing messages should offer a way to opt out, for example "Reply STOP to unsubscribe".')
  for (const b of t.buttons) {
    if (!b.label.trim()) add('bl-' + b.id, 'high', 'A button has no label', 'Every button needs a label (max 25 characters).')
    if (b.label.length > 25) add('bll-' + b.id, 'high', `Button "${b.label}" is too long`, 'Button labels are limited to 25 characters.')
    if (b.type === 'link' && !/^https:\/\//.test(b.value)) add('bu-' + b.id, 'high', `Button "${b.label}" needs an https link`, 'Website buttons must point to a secure https URL.')
    if (b.type === 'call' && !/^\+\d{8,15}$/.test(b.value.replace(/\s/g, ''))) add('bc-' + b.id, 'high', `Button "${b.label}" needs a valid number`, 'Use international format, for example +923001234567.')
  }
  if (t.buttons.some((b) => b.type === 'quick') && t.buttons.some((b) => b.type !== 'quick')) add('mix', 'medium', 'Quick replies mixed with link or call buttons', 'Meta groups these separately and often prefers not to mix them. Use one kind.')
  const high = f.filter((x) => x.level === 'high').length
  const med = f.filter((x) => x.level === 'medium').length
  return { risk: high ? 'high' : med ? 'medium' : 'low', findings: f.sort((a, b) => ({ high: 0, medium: 1, low: 2 }[a.level] - { high: 0, medium: 1, low: 2 }[b.level])) }
}

export function estCost(category: WaCategory, audience: number) {
  const per = category === 'marketing' ? 4.9 : 1.2 // Rs per message (mock Meta pricing for Pakistan)
  return { per, total: Math.round(per * audience) }
}
