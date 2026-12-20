import type { Campaign, Customer, EventDef, Journey, Product, Segment, Template, TimelineItem } from './types'

const optIn = (on = true) => ({ optedIn: on, date: '2026-03-14', source: 'Checkout checkbox' })

export const customers: Customer[] = [
  { id: 'c1', name: 'Ayesha Khan', phone: '+92 300 1234567', email: 'ayesha@example.com', city: 'Lahore', gender: 'female', language: 'English', birthday: '1993-01-08', signupDate: '2024-02-11', totalOrders: 9, totalSpent: 84500, aov: 9389, firstOrder: '2024-02-11', lastOrder: '2026-12-02', channelMix: 'both', codOrders: 5, codRefused: 0, codReturnRate: 0, topCategories: ['Kurta', 'Shawls'], rfm: { r: 5, f: 4, m: 5 }, lifecycle: 'active', consent: { whatsapp: optIn(), sms: optIn(), email: optIn(), push: optIn(false), popup: optIn() }, segments: ['VIP', 'Repeat buyers'] },
  { id: 'c2', name: 'Bilal Ahmed', phone: '+92 321 7654321', email: 'bilal.a@example.com', city: 'Karachi', gender: 'male', language: 'Urdu', signupDate: '2025-06-20', totalOrders: 3, totalSpent: 21800, aov: 7266, firstOrder: '2025-06-20', lastOrder: '2026-09-18', channelMix: 'online', codOrders: 3, codRefused: 2, codReturnRate: 66, topCategories: ['Shirts'], rfm: { r: 2, f: 3, m: 2 }, lifecycle: 'at-risk', consent: { whatsapp: optIn(), sms: optIn(), email: optIn(false), push: optIn(false), popup: optIn(false) }, segments: ['At risk', 'High COD risk'] },
  { id: 'c3', name: 'Fatima Noor', phone: '+92 333 5551234', city: 'Islamabad', gender: 'female', language: 'English', signupDate: '2026-11-25', totalOrders: 1, totalSpent: 6400, aov: 6400, firstOrder: '2026-11-28', lastOrder: '2026-11-28', channelMix: 'online', codOrders: 0, codRefused: 0, codReturnRate: 0, topCategories: ['Winter'], rfm: { r: 5, f: 1, m: 2 }, lifecycle: 'new', consent: { whatsapp: optIn(), sms: optIn(), email: optIn(false), push: optIn(false), popup: optIn() }, segments: ['New customers'] },
  { id: 'c4', name: 'Usman Raza', phone: '+92 345 9087654', email: 'usman.r@example.com', city: 'Faisalabad', gender: 'male', language: 'English', signupDate: '2023-08-02', totalOrders: 6, totalSpent: 47200, aov: 7866, firstOrder: '2023-08-02', lastOrder: '2026-04-10', channelMix: 'in-store', codOrders: 0, codRefused: 0, codReturnRate: 0, topCategories: ['Trousers', 'Shirts'], rfm: { r: 1, f: 4, m: 4 }, lifecycle: 'lapsed', consent: { whatsapp: optIn(), sms: optIn(), email: optIn(), push: optIn(false), popup: optIn(false) }, segments: ['Lapsed', 'In-store only'] },
  { id: 'c5', name: 'Sana Malik', phone: '+92 302 4445566', email: 'sana.m@example.com', city: 'Lahore', gender: 'female', language: 'Urdu', signupDate: '2025-01-15', totalOrders: 4, totalSpent: 33900, aov: 8475, firstOrder: '2025-01-15', lastOrder: '2026-10-05', channelMix: 'online', codOrders: 4, codRefused: 1, codReturnRate: 25, topCategories: ['Kurta'], rfm: { r: 3, f: 3, m: 3 }, lifecycle: 'active', consent: { whatsapp: optIn(), sms: optIn(false), email: optIn(), push: optIn(), popup: optIn() }, segments: ['Repeat buyers', 'Cart abandoners'] },
]

