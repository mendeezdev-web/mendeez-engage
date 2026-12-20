// Order ingestion (Shopify webhooks, GTECH sales), attribution recording, cart tracking.
import type { CustomerRow, Env } from '../types'
import { one, type Db } from '../db/rest'
import { getSetting } from '../lib/settings'
import { resolveCustomer } from './identity'
import { recordConsent } from './consent'
import { recordEvent, EVENT } from './events'
import { attributeOrder, type AttributionWindow, type Touch } from './attribution'
import { startCodFlow } from './cod-runner'
import { dispatchTriggers } from './triggers'

export interface ShopifyOrderPayload {
  id: number | string
  name?: string
  order_number?: number
  email?: string | null
  phone?: string | null
  created_at?: string
  cancelled_at?: string | null
  financial_status?: string
  total_price?: string
  subtotal_price?: string
  total_discounts?: string
  currency?: string
  payment_gateway_names?: string[]
  gateway?: string
  discount_codes?: Array<{ code: string }>
  checkout_token?: string
  cart_token?: string
  buyer_accepts_marketing?: boolean
  note_attributes?: Array<{ name: string; value: string }>
  customer?: ShopifyCustomerPayload | null
  shipping_address?: { phone?: string | null; city?: string | null; address1?: string | null; address2?: string | null; name?: string | null } | null
  billing_address?: { phone?: string | null; city?: string | null } | null
  line_items?: Array<{ product_id?: number | null; variant_title?: string | null; title: string; quantity: number; price: string }>
  source_name?: string
}

export interface ShopifyCustomerPayload {
  id: number | string
  email?: string | null
  phone?: string | null
  first_name?: string | null
  last_name?: string | null
  created_at?: string
  accepts_marketing?: boolean
  email_marketing_consent?: { state?: string } | null
  sms_marketing_consent?: { state?: string } | null
  default_address?: { city?: string | null; phone?: string | null } | null
  addresses?: Array<{ phone?: string | null; city?: string | null }>
  tags?: string
}

export const isCod = (o: Pick<ShopifyOrderPayload, 'payment_gateway_names' | 'gateway'>): boolean =>
  [...(o.payment_gateway_names ?? []), o.gateway ?? ''].some((g) => /cash on delivery|\bcod\b/i.test(g))

const fullName = (c?: ShopifyCustomerPayload | null) => [c?.first_name, c?.last_name].filter(Boolean).join(' ') || null

export async function upsertShopifyCustomer(db: Db, c: ShopifyCustomerPayload): Promise<CustomerRow | null> {
  const res = await resolveCustomer(db, {
    shopifyId: String(c.id), email: c.email, phone: c.phone ?? c.default_address?.phone ?? c.addresses?.find((a) => a.phone)?.phone,
    name: fullName(c), city: c.default_address?.city ?? null, source: 'shopify',
  })
  if (!res) return null
  const at = c.created_at ? new Date(c.created_at) : new Date()
  // only record an email opt-in the customer actually gave (Shopify's consent state), source = Shopify
  if (c.email_marketing_consent?.state === 'subscribed' || (c.accepts_marketing && !c.email_marketing_consent)) await recordConsent(db, res.customer.id, 'email', 'opted_in', 'shopify', { explicit: true, at })
  if (c.email_marketing_consent?.state === 'unsubscribed') await recordConsent(db, res.customer.id, 'email', 'opted_out', 'shopify', { at })
  if (c.sms_marketing_consent?.state === 'subscribed') await recordConsent(db, res.customer.id, 'sms', 'opted_in', 'shopify', { explicit: true, at })
  if (c.sms_marketing_consent?.state === 'unsubscribed') await recordConsent(db, res.customer.id, 'sms', 'opted_out', 'shopify', { at })
  if (res.created) await recordEvent(db, { name: EVENT.signedUp, customerId: res.customer.id, source: 'shopify', properties: { source: 'shopify' }, occurredAt: at, idempotencyKey: `shopify:customer:${c.id}:signup` })
  return res.customer
}

