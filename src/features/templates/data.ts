// Mock data local to the template studio (library, designers, builders).
import { customers, products as baseProducts } from '@/data/mock'
import type { Customer, Product, Template } from '@/data/types'

export interface CatalogProduct extends Product {
  sku: string
  description: string
  createdAt: string
  sales: number
}

const img = (label: string) => `https://placehold.co/400x500/e5e5e5/525252?text=${encodeURIComponent(label)}`

const extra: CatalogProduct[] = [
  { id: 'p5', sku: 'MD-SHL-005', title: 'Pashmina Scarf', price: 2800, image: img('Scarf'), category: 'Shawls', collection: 'Winter 2026', inStock: true, description: 'Soft pashmina blend scarf.', createdAt: '2026-11-02', sales: 210 },
  { id: 'p6', sku: 'MD-WST-006', title: 'Embroidered Waistcoat', price: 7200, salePrice: 5760, image: img('Waistcoat'), category: 'Waistcoats', collection: 'Winter 2026', inStock: true, description: 'Hand embroidered festive waistcoat.', createdAt: '2026-11-10', sales: 140 },
  { id: 'p7', sku: 'MD-CHN-007', title: 'Chino Pants', price: 3600, image: img('Chinos'), category: 'Trousers', collection: 'Essentials', inStock: true, description: 'Stretch cotton chinos.', createdAt: '2026-09-01', sales: 320 },
  { id: 'p8', sku: 'MD-PLO-008', title: 'Polo Shirt', price: 2400, image: img('Polo'), category: 'Shirts', collection: 'Essentials', inStock: true, description: 'Pique cotton polo.', createdAt: '2026-08-14', sales: 410 },
  { id: 'p9', sku: 'MD-LWN-009', title: 'Printed Lawn Suit', price: 6500, image: img('Lawn Suit'), category: 'Suits', collection: 'New Arrivals', inStock: true, description: '3 piece printed lawn.', createdAt: '2026-12-15', sales: 35 },
  { id: 'p10', sku: 'MD-KHS-010', title: 'Classic Khussa', price: 2900, image: img('Khussa'), category: 'Footwear', collection: 'New Arrivals', inStock: false, description: 'Leather khussa with cushioned sole.', createdAt: '2026-12-12', sales: 58 },
  { id: 'p11', sku: 'MD-LNK-011', title: 'Linen Kurta', price: 4200, salePrice: 3570, image: img('Linen Kurta'), category: 'Kurta', collection: 'Bestsellers', inStock: true, description: 'Breathable linen kurta.', createdAt: '2026-06-02', sales: 880 },
  { id: 'p12', sku: 'MD-DUP-012', title: 'Cotton Dupatta', price: 1500, image: img('Dupatta'), category: 'Shawls', collection: 'Bestsellers', inStock: true, description: 'Lightweight cotton dupatta.', createdAt: '2026-05-21', sales: 640 },
]

export const catalog: CatalogProduct[] = [
  ...baseProducts.map((p, i) => ({ ...p, sku: `MD-BSE-00${i + 1}`, description: 'Mendeez signature piece.', createdAt: '2026-10-0' + (i + 1), sales: 300 - i * 40 })),
  ...extra,
]

export const collections = [
  { id: '101', name: 'Winter 2026' },
  { id: '102', name: 'Essentials' },
  { id: '103', name: 'New Arrivals' },
  { id: '104', name: 'Bestsellers' },
]

/** Official wordmark in public/brand. Root-relative so it loads in the editor; renderEmailHtml makes it absolute for real HTML. */
export const BRAND_LOGO = '/brand/mendeez-logo.png'

