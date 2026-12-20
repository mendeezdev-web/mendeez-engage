// Trigger scanners for journeys that depend on "something did NOT happen": browse abandonment, price drop, back in stock.
import type { Env } from '../types'
import { selectAll, type Db } from '../db/rest'
import { dispatchTriggers } from '../core/triggers'
import { recordEvent } from '../core/events'
import { scanAbandonedCarts } from './journeys'

/** Cart abandoned (idle 1h) + checkout abandoned (idle 30 min) -> trigger events. */
export async function runCartScanners(env: Env, db: Db): Promise<number> {
  return scanAbandonedCarts(env, db, async (customerId, name, properties, key) => {
    await recordEvent(db, { name, customerId, source: 'system', properties, idempotencyKey: `abandon:${key}` })
    await dispatchTriggers(env, db, { name, customerId, properties, eventKey: key })
  })
}

/** Viewed the same product 2+ times, no add to cart within 24 hours. Runs hourly. */
export async function scanBrowseAbandonment(env: Env, db: Db): Promise<number> {
  const since = new Date(Date.now() - 48 * 3_600_000).toISOString()
  const cutoff = Date.now() - 24 * 3_600_000
  const views = await selectAll<{ customer_id: string; occurred_at: string; properties: { product_id?: string } }>(db, 'events', { where: { name: 'Product Viewed', occurred_at: { gte: since }, customer_id: { notNull: true } }, columns: 'customer_id,occurred_at,properties' }, 1000, 20_000)
  const byKey = new Map<string, { customer: string; product: string; times: number[] }>()
  for (const v of views) {
    const product = v.properties?.product_id
    if (!product) continue
    const k = `${v.customer_id}:${product}`
    const e = byKey.get(k) ?? { customer: v.customer_id, product, times: [] }
    e.times.push(new Date(v.occurred_at).getTime())
    byKey.set(k, e)
  }
  let n = 0
  for (const e of byKey.values()) {
    if (e.times.length < 2 || Math.min(...e.times) > cutoff) continue // needs 2+ views, first one at least 24h ago
    const carts = await db.select('events', { where: { name: 'Added to Cart', customer_id: e.customer, occurred_at: { gte: new Date(Math.min(...e.times)).toISOString() } }, limit: 1 })
    if (carts.length) continue
    const key = `browse:${e.customer}:${e.product}:${new Date(Math.min(...e.times)).toISOString().slice(0, 10)}`
    const id = await recordEvent(db, { name: 'Browse Abandoned', customerId: e.customer, source: 'system', properties: { product_id: e.product, views: e.times.length }, idempotencyKey: key })
    if (id) { await dispatchTriggers(env, db, { name: 'Browse Abandoned', customerId: e.customer, properties: { product_id: e.product }, eventKey: key }); n++ }
  }
  return n
}

/** Price drop: a viewed / wishlisted product goes on sale -> event for everyone who viewed it in the last 30 days. */
export async function emitPriceDrop(env: Env, db: Db, productId: string, newPrice: number, oldPrice: number): Promise<number> {
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString()
  const viewers = await selectAll<{ customer_id: string }>(db, 'events', { where: { name: { in: ['Product Viewed', 'Added to Wishlist'] }, occurred_at: { gte: since }, customer_id: { notNull: true }, 'properties->>product_id': productId } as never, columns: 'customer_id' }, 1000, 20_000)
  let n = 0
  for (const id of [...new Set(viewers.map((v) => v.customer_id))]) {
    const key = `pricedrop:${productId}:${newPrice}:${id}`
    if (await recordEvent(db, { name: 'Price Dropped', customerId: id, source: 'shopify', properties: { product_id: productId, price: newPrice, old_price: oldPrice }, idempotencyKey: key })) {
      await dispatchTriggers(env, db, { name: 'Price Dropped', customerId: id, properties: { product_id: productId }, eventKey: key }); n++
    }
  }
  return n
}

/** Back in stock: for customers who asked about the product ("Back in Stock Requested" event). */
export async function emitBackInStock(env: Env, db: Db, productId: string): Promise<number> {
  const asked = await selectAll<{ customer_id: string }>(db, 'events', { where: { name: 'Back in Stock Requested', customer_id: { notNull: true }, 'properties->>product_id': productId } as never, columns: 'customer_id' }, 1000, 20_000)
  let n = 0
  for (const id of [...new Set(asked.map((a) => a.customer_id))]) {
    const key = `restock:${productId}:${id}:${new Date().toISOString().slice(0, 10)}`
    if (await recordEvent(db, { name: 'Back in Stock', customerId: id, source: 'gtech', properties: { product_id: productId }, idempotencyKey: key })) {
      await dispatchTriggers(env, db, { name: 'Back in Stock', customerId: id, properties: { product_id: productId }, eventKey: key }); n++
    }
  }
  return n
}
