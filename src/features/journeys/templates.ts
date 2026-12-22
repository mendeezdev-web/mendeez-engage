import { defaultConfig, mkEdge } from './graph'
import { defaultSettings } from './types'
import type { BlockType, Cfg, EntryType, FlowEdge, FlowGraph, FlowNode, JourneySettings } from './types'

/* ---------- tiny DSL for writing flows ---------- */

const N = (id: string, type: BlockType, config: Cfg = {}): FlowNode => ({ id, type, config: { ...defaultConfig(type), ...config } })
const E = mkEdge
const seq = (...ids: string[]): FlowEdge[] => ids.slice(0, -1).map((id, i) => E(id, ids[i + 1]))
const trig = (event: string, label = 'Trigger') => N('t', 'trigger', { label, kind: 'event', event })
const send = (id: string, label: string, channel: string, body: string, extra: Cfg = {}) =>
  N(id, 'send', { label, channel, body, ...extra })
const wait = (id: string, amount: number, unit: string, label?: string) =>
  N(id, 'wait', { label: label ?? `Wait ${amount} ${unit}`, mode: 'duration', amount, unit })
const waitEv = (id: string, event: string, amount: number, unit: string, label?: string) =>
  N(id, 'wait-event', { label: label ?? `Wait for ${event.toLowerCase()}`, event, amount, unit })
const cond = (id: string, label: string, field: string, op: string, value: string) =>
  N(id, 'condition', { label, field, op, value })
const exit = (id = 'x', label = 'Exit', reason = '') => N(id, 'exit', { label, reason })
const hook = (id: string, label: string, url: string, payload: string) =>
  N(id, 'webhook', { label, method: 'POST', url, payload })
const OMS = 'https://oms.mendeez.example/api/orders/{{order_no}}'
const edge = (s: string, h: string, t: string) => E(s, t, h)
const g = (nodes: FlowNode[], edges: FlowEdge[]): FlowGraph => ({ nodes, edges })

/* ---------- COD confirmation linked to the OMS ---------- */

export const COD_OMS_TABLE = [
  { answer: 'Confirm', tag: 'Customer confirmed', detail: 'Our team can then press Approve.', reply: 'Thank-you message' },
  { answer: 'Cancel', tag: 'Customer cancelled', detail: 'Ready for the team to press Cancel.', reply: 'Cancellation acknowledged, with an optional reason question' },
  { answer: 'Change address', tag: 'Address change requested', detail: 'Includes the new address the customer types.', reply: 'Confirmation of the new address' },
  { answer: 'No answer in 24 hours, or an unclear reply', tag: 'Unconfirmed', detail: 'Marked for the team to call.', reply: 'None' },
]
export const COD_RULES = [
  "The tag and a time-stamped note appear on the order in the OMS, alongside the team's comments.",
  'The team can filter Pending Orders in the OMS by these tags.',
  'Prepaid orders skip confirmation and get the order-confirmed message only.',
  'Customers in the High COD risk segment are flagged on the order in the OMS.',
  'Optionally, high-risk customers are offered a small discount to switch to prepaid.',
]