export const timeline: TimelineItem[] = [
  { id: 't1', at: '2026-12-02 18:40', kind: 'order', title: 'Order #MD-10482 delivered', detail: 'Rs 9,800 · COD · Lahore' },
  { id: 't2', at: '2026-12-01 11:05', kind: 'message', title: 'Shipped update', detail: 'Delivered · Read', channel: 'whatsapp' },
  { id: 't3', at: '2026-11-28 20:12', kind: 'order', title: 'Order #MD-10482 placed', detail: '2 items · Rs 9,800' },
  { id: 't4', at: '2026-11-28 20:13', kind: 'message', title: 'COD confirmation', detail: 'Customer replied: Confirm', channel: 'whatsapp' },
  { id: 't5', at: '2026-11-27 21:30', kind: 'event', title: 'Added to Cart', detail: 'Winter Kurta · Rs 4,900' },
  { id: 't6', at: '2026-11-27 21:22', kind: 'event', title: 'Product Viewed', detail: 'Winter Kurta' },
]

export const segments: Segment[] = [
  { id: 's1', name: 'New customers', description: 'First order in the last 30 days', rules: ['Did Event: Complete Order', 'First order: in the last 30 days'], size: 2140, reach: { email: 1500, sms: 2100, whatsapp: 2090, push: 90 }, trend: [1800, 1900, 1950, 2050, 2100, 2140], updatedAt: '2026-12-20', prebuilt: true },
  { id: 's2', name: 'Repeat buyers', description: '2 or more orders', rules: ['Have Attribute: Total orders ≥ 2'], size: 9860, reach: { email: 7200, sms: 9800, whatsapp: 9700, push: 410 }, trend: [8800, 9100, 9300, 9500, 9700, 9860], updatedAt: '2026-12-20', prebuilt: true },
  { id: 's3', name: 'VIP', description: 'Top 10% by total spent', rules: ['Have Attribute: Total spent ≥ top 10%'], size: 3730, reach: { email: 3100, sms: 3720, whatsapp: 3690, push: 160 }, trend: [3500, 3560, 3600, 3650, 3700, 3730], updatedAt: '2026-12-20', prebuilt: true },
  { id: 's4', name: 'At risk', description: 'Last order 60 to 120 days ago', rules: ['Did Event: Complete Order, Date: between 60 and 120 days ago', 'AND Did not do Event: Complete Order, Date: in the last 59 days'], size: 6420, reach: { email: 4300, sms: 6400, whatsapp: 6350, push: 120 }, trend: [5900, 6000, 6100, 6250, 6350, 6420], updatedAt: '2026-12-20', prebuilt: true },
  { id: 's5', name: 'Lapsed', description: 'No order in 120+ days', rules: ['Did not do Event: Complete Order, Date: in the last 120 days'], size: 14250, reach: { email: 9000, sms: 14200, whatsapp: 14000, push: 60 }, trend: [13000, 13300, 13600, 13900, 14100, 14250], updatedAt: '2026-12-20', prebuilt: true },
  { id: 's6', name: 'Cart abandoners', description: 'Added to cart in the last 7 days, no order since', rules: ['Did Event: Added to Cart, in the last 7 days', 'AND Did not do Event: Complete Order, in the last 7 days'], size: 1180, reach: { email: 600, sms: 1170, whatsapp: 1160, push: 140 }, trend: [900, 1100, 1300, 1000, 1250, 1180], updatedAt: '2026-12-20', prebuilt: true },
  { id: 's7', name: 'High COD risk', description: 'Refused or returned 2 or more COD orders', rules: ['Have Attribute: COD refused + returned ≥ 2'], size: 870, reach: { email: 300, sms: 860, whatsapp: 850, push: 5 }, trend: [700, 740, 790, 820, 850, 870], updatedAt: '2026-12-20', prebuilt: true },
  { id: 's8', name: 'In-store only', description: 'Has bought at an outlet but never online', rules: ['Have Attribute: In-store orders ≥ 1', 'AND Online orders = 0'], size: 5310, reach: { email: 1200, sms: 5300, whatsapp: 5200, push: 0 }, trend: [5000, 5050, 5100, 5200, 5250, 5310], updatedAt: '2026-12-20', prebuilt: true },
  { id: 's9', name: 'Never bought', description: 'Subscribed or signed up, no order', rules: ['Did Event: Signed Up', 'AND Did not do Event: Complete Order'], size: 8890, reach: { email: 8800, sms: 4100, whatsapp: 3900, push: 700 }, trend: [8000, 8200, 8400, 8600, 8800, 8890], updatedAt: '2026-12-20', prebuilt: true },
  { id: 's10', name: '60+ days no order', description: 'Has ordered before, but not in the last 60 days', rules: ['Have Attribute: Total orders ≥ 1', 'AND Did not do Event: Complete Order, Date: in the last 60 days'], size: 20670, reach: { email: 13300, sms: 20600, whatsapp: 20350, push: 180 }, trend: [18800, 19300, 19700, 20150, 20450, 20670], updatedAt: '2026-12-20', prebuilt: true },
]

