// Reference data for the template studio (library, designers, builders). No sample records.
import { customers } from '@/data/collections'
import type { Customer, Product, Template } from '@/data/types'

export interface CatalogProduct extends Product {
  sku: string
  description: string
  createdAt: string
  sales: number
}

// Products and collections come from Shopify. Until it is connected the catalog is empty.
export const catalog: CatalogProduct[] = []
export const collections: { id: string; name: string }[] = []

/** Official wordmark in public/brand. Root-relative so it loads in the editor; renderEmailHtml makes it absolute for real HTML. */
export const BRAND_LOGO = '/brand/mendeez-logo.png'

export const imageLibrary = [{ id: 'im5', name: 'Mendeez logo', url: BRAND_LOGO }]
export const productImages: { id: string; name: string; url: string }[] = catalog.map((p) => ({ id: 'pi' + p.id, name: p.title, url: p.image }))

const STARTER_DATE = '2026-12-20'

export const folders = ['Orders', 'Campaigns', 'Acquisition', 'Seasonal']

export const mergeTags = [
  { tag: 'name', label: 'Full name' },
  { tag: 'first_name', label: 'First name' },
  { tag: 'city', label: 'City' },
  { tag: 'email', label: 'Email' },
  { tag: 'phone', label: 'Phone' },
  { tag: 'last_product', label: 'Last product bought' },
  { tag: 'order_number', label: 'Order number' },
  { tag: 'order_total', label: 'Order total' },
  { tag: 'tracking_link', label: 'Tracking link' },
  { tag: 'discount_code', label: 'Discount code' },
]

export function customerVars(c: Customer | null): Record<string, string> {
  if (!c) return {}
  return {
    name: c.name,
    first_name: c.name.split(' ')[0],
    city: c.city,
    email: c.email ?? '',
    phone: c.phone,
    last_product: c.topCategories[0] ?? '',
    order_number: '',
    order_total: '',
    tracking_link: '',
    discount_code: '',
  }
}

/** Labelled placeholders for previews. They stand in for merge tags and are never real records. */
export const sampleVars: Record<string, string> = {
  name: 'Customer name', first_name: 'First name', city: 'City', email: 'customer@example.com', phone: 'Phone number',
  last_product: 'Product name', order_number: 'Order number', order_total: 'Order total', tracking_link: 'https://example.com/track', discount_code: 'DISCOUNT-CODE',
}

export { customers }

export const defaultTestList: string[] = []
export const defaultTestNumbers: string[] = []

/** Starter templates shipped with the product. Statuses are Draft: WhatsApp approval only exists once Meta reviews a submission. */
export const starterTemplates: Template[] = [
  { id: 'tp1', name: 'COD Order Confirmation', channel: 'whatsapp', folder: 'Orders', language: 'English', preview: 'Hi {{first_name}}, please confirm your order {{order_number}}. Reply with a button below to confirm or cancel.', updatedAt: STARTER_DATE },
  { id: 'tp2', name: 'New Collection Launch', channel: 'whatsapp', folder: 'Campaigns', language: 'English', preview: 'Our new collection is here. Use code {{discount_code}} at checkout. Tap below to shop.', updatedAt: STARTER_DATE },
  { id: 'tp3', name: 'Order Shipped (Urdu)', channel: 'whatsapp', folder: 'Orders', language: 'Urdu', preview: 'آپ کا آرڈر روانہ کر دیا گیا ہے {{tracking_link}}', updatedAt: STARTER_DATE },
  { id: 'tp4', name: 'Sale Announcement', channel: 'email', folder: 'Campaigns', language: 'English', subject: 'White Friday starts now', preview: 'A big banner, a countdown and products', updatedAt: STARTER_DATE },
  { id: 'tp7', name: 'Welcome Email', channel: 'email', folder: 'Acquisition', language: 'English', subject: 'Welcome to Mendeez, {{first_name|there}}', preview: 'A warm welcome and a code for the first order', updatedAt: STARTER_DATE },
  { id: 'tp8', name: 'Abandoned Cart Reminder', channel: 'email', folder: 'Orders', language: 'English', subject: 'You left something behind', preview: 'Your cart is waiting for you', updatedAt: STARTER_DATE },
  { id: 'tp9', name: 'Eid Collection', channel: 'email', folder: 'Seasonal', language: 'English', subject: 'The Eid collection is here', preview: 'Festive picks for the season', updatedAt: STARTER_DATE },
  { id: 'tp10', name: 'Order Shipped', channel: 'sms', folder: 'Orders', language: 'English', preview: 'MENDEEZ: Your order {{order_number}} is on its way. Track {{tracking_link}}', updatedAt: STARTER_DATE },
  { id: 'tp11', name: 'Back In Stock', channel: 'push', folder: 'Campaigns', language: 'English', subject: 'Back in stock', preview: '{{last_product}} is available again. Tap to shop.', updatedAt: STARTER_DATE },
  { id: 'tp12', name: 'Exit Intent Offer', channel: 'popup', folder: 'Acquisition', language: 'English', preview: 'Before you go, join us for news and offers', updatedAt: STARTER_DATE },
  { id: 'tp13', name: 'Birthday Wish', channel: 'whatsapp', folder: 'Campaigns', language: 'English', preview: 'Happy birthday {{first_name}}. Enjoy a gift from us.', updatedAt: STARTER_DATE },
  { id: 'tp14', name: 'Cart Reminder (Urdu)', channel: 'whatsapp', folder: 'Orders', language: 'Urdu', preview: 'آپ کی کارٹ آپ کا انتظار کر رہی ہے', updatedAt: STARTER_DATE },
]
