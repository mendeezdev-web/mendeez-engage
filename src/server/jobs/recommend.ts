// Daily recommendation scoring + on-demand "Find buyers for ..." (returns a ready, adjustable static segment).
import type { Env } from '../types'
import { selectAll, one, type Db } from '../db/rest'
import { matchingProducts, scoreBuyer, topCustomers, type CustomerSignals, type Pair, type ProductInfo } from '../core/recommend'

interface ProductRow { id: string; category: string | null; collections: string[]; price: number; sale_price: number | null; in_stock: boolean }
const toInfo = (p: ProductRow): ProductInfo => ({ id: p.id, category: p.category, collections: p.collections ?? [], price: Number(p.price), salePrice: p.sale_price == null ? null : Number(p.sale_price), inStock: p.in_stock })

const bump = (m: Record<string, number>, k: string | null | undefined, by = 1) => { if (k) m[k] = (m[k] ?? 0) + by }

export async function loadSignals(db: Db, ids: string[], pairs: Pair[] = [], target?: ProductInfo): Promise<Map<string, CustomerSignals>> {
  const out = new Map<string, CustomerSignals>(ids.map((id) => [id, { boughtCategories: {}, boughtCollections: {}, viewedCategories: {}, cartCategories: {}, boughtProductIds: [], avgOrderItemPrice: 0, saleShare: 0, similarLift: 0 }]))
  const orders = await selectAll<{ id: string; customer_id: string; discount: number }>(db, 'orders', { where: { customer_id: { in: ids }, oms_stage: { neq: 'cancelled' } }, columns: 'id,customer_id,discount' }, 1000, 20_000)
  const byOrder = new Map(orders.map((o) => [o.id, o]))
  const prices: Record<string, number[]> = {}
  const discounted: Record<string, number> = {}
  const orderCount: Record<string, number> = {}
  for (const o of orders) { orderCount[o.customer_id] = (orderCount[o.customer_id] ?? 0) + 1; if (Number(o.discount) > 0) discounted[o.customer_id] = (discounted[o.customer_id] ?? 0) + 1 }
  for (let i = 0; i < orders.length; i += 100) {
    const items = await selectAll<{ order_id: string; product_id: string | null; category: string | null; collection: string | null; price: number }>(db, 'order_items', { where: { order_id: { in: orders.slice(i, i + 100).map((o) => o.id) } }, columns: 'order_id,product_id,category,collection,price' }, 1000, 20_000)
    for (const it of items) {
      const s = out.get(byOrder.get(it.order_id)!.customer_id)!
      bump(s.boughtCategories, it.category); bump(s.boughtCollections, it.collection)
      if (it.product_id) s.boughtProductIds.push(it.product_id)
      ;(prices[byOrder.get(it.order_id)!.customer_id] ??= []).push(Number(it.price))
    }
  }
  const since = new Date(Date.now() - 90 * 86_400_000).toISOString()
  for (const [name, key] of [['Product Viewed', 'viewedCategories'], ['Added to Cart', 'cartCategories']] as const) {
    const evs = await selectAll<{ customer_id: string; properties: { category?: string } }>(db, 'events', { where: { name, customer_id: { in: ids }, occurred_at: { gte: since } }, columns: 'customer_id,properties' }, 1000, 20_000)
    for (const e of evs) bump(out.get(e.customer_id)![key], e.properties?.category)
  }
  for (const [id, s] of out) {
    const p = prices[id] ?? []
    s.avgOrderItemPrice = p.length ? p.reduce((a, b) => a + b, 0) / p.length : 0
    s.saleShare = orderCount[id] ? (discounted[id] ?? 0) / orderCount[id]! : 0
    if (target) s.similarLift = pairs.filter((x) => x.withProductId === target.id && s.boughtProductIds.includes(x.productId)).reduce((m, x) => Math.max(m, x.lift), 0)
  }
  return out
}

async function loadPairs(db: Db): Promise<Pair[]> {
  return (await selectAll<{ product_id: string; with_product_id: string; orders: number; lift: number }>(db, 'bought_together', {}, 1000, 50_000))
    .map((r) => ({ productId: r.product_id, withProductId: r.with_product_id, orders: r.orders, lift: Number(r.lift) }))
}

export interface BuyerTarget { productId?: string; collectionId?: string; discount?: { category?: string; percent: number } }

/**
 * Find the customers most likely to buy a product / collection / discount and return them as a ready static segment
 * (the team can adjust it). Bounded per call; the 1,000 default keeps it inside one cron call's time budget.
 */