export const campaigns: Campaign[] = [
  { id: 'cm1', name: 'Winter Kurta Launch', channel: 'whatsapp', type: 'one-time', status: 'completed', sendAt: '2026-12-12 19:00', createdBy: 'Sameer', createdAt: '2026-12-10', segmentId: 's2', audience: 9700, sent: 9700, delivered: 9420, opened: 7100, clicked: 2210, conversions: 412, revenue: 3_120_000, cost: 48500 },
  { id: 'cm2', name: 'White Friday Early Access', channel: 'email', type: 'one-time', status: 'scheduled', sendAt: '2026-12-22 18:55', createdBy: 'Hira', createdAt: '2026-12-15', segmentId: 's3', audience: 3100, sent: 0, delivered: 0, opened: 0, clicked: 0, conversions: 0, revenue: 0, cost: 0 },
  { id: 'cm3', name: 'New Customer Pop-up', channel: 'popup', type: 'event', status: 'active', createdBy: 'Hira', createdAt: '2026-11-01', segmentId: 's9', audience: 52000, sent: 52000, delivered: 52000, opened: 52000, clicked: 6100, conversions: 1480, revenue: 910_000, cost: 0 },
  { id: 'cm4', name: 'Weekly Bestsellers', channel: 'sms', type: 'periodic', status: 'active', sendAt: 'Every Friday 6:00 PM', createdBy: 'Sameer', createdAt: '2026-10-02', segmentId: 's2', audience: 9800, sent: 39200, delivered: 38100, opened: 0, clicked: 3900, conversions: 380, revenue: 1_050_000, cost: 31000 },
  { id: 'cm5', name: 'Eid Collection Teaser', channel: 'push', type: 'one-time', status: 'draft', createdBy: 'Hira', createdAt: '2026-12-18', segmentId: 's3', audience: 160, sent: 0, delivered: 0, opened: 0, clicked: 0, conversions: 0, revenue: 0, cost: 0 },
]

export const journeys: Journey[] = [
  { id: 'j1', name: 'COD order confirmation', type: 'event', status: 'active', trigger: 'COD order placed', start: '2026-09-01', createdBy: 'Sameer', entered: 18420, converted: 15210, revenue: 0, ctr: 0, cvr: 82.6 },
  { id: 'j2', name: 'Abandoned cart', type: 'event', status: 'active', unpublishedChanges: true, trigger: 'Added to cart, no checkout in 1 hour', start: '2026-09-15', createdBy: 'Hira', entered: 9230, converted: 1260, revenue: 7_400_000, ctr: 18.2, cvr: 13.6 },
  { id: 'j3', name: 'Win-back series', type: 'periodic', status: 'active', trigger: 'No order in 60+ days', nextRun: '2026-12-21 12:00', start: '2026-10-01', createdBy: 'Hira', entered: 14600, converted: 1190, revenue: 6_100_000, ctr: 9.4, cvr: 8.1 },
  { id: 'j4', name: 'Welcome', type: 'event', status: 'paused', trigger: 'New subscriber', start: '2026-10-20', createdBy: 'Sameer', entered: 4100, converted: 520, revenue: 2_200_000, ctr: 21.0, cvr: 12.7 },
  { id: 'j5', name: 'Birthday offer', type: 'periodic', status: 'draft', trigger: '7 days before birthday', start: '2026-12-25', createdBy: 'Hira', entered: 0, converted: 0, revenue: 0, ctr: 0, cvr: 0 },
]