export async function upsertShopifyOrder(env: Env, db: Db, o: ShopifyOrderPayload, opts: { historical?: boolean } = {}): Promise<{ orderId: string; created: boolean } | null> {
  const phone = o.customer?.phone ?? o.shipping_address?.phone ?? o.billing_address?.phone ?? o.phone
  const res = await resolveCustomer(db, {
    shopifyId: o.customer?.id ? String(o.customer.id) : null, email: o.email ?? o.customer?.email, phone,
    name: fullName(o.customer) ?? o.shipping_address?.name ?? null, city: o.shipping_address?.city ?? null, source: 'shopify',
  })
  const customer = res?.customer ?? null
  if (customer) {
    const attr = (n: string) => o.note_attributes?.find((x) => x.name === n)?.value === 'true'
    const at = o.created_at ? new Date(o.created_at) : new Date()
    if (o.buyer_accepts_marketing) await recordConsent(db, customer.id, 'email', 'opted_in', 'checkout checkbox', { explicit: true, at })
    if (attr('whatsapp_opt_in')) await recordConsent(db, customer.id, 'whatsapp', 'opted_in', 'checkout checkbox', { explicit: true, at })
    if (attr('sms_opt_in')) await recordConsent(db, customer.id, 'sms', 'opted_in', 'checkout checkbox', { explicit: true, at })
  }

  const payment = isCod(o) ? 'cod' : 'prepaid'
  const total = Number(o.total_price ?? 0)
  const row = {
    shopify_order_id: String(o.id), order_number: o.name ?? (o.order_number ? `#${o.order_number}` : null), customer_id: customer?.id ?? null,
    source: 'online', payment_method: payment, financial_status: o.financial_status ?? null, total, subtotal: Number(o.subtotal_price ?? total),
    discount: Number(o.total_discounts ?? 0), currency: o.currency ?? 'PKR', city: o.shipping_address?.city ?? null,
    shipping_address: o.shipping_address ?? {}, discount_code: o.discount_codes?.[0]?.code ?? null, placed_at: o.created_at ?? new Date().toISOString(),
    ...(o.cancelled_at ? { cancelled_at: o.cancelled_at, oms_stage: 'cancelled' } : {}), raw: o,
  }
  const existing = await one<{ id: string; followup_done_at: string | null }>(db, 'orders', { shopify_order_id: String(o.id) })
  let orderId: string
  let created = false
  if (existing) {
    // never overwrite OMS-driven stage with a Shopify update unless Shopify cancelled
    const { raw: _raw, ...patch } = row
    await db.update('orders', { id: existing.id }, { ...patch, raw: o })
    orderId = existing.id
  } else {
    const ins = await db.insert<{ id: string }>('orders', row, { onConflict: 'shopify_order_id', ignoreDuplicates: true })
    if (!ins[0]) return upsertShopifyOrder(env, db, o, opts) // lost a race with a concurrent delivery: take the update path
    orderId = ins[0].id
    created = true
  }

  // Follow-ups (items, event, attribution, triggers, COD flow) run until they have all completed once (orders.followup_done_at),
  // NOT only on the delivery that inserted the order: if one of them throws, Shopify's retry finds the existing order and resumes here.
  // Every step is idempotent (items only when missing, event + trigger keys, cod_confirmations / message idempotency keys).
  if (created || !existing?.followup_done_at) {
    await runOrderFollowups(env, db, o, orderId, customer, row, payment, total, opts)
    await db.update('orders', { id: orderId }, { followup_done_at: new Date().toISOString() })
  } else if (customer) {
    await db.rpc('recompute_customer_stats', { p_customer: customer.id })
  }
  return { orderId, created }
}

async function runOrderFollowups(
  env: Env, db: Db, o: ShopifyOrderPayload, orderId: string, customer: CustomerRow | null,
  row: { order_number: string | null; placed_at: string; discount: number; city: string | null }, payment: 'cod' | 'prepaid', total: number, opts: { historical?: boolean },
): Promise<void> {
  const lines = o.line_items ?? []
  if (lines.length && (await db.count('order_items', { order_id: orderId })) === 0) {
    const shopIds = [...new Set(lines.map((l) => l.product_id).filter(Boolean).map(String))]
    const products = shopIds.length ? await db.select<{ id: string; shopify_id: string; category: string | null; collections: string[] }>('products', { where: { shopify_id: { in: shopIds } }, columns: 'id,shopify_id,category,collections' }) : []
    const byShop = new Map(products.map((p) => [p.shopify_id, p]))
    await db.insert('order_items', lines.map((l) => {
      const p = l.product_id ? byShop.get(String(l.product_id)) : undefined
      return { order_id: orderId, product_id: p?.id ?? null, shopify_product_id: l.product_id ? String(l.product_id) : null, variant: l.variant_title ?? null, title: l.title, category: p?.category ?? null, collection: p?.collections?.[0] ?? null, quantity: l.quantity, price: Number(l.price) }
    }))
  }

  if (customer) {
    await db.rpc('recompute_customer_stats', { p_customer: customer.id })
    const items = await db.select<{ title: string | null; category: string | null; quantity: number; price: number; product_id: string | null }>('order_items', { where: { order_id: orderId } })
    await recordEvent(db, {
      name: EVENT.completeOrder, customerId: customer.id, source: 'shopify', occurredAt: row.placed_at, idempotencyKey: `shopify:order:${o.id}:complete`,
      properties: { order_id: row.order_number, order_uuid: orderId, items: items.map((i) => ({ title: i.title, quantity: i.quantity, price: i.price, product_id: i.product_id })), categories: [...new Set(items.map((i) => i.category).filter(Boolean))], total, discount: row.discount, payment_method: payment, city: row.city },
    })
    await markCartConverted(db, o.checkout_token ?? o.cart_token)
    if (!opts.historical) await attributeOrderRecord(db, orderId)
    if (!opts.historical) await dispatchTriggers(env, db, { name: EVENT.completeOrder, customerId: customer.id, eventKey: `shopify:order:${o.id}:complete`, properties: { order_id: orderId, payment_method: payment, total, city: row.city } })
  }
  if (!opts.historical) await startCodFlow(env, db, orderId) // COD -> confirmation; prepaid -> order-confirmed message only (idempotent)
}