export const imageLibrary = [
  { id: 'im1', name: 'Winter hero', url: 'https://placehold.co/1200x600/d4d4d4/404040?text=Winter+Hero' },
  { id: 'im2', name: 'Sale banner', url: 'https://placehold.co/1200x400/262626/fafafa?text=Sale+Banner' },
  { id: 'im3', name: 'Lookbook 1', url: 'https://placehold.co/800x800/e5e5e5/525252?text=Lookbook+1' },
  { id: 'im4', name: 'Lookbook 2', url: 'https://placehold.co/800x800/f5f5f5/525252?text=Lookbook+2' },
  { id: 'im5', name: 'Mendeez logo', url: BRAND_LOGO },
  { id: 'im6', name: 'Eid collection', url: 'https://placehold.co/1200x600/e7e5e4/44403c?text=Eid+Collection' },
]
export const productImages = catalog.map((p) => ({ id: 'pi' + p.id, name: p.title, url: p.image }))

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
    order_number: c.totalOrders > 0 ? 'MD-10482' : '',
    order_total: c.totalOrders > 0 ? `Rs ${c.aov.toLocaleString('en-PK')}` : '',
    tracking_link: 'https://mendeez.com/track/MD-10482',
    discount_code: 'WELCOME-' + c.name.split(' ')[0].toUpperCase(),
  }
}

export const sampleVars: Record<string, string> = {
  name: 'Sample Customer', first_name: 'Sample', city: 'Lahore', email: 'sample@example.com', phone: '+92 300 0000000',
  last_product: 'Winter Kurta', order_number: 'MD-10001', order_total: 'Rs 5,900', tracking_link: 'https://mendeez.com/track/MD-10001', discount_code: 'SAMPLE15',
}

export { customers }

export const defaultTestList = ['sameer@mendeez.com', 'hira@mendeez.com', 'qa@mendeez.com']
export const defaultTestNumbers = ['+92 300 1112223', '+92 321 5556667']

export const extraTemplates: Template[] = [
  { id: 'tp7', name: 'Welcome Email', channel: 'email', folder: 'Acquisition', language: 'English', subject: 'Welcome to Mendeez, {{first_name|there}}', preview: 'Here is 10% off your first order', updatedAt: '2026-11-18' },
  { id: 'tp8', name: 'Abandoned Cart Reminder', channel: 'email', folder: 'Orders', language: 'English', subject: 'You left something behind', preview: 'Your cart is waiting for you', updatedAt: '2026-11-25' },
  { id: 'tp9', name: 'Eid Collection', channel: 'email', folder: 'Seasonal', language: 'English', subject: 'The Eid collection is here', preview: 'Festive picks you will love', updatedAt: '2026-12-05' },
  { id: 'tp10', name: 'Order Shipped', channel: 'sms', folder: 'Orders', language: 'English', preview: 'MENDEEZ: Your order {{order_number}} is on its way. Track {{tracking_link}}', updatedAt: '2026-10-12' },
  { id: 'tp11', name: 'Back In Stock', channel: 'push', folder: 'Campaigns', language: 'English', subject: 'Back in stock', preview: 'Your favourite kurta is available again. Tap to shop.', updatedAt: '2026-11-30' },
  { id: 'tp12', name: 'Exit Intent Offer', channel: 'popup', folder: 'Acquisition', language: 'English', preview: 'Take 10% off before you go', updatedAt: '2026-11-14' },
  { id: 'tp13', name: 'Birthday Wish', channel: 'whatsapp', folder: 'Campaigns', language: 'English', status: 'approved', preview: 'Happy birthday {{name}}. Enjoy a gift from us.', updatedAt: '2026-11-22' },
  { id: 'tp14', name: 'Cart Reminder (Urdu)', channel: 'whatsapp', folder: 'Orders', language: 'Urdu', status: 'pending', preview: 'آپ کی کارٹ آپ کا انتظار کر رہی ہے', updatedAt: '2026-12-14' },
]

export const WA_REJECTION: Record<string, string> = {
  tp3: 'Rejected by Meta: the template category does not match its content (Utility templates may not contain promotional language), and the Urdu body has a variable at the very end of the message.',
}

