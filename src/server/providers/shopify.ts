// Shopify Admin API helpers: discount codes, history import, product + collection sync.
import type { Env } from '../types'
import { httpFetch } from '../lib/http'

const base = (env: Env) => `https://${env.SHOPIFY_SHOP_DOMAIN}/admin/api/${env.SHOPIFY_API_VERSION || '2024-10'}`
const hdr = (env: Env) => ({ 'X-Shopify-Access-Token': env.SHOPIFY_ADMIN_TOKEN, 'Content-Type': 'application/json' })

async function sfetch(env: Env, path: string, init: RequestInit = {}): Promise<Response> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await httpFetch(path.startsWith('http') ? path : `${base(env)}${path}`, { ...init, headers: { ...hdr(env), ...(init.headers as Record<string, string> | undefined) } })
    if (res.status !== 429) return res
    await new Promise((r) => setTimeout(r, (Number(res.headers.get('retry-after')) || 2) * 1000))
  }
  throw new Error('Shopify rate limited')
}

export async function shopifyCreateDiscount(env: Env, d: { code: string; type: 'percentage' | 'fixed'; value: number; expiresAt: Date; singleUse: boolean }): Promise<{ priceRuleId: string; discountId: string }> {
  const rule = await sfetch(env, '/price_rules.json', {
    method: 'POST',
    body: JSON.stringify({ price_rule: {
      title: d.code, target_type: 'line_item', target_selection: 'all', allocation_method: 'across', customer_selection: 'all',
      value_type: d.type === 'percentage' ? 'percentage' : 'fixed_amount', value: `-${d.value}`,
      starts_at: new Date().toISOString(), ends_at: d.expiresAt.toISOString(), usage_limit: d.singleUse ? 1 : null, once_per_customer: d.singleUse,
    } }),
  })
  if (!rule.ok) throw new Error(`Shopify price rule ${rule.status}`)
  const ruleId = String(((await rule.json()) as { price_rule: { id: number } }).price_rule.id)
  const code = await sfetch(env, `/price_rules/${ruleId}/discount_codes.json`, { method: 'POST', body: JSON.stringify({ discount_code: { code: d.code } }) })
  if (!code.ok) throw new Error(`Shopify discount code ${code.status}`)
  return { priceRuleId: ruleId, discountId: String(((await code.json()) as { discount_code: { id: number } }).discount_code.id) }
}

/** Cursor-paginated REST listing (Link header). */
export async function* shopifyPages<T>(env: Env, resource: string, params: Record<string, string> = {}): AsyncGenerator<T[]> {
  let url: string | null = `${base(env)}/${resource}.json?${new URLSearchParams({ limit: '250', ...params })}`
  while (url) {
    const res: Response = await sfetch(env, url)
    if (!res.ok) throw new Error(`Shopify ${resource} ${res.status}`)
    const j = (await res.json()) as Record<string, T[]>
    yield j[resource] ?? []
    const link: string | null = res.headers.get('link')
    url = /<([^>]+)>;\s*rel="next"/.exec(link ?? '')?.[1] ?? null
  }
}

export interface ShopifyProduct {
  id: number; title: string; handle: string; product_type: string; published_at: string | null; created_at: string
  tags?: string; image?: { src: string } | null
  variants: Array<{ id: number; sku: string; price: string; compare_at_price: string | null; inventory_quantity: number; option1?: string | null; option2?: string | null; title: string }>
  options?: Array<{ name: string; values: string[] }>
}

export function mapProduct(p: ShopifyProduct, collectionIds: string[] = []): Record<string, unknown> {
  const prices = p.variants.map((v) => Number(v.price)).filter((n) => !Number.isNaN(n))
  const price = prices.length ? Math.min(...prices) : 0
  const compare = p.variants.map((v) => Number(v.compare_at_price ?? 0)).filter((n) => n > price)
  const stock = p.variants.reduce((n, v) => n + (v.inventory_quantity ?? 0), 0)
  const sizeOpt = p.options?.find((o) => /size/i.test(o.name))
  const colorOpt = p.options?.find((o) => /colou?r/i.test(o.name))
  return {
    shopify_id: String(p.id), title: p.title, handle: p.handle, sku: p.variants[0]?.sku ?? null,
    price: compare.length ? Math.min(...compare) : price, sale_price: compare.length ? price : null,
    image_url: p.image?.src ?? null, category: p.product_type || null, collections: collectionIds,
    sizes: sizeOpt?.values ?? [], colors: colorOpt?.values ?? [], in_stock: stock > 0,
    published_at: p.published_at, created_in_store_at: p.created_at, updated_at: new Date().toISOString(),
  }
}