async function markCartConverted(db: Db, token?: string): Promise<void> {
  if (token) await db.update('carts', { token, status: 'open' }, { status: 'converted' }).catch(() => undefined)
}

// ---------------------------------------------------------------- attribution
interface MsgTouch {
  id: string; campaign_id: string | null; campaign_version_id: string | null; journey_id: string | null; channel: string
  read_at: string | null; clicked_at: string | null
}

/** Attribute one order to the message that earned it (7-day click / 1-day view by default, per-campaign override). */
export async function attributeOrderRecord(db: Db, orderId: string): Promise<boolean> {
  const order = await one<{ id: string; customer_id: string | null; total: number; subtotal: number; placed_at: string }>(db, 'orders', { id: orderId })
  if (!order?.customer_id) return false
  const def = await getSetting(db, 'attribution', { click_days: 7, view_days: 1, revenue_field: 'total' })
  const maxDays = Math.max(def.click_days, def.view_days, 30)
  const since = new Date(new Date(order.placed_at).getTime() - maxDays * 86_400_000).toISOString()
  const msgs = await db.select<MsgTouch>('messages', {
    where: { customer_id: order.customer_id, is_test: false, created_at: { gte: since } },
    columns: 'id,campaign_id,campaign_version_id,journey_id,channel,read_at,clicked_at', limit: 500,
  })
  const relevant = msgs.filter((m) => m.read_at || m.clicked_at)
  if (!relevant.length) return false

  const campaignIds = [...new Set(relevant.map((m) => m.campaign_id).filter((x): x is string => !!x))]
  const camps = campaignIds.length ? await db.select<{ id: string; goals: Array<{ attribution?: { click_days?: number; view_days?: number }; revenue_field?: string }> }>('campaigns', { where: { id: { in: campaignIds } }, columns: 'id,goals' }) : []
  const winByCampaign = new Map<string, AttributionWindow>(camps.map((c) => [c.id, { clickDays: c.goals?.[0]?.attribution?.click_days ?? def.click_days, viewDays: c.goals?.[0]?.attribution?.view_days ?? def.view_days }]))
  const revenueField: 'total' | 'subtotal' = camps.find((c) => c.goals?.[0]?.revenue_field === 'subtotal') ? 'subtotal' : def.revenue_field === 'subtotal' ? 'subtotal' : 'total'

  const touches: Touch[] = relevant.flatMap((m): Touch[] => {
    const base = { messageId: m.id, campaignId: m.campaign_id, campaignVersionId: m.campaign_version_id, journeyId: m.journey_id, channel: m.channel }
    return [
      ...(m.clicked_at ? [{ ...base, type: 'click' as const, at: new Date(m.clicked_at) }] : []),
      ...(m.read_at ? [{ ...base, type: 'view' as const, at: new Date(m.read_at) }] : []),
    ]
  })
  const result = attributeOrder(
    { id: order.id, placedAt: new Date(order.placed_at), total: Number(order.total), subtotal: Number(order.subtotal) },
    touches, (t) => (t.campaignId ? winByCampaign.get(t.campaignId) : undefined) ?? { clickDays: def.click_days, viewDays: def.view_days }, revenueField,
  )
  if (!result) return false
  await db.insert('attributions', {
    order_id: order.id, customer_id: order.customer_id, message_id: result.messageId, campaign_id: result.campaignId, journey_id: result.journeyId,
    campaign_version_id: result.campaignVersionId, channel: result.channel, touch_type: result.touchType, touch_at: result.touchAt.toISOString(), revenue: result.revenue,
  }, { onConflict: 'order_id', ignoreDuplicates: true })
  // journeys: mark the enrollment converted when its goal is met
  if (result.journeyId) await db.update('journey_enrollments', { journey_id: result.journeyId, customer_id: order.customer_id, converted_at: null }, { converted_at: new Date().toISOString() }).catch(() => undefined)
  return true
}
