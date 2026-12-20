// Mock data for the shared WhatsApp inbox. Self-contained: imports read-only from @/data.
export const NOW = '2026-12-20T10:30'
export const WINDOW_HOURS = 24

export const teamMembers = [
  { id: 'u1', name: 'Sameer Malik', initials: 'SM' },
  { id: 'u2', name: 'Hira Anwar', initials: 'HA' },
  { id: 'u3', name: 'Zain Abbas', initials: 'ZA' },
] as const

export const ME = 'u3' // the signed-in support agent in this mock

export const allTags = ['Order status', 'COD', 'Complaint', 'Return', 'Sizing', 'Campaign reply', 'VIP', 'Address change']

export type MsgFrom = 'customer' | 'agent' | 'bot' | 'system'
export type ConvStatus = 'open' | 'closed'
export type Handler = 'bot' | 'human'

export interface Msg {
  id: string
  from: MsgFrom
  text: string
  at: string // YYYY-MM-DDTHH:mm
  author?: string
  kind?: 'text' | 'template' | 'button'
  status?: 'sent' | 'delivered' | 'read' | 'failed'
}

export interface OrderRow { id: string; date: string; total: number; payment: 'COD' | 'Prepaid'; status: string; items: string }

export interface Conversation {
  id: string
  customerId?: string // links to @/data/mock customers; undefined = unknown number
  name: string
  phone: string
  assignee?: string // team member id
  tags: string[]
  status: ConvStatus
  handler: Handler
  unread: number
  campaign?: { id: string; name: string; kind: 'reply' | 'button' }
  messages: Msg[]
  orders: OrderRow[]
}

