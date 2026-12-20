// Revenue attribution. Default window: an order within 7 days of a CLICK or 1 day of a VIEW (open/read).
// One order is attributed to one message: a click beats a view; within the same type the latest touch wins.

export interface Touch {
  messageId: string
  campaignId?: string | null
  campaignVersionId?: string | null
  journeyId?: string | null
  channel: string
  /** 'click' = the customer clicked; 'view' = opened / read the message. */
  type: 'click' | 'view'
  at: Date
}

export interface AttributionWindow {
  clickDays: number
  viewDays: number
}

export const DEFAULT_WINDOW: AttributionWindow = { clickDays: 7, viewDays: 1 }

export interface OrderForAttribution {
  id: string
  placedAt: Date
  total: number
  subtotal?: number
}

export interface Attribution {
  orderId: string
  messageId: string
  campaignId: string | null
  campaignVersionId: string | null
  journeyId: string | null
  channel: string
  touchType: 'click' | 'view'
  touchAt: Date
  revenue: number
}

const DAY = 86_400_000

export function inWindow(t: Touch, orderAt: Date, w: AttributionWindow): boolean {
  const dt = orderAt.getTime() - t.at.getTime()
  if (dt < 0) return false // touch after the order cannot cause it
  return dt <= (t.type === 'click' ? w.clickDays : w.viewDays) * DAY
}

/** The field that counts as revenue (campaign goal setting): order total by default. */
export function revenueOf(order: OrderForAttribution, field: 'total' | 'subtotal' = 'total'): number {
  const v = field === 'subtotal' ? order.subtotal ?? order.total : order.total
  return Math.round(v * 100) / 100
}

/**
 * Attribute one order. `windowFor` lets each campaign carry its own window (changed in the Goals step);
 * journeys / touches without a campaign use the default.
 */
export function attributeOrder(
  order: OrderForAttribution,
  touches: Touch[],
  windowFor: (t: Touch) => AttributionWindow = () => DEFAULT_WINDOW,
  revenueField: 'total' | 'subtotal' = 'total',
): Attribution | null {
  const eligible = touches.filter((t) => inWindow(t, order.placedAt, windowFor(t)))
  if (!eligible.length) return null
  const clicks = eligible.filter((t) => t.type === 'click')
  const pool = clicks.length ? clicks : eligible
  const winner = pool.reduce((a, b) => (b.at.getTime() > a.at.getTime() ? b : a))
  return {
    orderId: order.id,
    messageId: winner.messageId,
    campaignId: winner.campaignId ?? null,
    campaignVersionId: winner.campaignVersionId ?? null,
    journeyId: winner.journeyId ?? null,
    channel: winner.channel,
    touchType: winner.type,
    touchAt: winner.at,
    revenue: revenueOf(order, revenueField),
  }
}

/** Return on spend, null when nothing was spent. */
export function roas(revenue: number, cost: number): number | null {
  return cost > 0 ? Math.round((revenue / cost) * 100) / 100 : null
}
