// Buyer prediction + matching products. Pure scoring (testable); data loading is in jobs/recommend.ts.
// Score = likelihood (0..1) that a customer buys a product, from: what they bought / viewed / added to cart,
// similar customers' purchases, their price range, and whether they usually buy on sale.

export interface CustomerSignals {
  boughtCategories: Record<string, number>
  boughtCollections: Record<string, number>
  viewedCategories: Record<string, number>
  cartCategories: Record<string, number>
  boughtProductIds: string[]
  avgOrderItemPrice: number // typical price they pay per item (0 = unknown)
  saleShare: number // 0..1: share of their orders that used a discount / sale price
  /** Lift of co-purchase between what they own and the target product (from bought_together), 0 if none. */
  similarLift: number
}

export interface ProductInfo {
  id: string
  category: string | null
  collections: string[]
  price: number
  salePrice: number | null
  inStock: boolean
}

export const WEIGHTS = { bought: 0.28, collection: 0.12, viewed: 0.14, cart: 0.16, price: 0.14, sale: 0.08, similar: 0.08 } as const

const squash = (n: number) => 1 - Math.exp(-n / 2) // 1 purchase ~ .39, 3 ~ .78, 6 ~ .95

export function priceFit(avg: number, price: number): number {
  if (avg <= 0 || price <= 0) return 0.5 // unknown range: neutral
  return Math.max(0, 1 - Math.abs(Math.log(price / avg)) / Math.log(3)) // within 3x either way
}

export function scoreBuyer(c: CustomerSignals, p: ProductInfo): number {
  if (!p.inStock) return 0 // only in-stock products are recommended
  const cat = p.category ?? ''
  const eff = p.salePrice ?? p.price
  let s = 0
  s += WEIGHTS.bought * squash(c.boughtCategories[cat] ?? 0)
  s += WEIGHTS.collection * squash(p.collections.reduce((n, id) => n + (c.boughtCollections[id] ?? 0), 0))
  s += WEIGHTS.viewed * squash(c.viewedCategories[cat] ?? 0)
  s += WEIGHTS.cart * squash((c.cartCategories[cat] ?? 0) * 2)
  s += WEIGHTS.price * priceFit(c.avgOrderItemPrice, eff)
  s += WEIGHTS.sale * (p.salePrice && p.salePrice < p.price ? c.saleShare : 0)
  s += WEIGHTS.similar * Math.min(1, c.similarLift / 3)
  if (c.boughtProductIds.includes(p.id)) s *= 0.4 // they already own it
  return Math.round(Math.min(1, s) * 10000) / 10000
}

export function topCustomers<T extends { id: string }>(scored: Array<T & { score: number }>, n: number, minScore = 0.05): Array<T & { score: number }> {
  return scored.filter((x) => x.score >= minScore).sort((a, b) => b.score - a.score).slice(0, n)
}

export interface Pair { productId: string; withProductId: string; orders: number; lift: number }

/** Matching products: items often bought together with what the customer bought, in stock, not already owned. */
export function matchingProducts(bought: string[], pairs: Pair[], inStock: Set<string>, limit = 4): Array<{ productId: string; score: number }> {
  const owned = new Set(bought)
  const best = new Map<string, number>()
  for (const p of pairs) {
    if (!owned.has(p.productId) || owned.has(p.withProductId) || !inStock.has(p.withProductId)) continue
    const s = p.lift * Math.log2(1 + p.orders)
    best.set(p.withProductId, Math.max(best.get(p.withProductId) ?? 0, s))
  }
  return [...best].map(([productId, score]) => ({ productId, score })).sort((a, b) => b.score - a.score).slice(0, limit)
}