export const conversations: Conversation[] = [
  {
    id: 'cv1', customerId: 'c1', name: 'Ayesha Khan', phone: '+92 300 1234567', assignee: 'u3', tags: ['Order status'], status: 'open', handler: 'human', unread: 2,
    messages: [
      { id: 'm1', from: 'customer', text: 'Assalam o alaikum, my order MD-10482 says delivered but I have not received it.', at: '2026-12-20T09:41' },
      { id: 'm2', from: 'bot', text: 'Hi Ayesha! I can see order MD-10482 was marked delivered on 2 Dec. Would you like me to connect you with our team?', at: '2026-12-20T09:41' },
      { id: 'm3', from: 'customer', text: 'Yes please, talk to a person', at: '2026-12-20T09:43' },
      { id: 'm4', from: 'system', text: 'Chatbot handed over to a human agent', at: '2026-12-20T09:43' },
      { id: 'm5', from: 'system', text: 'Assigned to Zain Abbas', at: '2026-12-20T09:44' },
      { id: 'm6', from: 'agent', author: 'Zain Abbas', text: 'Hi Ayesha, sorry about this. I am checking with the courier right now.', at: '2026-12-20T09:50', status: 'read' },
      { id: 'm7', from: 'customer', text: 'Thank you. The rider never called me.', at: '2026-12-20T10:12' },
      { id: 'm8', from: 'customer', text: 'Can you also check my other parcel?', at: '2026-12-20T10:13' },
    ],
    orders: [
      { id: 'MD-10482', date: '2026-11-28', total: 9800, payment: 'COD', status: 'Delivered', items: 'Winter Embroidered Kurta, Wool Blend Shawl' },
      { id: 'MD-10211', date: '2026-10-14', total: 7400, payment: 'COD', status: 'Delivered', items: 'Embroidered Kurta x2' },
      { id: 'MD-9876', date: '2026-08-02', total: 5200, payment: 'Prepaid', status: 'Delivered', items: 'Cotton Dupatta' },
    ],
  },
  {
    id: 'cv2', customerId: 'c2', name: 'Bilal Ahmed', phone: '+92 321 7654321', tags: ['COD'], status: 'open', handler: 'bot', unread: 1,
    campaign: { id: 'cm1', name: 'Winter Kurta Launch', kind: 'button' },
    messages: [
      { id: 'm1', from: 'agent', author: 'Campaign: Winter Kurta Launch', kind: 'template', text: 'Our new winter kurta collection is here. 15% off for 5 days. [Shop now]', at: '2026-12-12T19:00', status: 'read' },
      { id: 'm2', from: 'customer', kind: 'button', text: 'Tapped: Shop now', at: '2026-12-12T19:20' },
      { id: 'm3', from: 'customer', text: 'Is cash on delivery available on this?', at: '2026-12-20T10:20' },
      { id: 'm4', from: 'bot', text: 'Yes, COD is available in your city (Karachi). A small confirmation message on WhatsApp is needed before we dispatch. Anything else?', at: '2026-12-20T10:20' },
    ],
    orders: [
      { id: 'MD-10390', date: '2026-09-18', total: 7200, payment: 'COD', status: 'Refused', items: 'Classic Oxford Shirt x2' },
      { id: 'MD-10102', date: '2026-07-30', total: 6800, payment: 'COD', status: 'Returned', items: 'Slim Fit Trousers x2' },
      { id: 'MD-9650', date: '2025-06-20', total: 7800, payment: 'COD', status: 'Delivered', items: 'Shirts x2' },
    ],
  },
  {
    id: 'cv3', customerId: 'c3', name: 'Fatima Noor', phone: '+92 333 5551234', assignee: 'u2', tags: ['Sizing', 'Campaign reply'], status: 'open', handler: 'human', unread: 0,
    campaign: { id: 'cm1', name: 'Winter Kurta Launch', kind: 'reply' },
    messages: [
      { id: 'm1', from: 'agent', author: 'Campaign: Winter Kurta Launch', kind: 'template', text: 'Our new winter kurta collection is here. 15% off for 5 days. [Shop now]', at: '2026-12-12T19:00', status: 'read' },
      { id: 'm2', from: 'customer', text: 'Do you have the embroidered kurta in size S?', at: '2026-12-19T16:02' },
      { id: 'm3', from: 'bot', text: 'Let me check that for you. One moment.', at: '2026-12-19T16:02' },
      { id: 'm4', from: 'system', text: 'Chatbot handed over to a human agent (could not find size info)', at: '2026-12-19T16:03' },
      { id: 'm5', from: 'agent', author: 'Hira Anwar', text: 'Hi Fatima! Yes, size S is in stock in Maroon and Black. Shall I send the link?', at: '2026-12-19T16:20', status: 'read' },
      { id: 'm6', from: 'customer', text: 'Yes please, maroon', at: '2026-12-19T16:31' },
      { id: 'm7', from: 'agent', author: 'Hira Anwar', text: 'https://mendeez.com/products/winter-embroidered-kurta?variant=S-maroon', at: '2026-12-19T16:35', status: 'delivered' },
    ],
    orders: [{ id: 'MD-10560', date: '2026-11-28', total: 6400, payment: 'Prepaid', status: 'Delivered', items: 'Wool Blend Shawl, Winter Cap' }],
  },
  {
    id: 'cv4', customerId: 'c5', name: 'Sana Malik', phone: '+92 302 4445566', assignee: 'u3', tags: ['COD', 'Address change'], status: 'open', handler: 'human', unread: 0,
    messages: [
      { id: 'm1', from: 'bot', kind: 'template', text: 'COD confirmation: Order MD-10601, Rs 8,900. Buttons: Confirm / Cancel / Change address', at: '2026-12-18T14:00', status: 'read' },
      { id: 'm2', from: 'customer', kind: 'button', text: 'Tapped: Change address', at: '2026-12-18T14:06' },
      { id: 'm3', from: 'customer', text: 'House 12, Street 4, Gulberg III, Lahore', at: '2026-12-18T14:07' },
      { id: 'm4', from: 'system', text: 'Order MD-10601 tagged "Address change requested" in the OMS', at: '2026-12-18T14:07' },
      { id: 'm5', from: 'agent', author: 'Zain Abbas', text: 'Thanks Sana, the new address is saved. Your order will go out tomorrow.', at: '2026-12-18T15:10', status: 'read' },
    ],
    orders: [
      { id: 'MD-10601', date: '2026-12-18', total: 8900, payment: 'COD', status: 'Pending', items: 'Winter Kurta x2' },
      { id: 'MD-10300', date: '2026-10-05', total: 5400, payment: 'COD', status: 'Delivered', items: 'Embroidered Kurta' },
    ],
  },
  {
    id: 'cv5', name: 'Unknown number', phone: '+92 311 2223344', tags: [], status: 'open', handler: 'bot', unread: 1,
    messages: [
      { id: 'm1', from: 'customer', text: 'Hello, where is your Lahore outlet?', at: '2026-12-19T09:00' },
      { id: 'm2', from: 'bot', text: 'Our Lahore outlet is at MM Alam Road, open 11am to 10pm daily. Would you like directions?', at: '2026-12-19T09:00' },
      { id: 'm3', from: 'customer', text: 'Yes', at: '2026-12-19T09:02' },
      { id: 'm4', from: 'bot', text: 'https://maps.example.com/mendeez-lahore', at: '2026-12-19T09:02' },
    ],
    orders: [],
  },
  {
    id: 'cv6', customerId: 'c4', name: 'Usman Raza', phone: '+92 345 9087654', tags: ['Complaint', 'Return'], status: 'open', handler: 'human', unread: 0, assignee: 'u1',
    messages: [
      { id: 'm1', from: 'customer', text: 'I bought trousers from your Faisalabad outlet in April, the zip broke. Can I exchange them?', at: '2026-12-17T12:10' },
      { id: 'm2', from: 'agent', author: 'Sameer Malik', text: 'Sorry to hear that Usman. Please bring them with the receipt to the outlet and we will exchange them.', at: '2026-12-17T12:40', status: 'read' },
      { id: 'm3', from: 'customer', text: 'Okay, will do this weekend', at: '2026-12-17T12:45' },
    ],
    orders: [{ id: 'OUT-4421', date: '2026-04-10', total: 4800, payment: 'Prepaid', status: 'In-store purchase', items: 'Slim Fit Trousers, Oxford Shirt' }],
  },
  {
    id: 'cv7', name: 'Hamza Tariq', phone: '+92 301 8889900', tags: ['Campaign reply'], status: 'closed', handler: 'human', unread: 0, assignee: 'u3',
    campaign: { id: 'cm1', name: 'Winter Kurta Launch', kind: 'reply' },
    messages: [
      { id: 'm1', from: 'customer', text: 'STOP', at: '2026-12-13T08:15' },
      { id: 'm2', from: 'system', text: 'Customer replied STOP. Opted out of WhatsApp marketing immediately. Order updates are unaffected.', at: '2026-12-13T08:15' },
      { id: 'm3', from: 'agent', author: 'Zain Abbas', text: 'You have been unsubscribed from marketing messages. You will still get updates for your orders.', at: '2026-12-13T08:20', status: 'read' },
      { id: 'm4', from: 'system', text: 'Conversation closed by Zain Abbas', at: '2026-12-13T08:21' },
    ],
    orders: [],
  },
  {
    id: 'cv8', name: 'Mariam Qureshi', phone: '+92 332 6677889', tags: ['Order status'], status: 'closed', handler: 'bot', unread: 0,
    messages: [
      { id: 'm1', from: 'customer', text: 'Track my order MD-10555', at: '2026-12-15T18:00' },
      { id: 'm2', from: 'bot', text: 'Order MD-10555 was dispatched today with TCS, tracking 779123456. Expected delivery in 2 days.', at: '2026-12-15T18:00' },
      { id: 'm3', from: 'customer', text: 'Thanks!', at: '2026-12-15T18:01' },
      { id: 'm4', from: 'system', text: 'Resolved by chatbot. Conversation closed automatically', at: '2026-12-15T18:31' },
    ],
    orders: [{ id: 'MD-10555', date: '2026-12-14', total: 4400, payment: 'Prepaid', status: 'Dispatched', items: 'Wool Blend Shawl' }],
  },
]

export const quickReplies = [
  { label: 'Checking with courier', text: 'Thanks for your patience. I am checking this with the courier and will update you shortly.' },
  { label: 'Exchange policy', text: 'You can exchange within 7 days of delivery. Items must be unused with tags attached.' },
  { label: 'Share store link', text: 'You can browse the full collection here: https://mendeez.com/collections/winter-2026' },
  { label: 'Closing', text: 'Is there anything else I can help you with?' },
]
