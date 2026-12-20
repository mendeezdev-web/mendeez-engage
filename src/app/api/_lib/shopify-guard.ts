// Cross-checks of the unsigned Shopify webhook headers against the signed body (see the route).

export const MAX_WEBHOOK_AGE_MS = 7 * 86_400_000 // Shopify retries for 48h; markers are kept 30 days

/** Topic family <-> payload fields that every real delivery of that family carries. */
export function topicMatchesPayload(topic: string, body: Record<string, unknown>): boolean {
  const has = (...k: string[]) => k.some((x) => x in body)
  const family = topic.split('/')[0]
  // an order-shaped payload (line items / totals) belongs to orders, checkouts or carts only: it must not be replayed as products/delete, customers/redact ...
  if (has('line_items', 'total_price', 'financial_status') && family !== 'orders' && family !== 'checkouts' && family !== 'carts' && family !== 'refunds') return false
  switch (family) {
    case 'orders': return has('line_items', 'total_price', 'financial_status')
    case 'refunds': return has('order_id', 'transactions', 'refund_line_items')
    case 'customers': return has('email', 'phone', 'first_name', 'last_name', 'addresses', 'customer', 'shop_id', 'orders_requested', 'id')
    case 'checkouts': case 'carts': return has('token', 'line_items', 'cart_token')
    case 'products': return has('id') && (topic === 'products/delete' || has('title', 'variants', 'handle'))
    default: return true // unknown topics are ignored by the handler
  }
}