function codFlow(): FlowGraph {
  const nodes: FlowNode[] = [
    trig('Complete Order', 'Order placed on Shopify'),
    cond('c_pay', 'Payment method is COD?', 'Payment method', 'is', 'COD'),
    send('p_send', 'Order confirmed (prepaid)', 'whatsapp', 'Hi {{name}}, your order {{order_no}} is confirmed. Total Rs {{total}}.', { templateName: 'order_confirmed' }),
    exit('p_exit', 'Exit: prepaid', 'Prepaid orders skip confirmation'),
    cond('c_risk', 'High COD risk customer?', 'In segment', 'is', 'High COD risk'),
    hook('r_hook', 'OMS: flag High COD risk', `${OMS}/flags`, '{"flag":"High COD risk","note":"Flagged by Mendeez Engage"}'),
    send('r_offer', 'Offer: switch to prepaid (optional)', 'whatsapp', 'Hi {{name}}, pay online for order {{order_no}} and get a discount. Pay here: {{payment_link}}', { templateName: 'prepaid_switch_offer' }),
    send('s1', 'WhatsApp: confirm your COD order', 'whatsapp', 'Hi {{name}}, please confirm your order {{order_no}}: {{items}}. Total Rs {{total}}. Delivery to {{address}}.', {
      templateId: 'tp1', templateName: 'COD Order Confirmation', buttons: ['Confirm', 'Cancel', 'Change address'], sendWithin: '2 minutes',
    }),
    waitEv('w1', 'Message Replied', 4, 'hours', 'Wait for reply (4 hours)'),
    cond('c_conf', 'Answer is Confirm?', 'Customer answer', 'is', 'Confirm'),
    cond('c_canc', 'Answer is Cancel?', 'Customer answer', 'is', 'Cancel'),
    cond('c_addr', 'Answer is Change address?', 'Customer answer', 'is', 'Change address'),
    send('s_clar', 'Ask them to use the buttons', 'whatsapp', 'Sorry {{name}}, we did not understand that. Please tap Confirm, Cancel or Change address on our message, or our team will call you.'),
    hook('h_conf', 'OMS: tag Customer confirmed', `${OMS}/tags`, '{"tag":"Customer confirmed","note":"Confirmed on WhatsApp at {{timestamp}}"}'),
    send('s_conf', 'Thank-you message', 'whatsapp', 'Thank you {{name}}! Your order {{order_no}} is confirmed and will be dispatched soon.'),
    exit('x_conf', 'Exit: confirmed', 'Team can now press Approve in the OMS'),
    hook('h_canc', 'OMS: tag Customer cancelled', `${OMS}/tags`, '{"tag":"Customer cancelled","note":"Cancelled on WhatsApp at {{timestamp}}"}'),
    send('s_canc', 'Cancellation acknowledged', 'whatsapp', 'Your order {{order_no}} has been cancelled. Mind telling us why? (optional) Reply with a reason.'),
    exit('x_canc', 'Exit: cancelled', 'Team presses Cancel in the OMS'),
    hook('h_addr', 'OMS: tag Address change requested', `${OMS}/tags`, '{"tag":"Address change requested","address":"{{new_address}}","note":"Address typed by customer at {{timestamp}}"}'),
    send('s_addr', 'Confirm new address', 'whatsapp', 'Thanks {{name}}, we have updated your delivery address to: {{new_address}}.'),
    exit('x_addr', 'Exit: address change', 'Team reviews the new address'),
    cond('c_deliv', 'WhatsApp delivered?', 'WhatsApp delivery status', 'is', 'Delivered'),
    send('s_rem', 'WhatsApp reminder (4 hours)', 'whatsapp', 'Hi {{name}}, a reminder to confirm your order {{order_no}} (Rs {{total}}).', { templateName: 'cod_reminder', buttons: ['Confirm', 'Cancel', 'Change address'] }),
    send('s_sms', 'SMS fallback with confirmation link', 'sms', 'MENDEEZ: Please confirm your order {{order_no}} (Rs {{total}}): {{confirm_link}}'),
    waitEv('w2', 'Message Replied', 20, 'hours', 'Wait for reply (until 24 hours)'),
    hook('h_unc', 'OMS: tag Unconfirmed', `${OMS}/tags`, '{"tag":"Unconfirmed","note":"No clear answer by {{timestamp}}. Please call."}'),
    exit('x_unc', 'Exit: unconfirmed', 'Team calls the customer'),
  ]
  const edges: FlowEdge[] = [
    E('t', 'c_pay'),
    edge('c_pay', 'no', 'p_send'), E('p_send', 'p_exit'),
    edge('c_pay', 'yes', 'c_risk'),
    edge('c_risk', 'yes', 'r_hook'), E('r_hook', 'r_offer'), E('r_offer', 's1'),
    edge('c_risk', 'no', 's1'),
    E('s1', 'w1'),
    edge('w1', 'yes', 'c_conf'),
    edge('w1', 'no', 'c_deliv'),
    edge('c_conf', 'yes', 'h_conf'), E('h_conf', 's_conf'), E('s_conf', 'x_conf'),
    edge('c_conf', 'no', 'c_canc'),
    edge('c_canc', 'yes', 'h_canc'), E('h_canc', 's_canc'), E('s_canc', 'x_canc'),
    edge('c_canc', 'no', 'c_addr'),
    edge('c_addr', 'yes', 'h_addr'), E('h_addr', 's_addr'), E('s_addr', 'x_addr'),
    edge('c_addr', 'no', 's_clar'), E('s_clar', 'h_unc'),
    edge('c_deliv', 'yes', 's_rem'), edge('c_deliv', 'no', 's_sms'),
    E('s_rem', 'w2'), E('s_sms', 'w2'),
    edge('w2', 'yes', 'c_conf'),
    edge('w2', 'no', 'h_unc'), E('h_unc', 'x_unc'),
  ]
  return { nodes, edges }
}