export const products: Product[] = [
  { id: 'p1', title: 'Winter Embroidered Kurta', price: 5900, salePrice: 4900, image: 'https://placehold.co/400x500/e5e5e5/525252?text=Kurta', category: 'Kurta', collection: 'Winter 2026', inStock: true },
  { id: 'p2', title: 'Wool Blend Shawl', price: 3800, image: 'https://placehold.co/400x500/e5e5e5/525252?text=Shawl', category: 'Shawls', collection: 'Winter 2026', inStock: true },
  { id: 'p3', title: 'Slim Fit Trousers', price: 3200, salePrice: 2560, image: 'https://placehold.co/400x500/e5e5e5/525252?text=Trousers', category: 'Trousers', collection: 'Essentials', inStock: true },
  { id: 'p4', title: 'Classic Oxford Shirt', price: 3500, image: 'https://placehold.co/400x500/e5e5e5/525252?text=Shirt', category: 'Shirts', collection: 'Essentials', inStock: false },
]

export const events: EventDef[] = [
  { name: 'Page Viewed', props: ['url', 'page_type', 'traffic_source', 'device'], count30d: 1_284_300, source: 'Website' },
  { name: 'Product Viewed', props: ['product', 'variant', 'category', 'collection', 'price'], count30d: 412_800, source: 'Website' },
  { name: 'Collection Viewed', props: ['collection'], count30d: 188_200, source: 'Website' },
  { name: 'Searched', props: ['search_term', 'results'], count30d: 61_400, source: 'Website' },
  { name: 'Added to Cart', props: ['product', 'variant', 'quantity', 'price', 'cart_total'], count30d: 48_900, source: 'Website' },
  { name: 'Checkout Started', props: ['items', 'cart_total'], count30d: 21_300, source: 'Shopify' },
  { name: 'Complete Order', props: ['order_id', 'items', 'categories', 'total', 'discount', 'payment_method', 'city'], count30d: 14_120, source: 'Shopify' },
  { name: 'Order Stage Changed', props: ['order_id', 'stage'], count30d: 51_700, source: 'OMS' },
  { name: 'Signed Up', props: ['source'], count30d: 6_900, source: 'Website' },
  { name: 'Message Delivered', props: ['channel', 'campaign_id'], count30d: 402_000, source: 'Messaging' },
]

export const templates: Template[] = [
  { id: 'tp1', name: 'COD Order Confirmation', channel: 'whatsapp', folder: 'Orders', language: 'English', status: 'approved', preview: 'Hi {{name}}, please confirm your order {{order_no}} for Rs {{total}}.', updatedAt: '2026-11-02' },
  { id: 'tp2', name: 'Winter Launch', channel: 'whatsapp', folder: 'Campaigns', language: 'English', status: 'pending', preview: 'Our new winter kurta collection is here — 15% off for 5 days.', updatedAt: '2026-12-10' },
  { id: 'tp3', name: 'Shipped', channel: 'whatsapp', folder: 'Orders', language: 'Urdu', status: 'rejected', preview: 'آپ کا آرڈر روانہ کر دیا گیا ہے', updatedAt: '2026-10-20' },
  { id: 'tp4', name: 'White Friday', channel: 'email', folder: 'Campaigns', language: 'English', subject: 'White Friday starts now', preview: 'Up to 50% off sitewide', updatedAt: '2026-11-20' },
  { id: 'tp5', name: 'Weekly Bestsellers', channel: 'sms', folder: 'Campaigns', language: 'English', preview: 'MENDEEZ: Top picks this week. Shop now {{link}} Reply STOP to unsubscribe', updatedAt: '2026-10-02' },
  { id: 'tp6', name: 'New Customer 10% Off', channel: 'popup', folder: 'Acquisition', language: 'English', preview: 'Get 10% off your first order', updatedAt: '2026-11-01' },
]

export const dailySeries = Array.from({ length: 30 }, (_, i) => ({
  day: new Date(2026, 10, 21 + i).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }),
  revenue: 300000 + Math.round(Math.sin(i / 3) * 90000 + i * 4000),
  conversions: 90 + Math.round(Math.cos(i / 4) * 20 + i),
  sent: 8000 + Math.round(Math.sin(i / 2) * 2500),
}))

export const fmtRs = (n: number) => `Rs ${n.toLocaleString('en-PK')}`
export const fmtNum = (n: number) => n.toLocaleString('en-PK')
