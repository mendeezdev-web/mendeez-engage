// Empty collections. Real data arrives from Supabase; nothing here is sample data.
import type { Campaign, Customer, EventDef, Journey, Product, Segment, Template, TimelineItem } from './types'

export const customers: Customer[] = []

export const timeline: TimelineItem[] = []

// Ready-made segment rule definitions. Sizes are computed from customers, so they start at 0.
export const segments: Segment[] = [
  { id: 's1', name: 'New customers', description: 'First order in the last 30 days', rules: ['Did Event: Complete Order', 'First order: in the last 30 days'], size: 0, reach: { email: 0, sms: 0, whatsapp: 0, push: 0 }, trend: [], updatedAt: '2026-12-20', prebuilt: true },
  { id: 's2', name: 'Repeat buyers', description: '2 or more orders', rules: ['Have Attribute: Total orders ≥ 2'], size: 0, reach: { email: 0, sms: 0, whatsapp: 0, push: 0 }, trend: [], updatedAt: '2026-12-20', prebuilt: true },
  { id: 's3', name: 'VIP', description: 'Top 10% by total spent', rules: ['Have Attribute: Total spent ≥ top 10%'], size: 0, reach: { email: 0, sms: 0, whatsapp: 0, push: 0 }, trend: [], updatedAt: '2026-12-20', prebuilt: true },
  { id: 's4', name: 'At risk', description: 'Last order 60 to 120 days ago', rules: ['Did Event: Complete Order, Date: between 60 and 120 days ago', 'AND Did not do Event: Complete Order, Date: in the last 59 days'], size: 0, reach: { email: 0, sms: 0, whatsapp: 0, push: 0 }, trend: [], updatedAt: '2026-12-20', prebuilt: true },
  { id: 's5', name: 'Lapsed', description: 'No order in 120+ days', rules: ['Did not do Event: Complete Order, Date: in the last 120 days'], size: 0, reach: { email: 0, sms: 0, whatsapp: 0, push: 0 }, trend: [], updatedAt: '2026-12-20', prebuilt: true },
  { id: 's6', name: 'Cart abandoners', description: 'Added to cart in the last 7 days, no order since', rules: ['Did Event: Added to Cart, in the last 7 days', 'AND Did not do Event: Complete Order, in the last 7 days'], size: 0, reach: { email: 0, sms: 0, whatsapp: 0, push: 0 }, trend: [], updatedAt: '2026-12-20', prebuilt: true },
  { id: 's7', name: 'High COD risk', description: 'Refused or returned 2 or more COD orders', rules: ['Have Attribute: COD refused + returned ≥ 2'], size: 0, reach: { email: 0, sms: 0, whatsapp: 0, push: 0 }, trend: [], updatedAt: '2026-12-20', prebuilt: true },
  { id: 's8', name: 'In-store only', description: 'Has bought at an outlet but never online', rules: ['Have Attribute: In-store orders ≥ 1', 'AND Online orders = 0'], size: 0, reach: { email: 0, sms: 0, whatsapp: 0, push: 0 }, trend: [], updatedAt: '2026-12-20', prebuilt: true },
  { id: 's9', name: 'Never bought', description: 'Subscribed or signed up, no order', rules: ['Did Event: Signed Up', 'AND Did not do Event: Complete Order'], size: 0, reach: { email: 0, sms: 0, whatsapp: 0, push: 0 }, trend: [], updatedAt: '2026-12-20', prebuilt: true },
  { id: 's10', name: '60+ days no order', description: 'Has ordered before, but not in the last 60 days', rules: ['Have Attribute: Total orders ≥ 1', 'AND Did not do Event: Complete Order, Date: in the last 60 days'], size: 0, reach: { email: 0, sms: 0, whatsapp: 0, push: 0 }, trend: [], updatedAt: '2026-12-20', prebuilt: true },
]

export const campaigns: Campaign[] = []

export const journeys: Journey[] = []

export const products: Product[] = []

// Standard event definitions (names and properties). Counts are derived from real events.
export const events: EventDef[] = [
  { name: 'Page Viewed', props: ['url', 'page_type', 'traffic_source', 'device'], count30d: 0, source: 'Website' },
  { name: 'Product Viewed', props: ['product', 'variant', 'category', 'collection', 'price'], count30d: 0, source: 'Website' },
  { name: 'Collection Viewed', props: ['collection'], count30d: 0, source: 'Website' },
  { name: 'Searched', props: ['search_term', 'results'], count30d: 0, source: 'Website' },
  { name: 'Added to Cart', props: ['product', 'variant', 'quantity', 'price', 'cart_total'], count30d: 0, source: 'Website' },
  { name: 'Checkout Started', props: ['items', 'cart_total'], count30d: 0, source: 'Shopify' },
  { name: 'Complete Order', props: ['order_id', 'items', 'categories', 'total', 'discount', 'payment_method', 'city'], count30d: 0, source: 'Shopify' },
  { name: 'Order Stage Changed', props: ['order_id', 'stage'], count30d: 0, source: 'OMS' },
  { name: 'Signed Up', props: ['source'], count30d: 0, source: 'Website' },
  { name: 'Message Delivered', props: ['channel', 'campaign_id'], count30d: 0, source: 'Messaging' },
]

export const templates: Template[] = []

export const dailySeries: { day: string; revenue: number; conversions: number; sent: number }[] = []

