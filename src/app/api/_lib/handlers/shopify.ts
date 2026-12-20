// Shopify webhook processing (the route has already verified the HMAC and de-duplicated by X-Shopify-Webhook-Id).
import { one, type Db } from '@/server/db/rest'
import type { Env } from '@/server/types'
import { resolveCustomer } from '@/server/core/identity'
import { recordEvent, EVENT } from '@/server/core/events'
import { dispatchTriggers } from '@/server/core/triggers'
import { upsertShopifyCustomer, upsertShopifyOrder, type ShopifyCustomerPayload, type ShopifyOrderPayload } from '@/server/core/orders'
import { mapProduct, type ShopifyProduct } from '@/server/providers/shopify'
import { emitBackInStock, emitPriceDrop } from '@/server/jobs/scanners'

interface CheckoutPayload {
  id: number; token: string; cart_token?: string; email?: string | null; phone?: string | null; total_price?: string; abandoned_checkout_url?: string
  customer?: ShopifyCustomerPayload | null; line_items?: Array<{ product_id?: number; title: string; quantity: number; price: string }>; completed_at?: string | null
  shipping_address?: { phone?: string | null; city?: string | null } | null
}

export async function handleShopifyTopic(env: Env, db: Db, topic: string, body: Record<string, unknown>): Promise<void> {
  switch (topic) {
    case 'customers/create':
    case 'customers/update':
      await upsertShopifyCustomer(db, body as unknown as ShopifyCustomerPayload)
      return
    case 'customers/redact':
    case 'customers/data_request':
      // compliance webhooks: handled through the admin data-request tools so exports/deletions are logged
      await db.insert('data_requests', { kind: topic === 'customers/redact' ? 'delete' : 'export', status: 'pending' })
      return
    case 'orders/create':
    case 'orders/updated':
    case 'orders/paid':
    case 'orders/edited':
      await upsertShopifyOrder(env, db, body as unknown as ShopifyOrderPayload)
      return
    case 'orders/cancelled': {
      const o = body as unknown as ShopifyOrderPayload
      await upsertShopifyOrder(env, db, { ...o, cancelled_at: o.cancelled_at ?? new Date().toISOString() })
      const row = await one<{ id: string; customer_id: string | null }>(db, 'orders', { shopify_order_id: String(o.id) })
      if (row?.customer_id) await db.rpc('recompute_customer_stats', { p_customer: row.customer_id })
      return
    }
    case 'refunds/create': {
      const r = body as { id: number; order_id: number; created_at: string; note?: string; transactions?: Array<{ amount: string; kind: string }> }
      const order = await one<{ id: string; customer_id: string | null }>(db, 'orders', { shopify_order_id: String(r.order_id) })
      if (!order) return
      const amount = (r.transactions ?? []).filter((t) => t.kind === 'refund').reduce((n, t) => n + Number(t.amount), 0)
      await db.insert('refunds', { shopify_refund_id: String(r.id), order_id: order.id, amount, reason: r.note ?? null, at: r.created_at }, { onConflict: 'shopify_refund_id', ignoreDuplicates: true })
      if (order.customer_id) await db.rpc('recompute_customer_stats', { p_customer: order.customer_id })
      return
    }
    case 'checkouts/create':
    case 'checkouts/update':
    case 'carts/create':
    case 'carts/update':
      await handleCart(env, db, topic.startsWith('checkouts') ? 'checkout' : 'cart', body as unknown as CheckoutPayload)
      return
    case 'products/create':
    case 'products/update': {
      const p = body as unknown as ShopifyProduct
      const old = await one<{ price: number; sale_price: number | null; in_stock: boolean; id: string; collections?: string[] }>(db, 'products', { shopify_id: String(p.id) })
      const mapped = mapProduct(p, old?.collections ?? [])
      const rows = await db.insert<{ id: string; price: number; sale_price: number | null; in_stock: boolean }>('products', mapped, { onConflict: 'shopify_id' })
      const now = rows[0]
      if (old && now) {
        const was = old.sale_price ?? old.price, is = now.sale_price ?? now.price
        if (Number(is) < Number(was)) await emitPriceDrop(env, db, now.id, Number(is), Number(was))
        if (!old.in_stock && now.in_stock) await emitBackInStock(env, db, now.id)
      }
      return
    }
    case 'products/delete':
      await db.update('products', { shopify_id: String((body as { id: number }).id) }, { in_stock: false })
      return
    default:
      console.log('ignored shopify topic', topic)
  }
}

/** Carts and checkouts feed the abandoned-cart / abandoned-checkout journeys (idle timers run in the cron job). */
async function handleCart(env: Env, db: Db, kind: 'cart' | 'checkout', p: CheckoutPayload): Promise<void> {
  const res = (p.email || p.phone || p.customer) ? await resolveCustomer(db, { email: p.email ?? p.customer?.email, phone: p.phone ?? p.customer?.phone ?? p.shipping_address?.phone, shopifyId: p.customer?.id ? String(p.customer.id) : null, name: [p.customer?.first_name, p.customer?.last_name].filter(Boolean).join(' ') || null, source: 'shopify' }) : null
  const token = String(p.token ?? p.id)
  if (p.completed_at) { await db.update('carts', { token }, { status: 'converted' }); return }
  const items = (p.line_items ?? []).map((l) => ({ product_id: l.product_id, title: l.title, quantity: l.quantity, price: Number(l.price) }))
  await db.insert('carts', {
    token, kind, customer_id: res?.customer.id ?? null, items, total: Number(p.total_price ?? 0), status: 'open', recovery_url: p.abandoned_checkout_url ?? null, updated_at: new Date().toISOString(),
  }, { onConflict: 'token' })
  if (res && kind === 'checkout') {
    await recordEvent(db, { name: EVENT.checkoutStarted, customerId: res.customer.id, source: 'shopify', properties: { items, cart_total: Number(p.total_price ?? 0) }, idempotencyKey: `checkout:${token}:started` })
    await dispatchTriggers(env, db, { name: EVENT.checkoutStarted, customerId: res.customer.id, properties: { cart_total: Number(p.total_price ?? 0) }, eventKey: `checkout:${token}` })
  }
}