/* ---------- win-back ---------- */

const WINBACK_OFFERS: Record<number, [string, string]> = {
  60: ['A welcome-back offer for your next order', '{{discount_code}}'],
  90: ['A welcome-back offer for your next order', '{{discount_code}}'],
  120: ['A welcome-back offer for your next order', '{{discount_code}}'],
  150: ['A welcome-back offer for your next order', '{{discount_code}}'],
  180: ['A welcome-back offer for your next order', '{{discount_code}}'],
}

function winbackSend(days: number): FlowNode {
  const [offer, code] = WINBACK_OFFERS[days]
  return send(`s${days}`, `Win-back ${days} days`, 'whatsapp', `We miss you, {{name}}! It has been ${days}+ days. ${offer} with code ${code}.`, { templateName: `winback_${days}`, coupon: { code, offer } })
}

function winbackSeries(): FlowGraph {
  const nodes: FlowNode[] = [
    N('t', 'trigger', { label: 'No order in 60+ days (daily)', kind: 'segment', segmentName: '60+ days no order' }),
    exit(),
    ...[180, 150, 120, 90, 60].map(winbackSend),
    ...[180, 150, 120, 90].map((d) => cond(`c${d}`, `${d}+ days since last order?`, 'Days since last order', 'greater than', String(d - 1))),
  ]
  const edges: FlowEdge[] = [
    E('t', 'c180'),
    edge('c180', 'yes', 's180'), edge('c180', 'no', 'c150'),
    edge('c150', 'yes', 's150'), edge('c150', 'no', 'c120'),
    edge('c120', 'yes', 's120'), edge('c120', 'no', 'c90'),
    edge('c90', 'yes', 's90'), edge('c90', 'no', 's60'),
    ...[180, 150, 120, 90, 60].map((d) => E(`s${d}`, 'x')),
  ]
  return g(nodes, edges)
}

export function cartFlow(): FlowGraph {
  return g(
    [
      trig('Added to Cart', 'Added to cart'),
      waitEv('w1', 'Complete Order', 1, 'hours', 'Wait 1 hour for order'),
      send('s1', 'WhatsApp: you left something behind', 'whatsapp', 'Hi {{name}}, you left {{product}} in your cart. Complete your order: {{cart_link}}', { templateName: 'abandoned_cart_1h' }),
      waitEv('w2', 'Complete Order', 23, 'hours', 'Wait until 24 hours'),
      send('s2', 'Email: your cart is waiting', 'email', 'Your {{product}} is still in your cart. Items sell out fast.', { subject: 'Still thinking it over?' }),
      waitEv('w3', 'Complete Order', 24, 'hours', 'Wait until 48 hours'),
      send('s3', 'Discount code', 'whatsapp', 'Last chance, {{name}}! Use {{discount_code}} off your cart. Valid 48 hours.', { templateName: 'cart_discount', coupon: { code: 'unique per customer', offer: 'Set your offer', expiryHours: 48 } }),
      exit('x', 'Exit', 'Ordered or sequence finished'),
    ],
    [
      E('t', 'w1'), edge('w1', 'yes', 'x'), edge('w1', 'no', 's1'), E('s1', 'w2'),
      edge('w2', 'yes', 'x'), edge('w2', 'no', 's2'), E('s2', 'w3'),
      edge('w3', 'yes', 'x'), edge('w3', 'no', 's3'), E('s3', 'x'),
    ],
  )
}