export async function findBuyers(_env: Env, db: Db, target: BuyerTarget, opts: { top?: number; name?: string; maxCustomers?: number } = {}): Promise<{ segmentId: string; size: number }> {
  let products: ProductRow[]
  if (target.productId) products = await db.select<ProductRow>('products', { where: { id: target.productId } })
  else if (target.collectionId) products = (await selectAll<ProductRow>(db, 'products', { where: { in_stock: true } })).filter((p) => p.collections?.includes(target.collectionId!)).slice(0, 20)
  else products = (await db.select<ProductRow>('products', { where: { in_stock: true }, limit: 100 })).filter((p) => !target.discount?.category || p.category === target.discount.category)
  const infos = products.map(toInfo).map((p) => (target.discount ? { ...p, salePrice: Math.round(p.price * (1 - target.discount.percent / 100)) } : p))
  if (!infos.length) throw new Error('no in-stock products match the target')
  const pairs = await loadPairs(db)

  const pool = await db.select<{ id: string }>('customer_facts', { where: { total_orders: { gte: 0 } }, columns: 'id', order: ['id', 'asc'], limit: opts.maxCustomers ?? 3000 })
  const scored: Array<{ id: string; score: number }> = []
  for (let i = 0; i < pool.length; i += 150) {
    const ids = pool.slice(i, i + 150).map((p) => p.id)
    const signals = await loadSignals(db, ids, pairs, infos[0])
    for (const [id, s] of signals) scored.push({ id, score: Math.max(...infos.map((p) => scoreBuyer(s, p))) })
  }
  const top = topCustomers(scored, opts.top ?? 1000)
  const seg = await db.insert<{ id: string }>('segments', {
    name: opts.name ?? 'Likely buyers', description: 'Predicted buyers, adjustable', kind: 'static', rules: { op: 'and', items: [] }, size: top.length,
  })
  const segmentId = seg[0]!.id
  if (top.length) await db.insert('segment_members', top.map((t) => ({ segment_id: segmentId, customer_id: t.id, score: t.score })))
  return { segmentId, size: top.length }
}

/** Daily: "matching product" suggestions for customers who bought recently (rotating window per run). */
export async function refreshMatchingProducts(_env: Env, db: Db, maxCustomers = 1500): Promise<number> {
  const cursor = (await one<{ value: { after?: string } }>(db, 'sync_state', { key: 'matching_cursor' }))?.value?.after ?? ''
  const people = await db.select<{ id: string }>('customers', { where: { total_orders: { gte: 1 }, merged_into: null, ...(cursor ? { id: { gt: cursor } } : {}) }, columns: 'id', order: ['id', 'asc'], limit: maxCustomers })
  const pairs = await loadPairs(db)
  const stock = new Set((await selectAll<{ id: string }>(db, 'products', { where: { in_stock: true }, columns: 'id' })).map((p) => p.id))
  let n = 0
  for (let i = 0; i < people.length; i += 100) {
    const ids = people.slice(i, i + 100).map((p) => p.id)
    const orders = await selectAll<{ id: string; customer_id: string }>(db, 'orders', { where: { customer_id: { in: ids }, placed_at: { gte: new Date(Date.now() - 180 * 86_400_000).toISOString() } }, columns: 'id,customer_id' }, 1000, 10_000)
    if (!orders.length) continue
    const items = await selectAll<{ order_id: string; product_id: string | null }>(db, 'order_items', { where: { order_id: { in: orders.map((o) => o.id).slice(0, 200) } }, columns: 'order_id,product_id' }, 1000, 10_000)
    const owner = new Map(orders.map((o) => [o.id, o.customer_id]))
    const bought: Record<string, string[]> = {}
    for (const it of items) if (it.product_id) (bought[owner.get(it.order_id)!] ??= []).push(it.product_id)
    const rows = Object.entries(bought).flatMap(([cid, list]) => matchingProducts(list, pairs, stock).map((m) => ({ customer_id: cid, product_id: m.productId, score: Math.min(9999, m.score), kind: 'matching', computed_at: new Date().toISOString() })))
    if (rows.length) await db.insert('customer_product_scores', rows, { onConflict: 'customer_id,product_id,kind' })
    n += rows.length
  }
  await db.insert('sync_state', { key: 'matching_cursor', value: { after: people.length < maxCustomers ? '' : people[people.length - 1]!.id }, updated_at: new Date().toISOString() }, { onConflict: 'key' })
  return n
}
