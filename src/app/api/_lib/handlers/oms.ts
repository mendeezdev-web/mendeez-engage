// OMS webhook processing: order stage changes (approved, cancelled, booked, dispatched, delivered, returned, refused) + courier status.
import { z } from 'zod'
import { one, type Db } from '@/server/db/rest'
import type { Env } from '@/server/types'
import { recordEvent, EVENT } from '@/server/core/events'
import { dispatchTriggers } from '@/server/core/triggers'
import { onOmsStageChanged } from '@/server/core/cod-runner'

export const omsStagePayload = z.object({
  event_id: z.string().min(1).max(200),
  order_ref: z.string().min(1).max(100), // Shopify order id OR order number as shown in the OMS (#1001)
  stage: z.enum(['approved', 'cancelled', 'booked', 'dispatched', 'delivered', 'returned', 'refused']).optional(),
  courier_status: z.string().max(60).optional(), // out_for_delivery | delivery_failed | delivered | ...
  at: z.string().refine((v) => !Number.isNaN(Date.parse(v)), 'must be an ISO date-time').optional(),
  courier: z.string().max(100).optional(),
  tracking_number: z.string().max(100).optional(),
  tracking_url: z.string().max(500).optional(),
  note: z.string().max(1000).optional(),
})
export type OmsStagePayload = z.infer<typeof omsStagePayload>

type OrderRef = { id: string; customer_id: string | null; oms_stage: string }

export async function handleOmsStage(env: Env, db: Db, p: OmsStagePayload): Promise<'ok' | 'unknown_order'> {
  const order = (await one<OrderRef>(db, 'orders', { shopify_order_id: p.order_ref })) ?? (await one<OrderRef>(db, 'orders', { order_number: p.order_ref }))
  if (!order) return 'unknown_order'
  const at = p.at ?? new Date().toISOString()
  const patch: Record<string, unknown> = {}
  if (p.stage) {
    patch.oms_stage = p.stage
    if (p.stage === 'cancelled') patch.cancelled_at = at
    if (p.stage === 'delivered') patch.delivered_at = at
    await db.insert('order_stage_history', { order_id: order.id, stage: p.stage, at, source: 'oms', note: p.note ?? null, raw: p }, { onConflict: 'order_id,stage,at', ignoreDuplicates: true })
  }
  if (p.courier_status) patch.courier_status = p.courier_status
  if (p.courier) patch.courier = p.courier
  if (p.tracking_number) patch.tracking_number = p.tracking_number
  if (p.tracking_url) patch.tracking_url = p.tracking_url
  if (Object.keys(patch).length) await db.update('orders', { id: order.id }, patch)

  if (order.customer_id) {
    if (p.stage && ['delivered', 'returned', 'refused', 'cancelled'].includes(p.stage)) await db.rpc('recompute_customer_stats', { p_customer: order.customer_id })
    const props = { order_id: order.id, stage: p.stage ?? null, previous_stage: order.oms_stage, courier_status: p.courier_status ?? null, courier: p.courier ?? null, tracking_link: p.tracking_url ?? null }
    await recordEvent(db, { name: EVENT.orderStageChanged, customerId: order.customer_id, source: 'oms', occurredAt: at, properties: props, idempotencyKey: `oms:${p.event_id}` })
    // order confirmed / shipped / delivered / delivery-failed / return-received journeys start here
    await dispatchTriggers(env, db, { name: EVENT.orderStageChanged, customerId: order.customer_id, properties: props, eventKey: `oms:${p.event_id}` })
  }
  if (p.stage) await onOmsStageChanged(env, db, order.id, p.stage) // the team acted: stop COD automation
  return 'ok'
}