export interface FlowTemplate {
  id: string
  name: string
  category: 'Orders & delivery' | 'Revenue recovery' | 'Lifecycle' | 'Win-back series'
  description: string
  trigger: string
  messages: string
  type: EntryType
  channels: string[]
  settings: Partial<JourneySettings>
  build: () => FlowGraph
}

export const FLOW_TEMPLATES: FlowTemplate[] = [
  {
    id: 'cod', name: 'COD order confirmation', category: 'Orders & delivery',
    description: 'Confirm every COD order on WhatsApp before the team approves it in the OMS. The most important journey.',
    trigger: 'COD order placed', messages: 'WhatsApp within 2 minutes with Confirm / Cancel / Change address, reminder at 4 hours, SMS fallback, Unconfirmed tag at 24 hours',
    type: 'event', channels: ['whatsapp', 'sms'],
    settings: { event: 'Complete Order', allowReentry: false, goalEvent: 'Order Approved (OMS)', goalWindowAmount: 1, goalWindowUnit: 'days', exitEvents: [], exitOnGoal: false, quietHoursOn: false },
    build: codFlow,
  },
  {
    id: 'order-confirmed', name: 'Order confirmed', category: 'Orders & delivery',
    description: 'Tell the customer the moment the order is approved in the OMS.',
    trigger: 'Order approved in the OMS', messages: 'WhatsApp with order summary', type: 'event', channels: ['whatsapp'],
    settings: { event: 'Order Approved (OMS)', goalEvent: 'Order Dispatched (OMS)', exitEvents: [], exitOnGoal: false, quietHoursOn: false },
    build: () => g(
      [trig('Order Approved (OMS)', 'Order approved in OMS'), send('s1', 'WhatsApp: order summary', 'whatsapp', 'Hi {{name}}, your order {{order_no}} is confirmed. {{items}} · Rs {{total}}. Delivery to {{address}}.', { templateName: 'order_confirmed' }), exit()],
      seq('t', 's1', 'x'),
    ),
  },
  {
    id: 'shipped', name: 'Shipped', category: 'Orders & delivery',
    description: 'Share the courier name and tracking link as soon as the order is dispatched.',
    trigger: 'Order dispatched in the OMS', messages: 'WhatsApp with courier name and tracking link', type: 'event', channels: ['whatsapp'],
    settings: { event: 'Order Dispatched (OMS)', goalEvent: 'Order Delivered', goalWindowAmount: 7, exitEvents: [], exitOnGoal: false, quietHoursOn: false },
    build: () => g(
      [trig('Order Dispatched (OMS)', 'Order dispatched in OMS'), send('s1', 'WhatsApp: shipped with tracking', 'whatsapp', 'Your order {{order_no}} is on its way with {{courier}}. Track it: {{tracking_link}}', { templateName: 'order_shipped' }), exit()],
      seq('t', 's1', 'x'),
    ),
  },
  {
    id: 'delivery-updates', name: 'Out for delivery and delivered', category: 'Orders & delivery',
    description: 'Keep customers posted on courier status updates and ask for a review 3 days after delivery.',
    trigger: 'Courier status update', messages: 'WhatsApp; review request 3 days after delivery', type: 'event', channels: ['whatsapp'],
    settings: { event: 'Courier Status Updated', goalEvent: 'Order Delivered', exitEvents: [], exitOnGoal: false, quietHoursOn: false },
    build: () => g(
      [
        trig('Courier Status Updated', 'Courier status update'),
        cond('c1', 'Status is Out for delivery?', 'Courier status', 'is', 'Out for delivery'),
        send('s1', 'WhatsApp: out for delivery', 'whatsapp', 'Good news {{name}}! Order {{order_no}} is out for delivery today. Rider: {{rider_phone}}.', { templateName: 'out_for_delivery' }),
        cond('c2', 'Status is Delivered?', 'Courier status', 'is', 'Delivered'),
        send('s2', 'WhatsApp: delivered, thank you', 'whatsapp', 'Your order {{order_no}} has been delivered. Thank you for shopping with us!', { templateName: 'order_delivered' }),
        wait('w1', 3, 'days', 'Wait 3 days'),
        send('s3', 'WhatsApp: ask for a review', 'whatsapp', 'How are you liking your purchase, {{name}}? Leave a quick review: {{review_link}}', { templateName: 'review_request' }),
        exit(),
      ],
      [E('t', 'c1'), edge('c1', 'yes', 's1'), E('s1', 'x'), edge('c1', 'no', 'c2'), edge('c2', 'yes', 's2'), E('s2', 'w1'), E('w1', 's3'), E('s3', 'x'), edge('c2', 'no', 'x')],
    ),
  },
  {
    id: 'delivery-failed', name: 'Delivery attempt failed', category: 'Orders & delivery',
    description: 'Reach the customer right after a failed attempt to confirm address and availability.',
    trigger: 'Courier status update (attempt failed)', messages: 'WhatsApp asking the customer to confirm address and availability', type: 'event', channels: ['whatsapp', 'sms'],
    settings: { event: 'Delivery Attempt Failed', goalEvent: 'Order Delivered', goalWindowAmount: 3, exitEvents: ['Order Delivered'], quietHoursOn: false },
    build: () => g(
      [
        trig('Delivery Attempt Failed', 'Delivery attempt failed'),
        send('s1', 'WhatsApp: confirm address and availability', 'whatsapp', 'Hi {{name}}, our courier could not deliver order {{order_no}}. Please confirm your address and when you will be available.', { templateName: 'delivery_failed', buttons: ['Address is correct', 'Change address', 'Reschedule'] }),
        waitEv('w1', 'Message Replied', 12, 'hours'),
        hook('h1', 'OMS: request re-attempt', `${OMS}/reattempt`, '{"address":"{{address}}","slot":"{{slot}}"}'),
        send('s2', 'SMS reminder', 'sms', 'MENDEEZ: We could not deliver {{order_no}}. Reply with your address and time or call 0300-0000000.'),
        exit(),
      ],
      [E('t', 's1'), E('s1', 'w1'), edge('w1', 'yes', 'h1'), E('h1', 'x'), edge('w1', 'no', 's2'), E('s2', 'x')],
    ),
  },
  {
    id: 'abandoned-cart', name: 'Abandoned cart', category: 'Revenue recovery',
    description: 'Recover carts with a 3-step reminder sequence that stops as soon as the customer orders.',
    trigger: 'Added to cart, no checkout in 1 hour', messages: 'WhatsApp at 1 hour, email at 24 hours, discount code at 48 hours', type: 'event', channels: ['whatsapp', 'email'],
    settings: { event: 'Added to Cart', goalEvent: 'Complete Order', goalWindowAmount: 3, exitEvents: ['Complete Order'], exitOnGoal: true, allowReentry: true, reentryAmount: 7, reentryUnit: 'days' },
    build: cartFlow,
  },
  {
    id: 'abandoned-checkout', name: 'Abandoned checkout', category: 'Revenue recovery',
    description: 'Catch customers who started checkout but never placed the order.',
    trigger: 'Started checkout, no order in 30 minutes', messages: 'WhatsApp at 30 minutes, SMS at 24 hours', type: 'event', channels: ['whatsapp', 'sms'],
    settings: { event: 'Checkout Started', goalEvent: 'Complete Order', goalWindowAmount: 2, exitEvents: ['Complete Order'], exitOnGoal: true, allowReentry: true, reentryAmount: 7, reentryUnit: 'days' },
    build: () => g(
      [
        trig('Checkout Started', 'Started checkout'),
        waitEv('w1', 'Complete Order', 30, 'minutes', 'Wait 30 minutes for order'),
        send('s1', 'WhatsApp: finish your order', 'whatsapp', 'Hi {{name}}, your checkout is almost done. Finish your order: {{checkout_link}}', { templateName: 'abandoned_checkout' }),
        waitEv('w2', 'Complete Order', 23.5, 'hours', 'Wait until 24 hours'),
        send('s2', 'SMS: still interested?', 'sms', 'MENDEEZ: Your items are still reserved. Complete checkout: {{checkout_link}} Reply STOP to unsubscribe'),
        exit(),
      ],
      [E('t', 'w1'), edge('w1', 'yes', 'x'), edge('w1', 'no', 's1'), E('s1', 'w2'), edge('w2', 'yes', 'x'), edge('w2', 'no', 's2'), E('s2', 'x')],
    ),
  },
  {
    id: 'browse-abandonment', name: 'Browse abandonment', category: 'Revenue recovery',
    description: 'Follow up with the exact product a visitor viewed repeatedly but never added to the cart.',
    trigger: 'Viewed a product 2+ times, no add to cart in 24 hours', messages: 'Email with that product, or WhatsApp if there is no email consent', type: 'event', channels: ['email', 'whatsapp'],
    settings: { event: 'Product Viewed', goalEvent: 'Added to Cart', goalWindowAmount: 2, exitEvents: ['Added to Cart'], exitOnGoal: true, allowReentry: true, reentryAmount: 14, reentryUnit: 'days' },
    build: () => g(
      [
        N('t', 'trigger', { label: 'Viewed a product 2+ times', kind: 'event', event: 'Product Viewed' }),
        waitEv('w1', 'Added to Cart', 24, 'hours', 'Wait 24 hours for add to cart'),
        cond('c1', 'Has email consent?', 'Channel consent: Email', 'is', 'Yes'),
        send('s1', 'Email: still looking at this?', 'email', 'Still thinking about {{product}}? Here it is again, plus a few similar picks.', { subject: 'Still thinking about {{product}}?' }),
        send('s2', 'WhatsApp: back to the product', 'whatsapp', 'Hi {{name}}, {{product}} is still waiting for you: {{product_link}}', { templateName: 'browse_abandonment' }),
        exit(),
      ],
      [E('t', 'w1'), edge('w1', 'yes', 'x'), edge('w1', 'no', 'c1'), edge('c1', 'yes', 's1'), edge('c1', 'no', 's2'), E('s1', 'x'), E('s2', 'x')],
    ),
  },
  {
    id: 'welcome', name: 'Welcome', category: 'Lifecycle',
    description: 'Greet new subscribers and nudge a first order after 2 days.',
    trigger: 'New subscriber or first account', messages: 'Welcome message, then first-order offer after 2 days', type: 'event', channels: ['whatsapp', 'email'],
    settings: { event: 'Signed Up', goalEvent: 'Complete Order', goalWindowAmount: 7, exitEvents: ['Complete Order'], exitOnGoal: true },
    build: () => g(
      [
        trig('Signed Up', 'New subscriber'),
        send('s1', 'Welcome message', 'whatsapp', 'Welcome to Mendeez, {{name}}! Browse the winter collection: {{shop_link}}', { templateName: 'welcome' }),
        wait('w1', 2, 'days'),
        cond('c1', 'Has ordered yet?', 'Has ordered', 'is', 'Yes'),
        send('s2', 'First-order offer', 'email', 'Here is a discount on your first order with code {{discount_code}}.', { subject: 'Your welcome offer', coupon: { code: 'unique per customer', offer: 'Set your offer', expiryHours: 120 } }),
        exit(),
      ],
      [E('t', 's1'), E('s1', 'w1'), E('w1', 'c1'), edge('c1', 'yes', 'x'), edge('c1', 'no', 's2'), E('s2', 'x')],
    ),
  },
  {
    id: 'post-purchase', name: 'Post-purchase', category: 'Lifecycle',
    description: 'Care tips right after the first delivery, then related products two weeks later.',
    trigger: 'First order delivered', messages: 'Care tips, then related products after 14 days', type: 'event', channels: ['whatsapp', 'email'],
    settings: { event: 'Order Delivered', goalEvent: 'Complete Order', goalWindowAmount: 30, exitEvents: [], exitOnGoal: false },
    build: () => g(
      [
        trig('Order Delivered', 'First order delivered'),
        send('s1', 'WhatsApp: care tips', 'whatsapp', 'Thanks for your order {{name}}! Care tips for your {{product}}: wash cold, dry in shade.', { templateName: 'care_tips' }),
        wait('w1', 14, 'days'),
        send('s2', 'Email: related products', 'email', 'Picked for you: items that pair with {{product}}.', { subject: 'Goes well with your {{product}}' }),
        exit(),
      ],
      seq('t', 's1', 'w1', 's2', 'x'),
    ),
  },
  {
    id: 'winback-series', name: 'Win-back series (60/90/120/150/180)', category: 'Win-back series',
    description: 'A daily periodic series that sends each lapsing customer the message for their stage, each with its own offer.',
    trigger: 'No order in 60 days or more', messages: 'Separate WhatsApp message and offer at 60, 90, 120, 150 and 180 days', type: 'periodic', channels: ['whatsapp'],
    settings: { entryType: 'periodic', periodicFreq: 'daily', periodicTime: '12:00', segmentMode: 'saved', segmentId: 's10', goalEvent: 'Complete Order', goalWindowAmount: 7, exitEvents: ['Complete Order'], exitOnGoal: true, allowReentry: true, reentryAmount: 30, reentryUnit: 'days' },
    build: winbackSeries,
  },
  {
    id: 'birthday', name: 'Birthday', category: 'Lifecycle',
    description: 'Send a birthday discount code a week before and remind before it expires.',
    trigger: '7 days before the birthday', messages: 'Birthday discount code', type: 'event', channels: ['whatsapp', 'sms'],
    settings: { event: 'Birthday', goalEvent: 'Complete Order', goalWindowAmount: 14, exitEvents: ['Complete Order'], exitOnGoal: true },
    build: () => g(
      [
        N('t', 'trigger', { label: '7 days before birthday', kind: 'date', dateField: 'Birthday', offsetDays: 7 }),
        send('s1', 'WhatsApp: birthday code', 'whatsapp', 'Happy early birthday {{name}}! Enjoy a birthday discount with {{discount_code}} until your big day.', { templateName: 'birthday_offer', coupon: { code: 'unique per customer', offer: 'Set your offer', expiryHours: 240 } }),
        wait('w1', 5, 'days'),
        cond('c1', 'Has ordered yet?', 'Has ordered', 'is', 'Yes'),
        send('s2', 'SMS: code expires soon', 'sms', 'MENDEEZ: Your birthday code {{discount_code}} expires in 2 days. Shop: {{shop_link}}'),
        exit(),
      ],
      [E('t', 's1'), E('s1', 'w1'), E('w1', 'c1'), edge('c1', 'yes', 'x'), edge('c1', 'no', 's2'), E('s2', 'x')],
    ),
  },
  {
    id: 'back-in-stock', name: 'Back in stock', category: 'Revenue recovery',
    description: 'Notify customers who asked about a product when it is back in GTECH stock.',
    trigger: 'Product the customer asked about is back in GTECH stock', messages: 'WhatsApp with the product link', type: 'event', channels: ['whatsapp', 'sms'],
    settings: { event: 'Back in Stock', goalEvent: 'Complete Order', goalWindowAmount: 3, exitEvents: ['Complete Order'], exitOnGoal: true },
    build: () => g(
      [
        trig('Back in Stock', 'Product back in stock'),
        send('s1', 'WhatsApp: it is back', 'whatsapp', 'Good news {{name}}, {{product}} is back in stock! Get it before it sells out: {{product_link}}', { templateName: 'back_in_stock' }),
        waitEv('w1', 'Complete Order', 48, 'hours'),
        send('s2', 'SMS: last units', 'sms', 'MENDEEZ: {{product}} is selling fast: {{product_link}}'),
        exit(),
      ],
      [E('t', 's1'), E('s1', 'w1'), edge('w1', 'yes', 'x'), edge('w1', 'no', 's2'), E('s2', 'x')],
    ),
  },
  {
    id: 'price-drop', name: 'Price drop', category: 'Revenue recovery',
    description: 'Tell customers when a product they viewed or wishlisted goes on sale.',
    trigger: 'A viewed or wishlisted product goes on sale', messages: 'WhatsApp when the price drops, or email if there is no WhatsApp consent', type: 'event', channels: ['whatsapp', 'email'],
    settings: { event: 'Product Price Dropped', goalEvent: 'Complete Order', goalWindowAmount: 3, exitEvents: ['Complete Order'], exitOnGoal: true },
    build: () => g(
      [
        trig('Product Price Dropped', 'Price dropped'),
        cond('c1', 'Has WhatsApp consent?', 'Channel consent: WhatsApp', 'is', 'Yes'),
        send('s1', 'WhatsApp: price drop', 'whatsapp', '{{product}} just dropped from Rs {{old_price}} to Rs {{price}}! {{product_link}}', { templateName: 'price_drop' }),
        send('s2', 'Email: price drop', 'email', '{{product}} just dropped from Rs {{old_price}} to Rs {{price}}. Shop it here: {{product_link}}', { subject: '{{product}} is now Rs {{price}}' }),
        exit(),
      ],
      [E('t', 'c1'), edge('c1', 'yes', 's1'), edge('c1', 'no', 's2'), E('s1', 'x'), E('s2', 'x')],
    ),
  },
  {
    id: 'return-received', name: 'Return received', category: 'Orders & delivery',
    description: 'Once a return is delivered back, offer an exchange or store credit.',
    trigger: 'Return delivered back to us', messages: 'Exchange or store credit options', type: 'event', channels: ['whatsapp'],
    settings: { event: 'Return Received', goalEvent: 'Complete Order', goalWindowAmount: 14, exitEvents: [], exitOnGoal: false, quietHoursOn: false },
    build: () => g(
      [
        trig('Return Received', 'Return received'),
        send('s1', 'WhatsApp: exchange or store credit', 'whatsapp', 'We received your return for order {{order_no}}. Would you like an exchange or store credit?', { templateName: 'return_received', buttons: ['Exchange', 'Store credit'] }),
        waitEv('w1', 'Message Replied', 48, 'hours'),
        cond('c1', 'Chose Exchange?', 'Customer answer', 'is', 'Exchange'),
        cond('c2', 'Chose Store credit?', 'Customer answer', 'is', 'Store credit'),
        hook('h1', 'OMS: create exchange order', `${OMS}/exchange`, '{"type":"exchange"}'),
        hook('h2', 'OMS: issue store credit', `${OMS}/store-credit`, '{"type":"store-credit"}'),
        send('s2', 'Reminder', 'whatsapp', 'Hi {{name}}, just checking: exchange or store credit for your return?', { templateName: 'return_reminder' }),
        exit(),
      ],
      [E('t', 's1'), E('s1', 'w1'), edge('w1', 'yes', 'c1'), edge('w1', 'no', 's2'), edge('c1', 'yes', 'h1'), edge('c1', 'no', 'c2'), edge('c2', 'yes', 'h2'), edge('c2', 'no', 's2'), E('h1', 'x'), E('h2', 'x'), E('s2', 'x')],
    ),
  },
]

export const getFlowTemplate = (id: string) => FLOW_TEMPLATES.find((t) => t.id === id)

export function templateSettings(t: FlowTemplate): JourneySettings {
  return { ...defaultSettings(t.type), ...t.settings }
}

/** A blank flow: just a trigger. */
export function blankFlow(entryType: 'event' | 'one-time' | 'periodic', event: string): FlowGraph {
  const trigger: FlowNode = entryType === 'event'
    ? N('t', 'trigger', { label: 'Trigger', kind: 'event', event })
    : N('t', 'trigger', { label: entryType === 'one-time' ? 'Segment enters once' : 'Segment enters on schedule', kind: 'segment', segmentName: '' })
  return { nodes: [trigger, exit('x', 'Exit')], edges: [E('t', 'x')] }
}
