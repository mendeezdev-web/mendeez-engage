// Unique per-customer discount codes, generated at send time, with an expiry, synced to Shopify.
import type { Env } from '../types'
import type { Db } from '../db/rest'
import { randomCode } from '../lib/crypto'
import { getSetting } from '../lib/settings'
import { shopifyCreateDiscount } from '../providers/shopify'

export interface VoucherSettings { prefix: string; max_percent: number; max_fixed: number; default_expiry_days: number; single_use: boolean }
export const DEFAULT_VOUCHERS: VoucherSettings = { prefix: 'MDZ', max_percent: 30, max_fixed: 3000, default_expiry_days: 5, single_use: true }

export interface DiscountSpec { type: 'percentage' | 'fixed'; value: number; expiryDays?: number }

/** Discount limits are enforced here so neither a person nor the AI can exceed them. */
export function clampDiscount(spec: DiscountSpec, s: VoucherSettings): DiscountSpec {
  return { ...spec, value: Math.max(0, Math.min(spec.value, spec.type === 'percentage' ? s.max_percent : s.max_fixed)) }
}

export async function issueDiscountCode(env: Env, db: Db, spec: DiscountSpec, ctx: { customerId: string; campaignId?: string | null; journeyId?: string | null; now?: Date }): Promise<{ code: string; expiresAt: Date }> {
  const s = await getSetting(db, 'vouchers', DEFAULT_VOUCHERS)
  const d = clampDiscount(spec, s)
  const now = ctx.now ?? new Date()
  const expiresAt = new Date(now.getTime() + (d.expiryDays ?? s.default_expiry_days) * 86_400_000)
  const code = `${s.prefix}-${randomCode(6).toUpperCase()}`
  const rows = await db.insert<{ id: string }>('discount_codes', {
    code, customer_id: ctx.customerId, campaign_id: ctx.campaignId ?? null, journey_id: ctx.journeyId ?? null,
    discount_type: d.type, value: d.value, expires_at: expiresAt.toISOString(), single_use: s.single_use,
  })
  const id = rows[0]?.id
  try {
    const shop = await shopifyCreateDiscount(env, { code, type: d.type, value: d.value, expiresAt, singleUse: s.single_use })
    if (id) await db.update('discount_codes', { id }, { shopify_price_rule_id: shop.priceRuleId, shopify_discount_id: shop.discountId, sync_status: 'synced' })
  } catch {
    if (id) await db.update('discount_codes', { id }, { sync_status: 'failed' }) // retried by the cron job syncDiscountCodes
  }
  return { code, expiresAt }
}

export const formatExpiry = (d: Date) => d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Karachi' })
