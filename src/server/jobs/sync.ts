// External syncs: Shopify history import + products, GTECH outlet sales + stock, WhatsApp template status.
import type { Env } from '../types'
import { one, type Db } from '../db/rest'
import { resolveCustomer } from '../core/identity'
import { recordEvent, EVENT } from '../core/events'
import { upsertShopifyCustomer, upsertShopifyOrder, type ShopifyCustomerPayload, type ShopifyOrderPayload } from '../core/orders'
import { mapProduct, shopifyPages, type ShopifyProduct } from '../providers/shopify'
import { fetchGtechSales, fetchGtechStock } from '../providers/gtech'
import { listWhatsAppTemplates } from '../providers/whatsapp'
import { notify } from '../core/notify'

async function getState<T>(db: Db, key: string): Promise<T | null> {
  return (await one<{ value: T }>(db, 'sync_state', { key }))?.value ?? null
}
async function setState(db: Db, key: string, value: unknown): Promise<void> {
  await db.insert('sync_state', { key, value, updated_at: new Date().toISOString() }, { onConflict: 'key' })
}

/** Products + collections (real-time via products/* webhooks; this is the daily safety net and first import). */
export async function syncShopifyCatalogue(env: Env, db: Db): Promise<number> {
  let n = 0
  const collIds: Record<string, string[]> = {}
  for (const kind of ['custom_collections', 'smart_collections'] as const) {
    for await (const page of shopifyPages<{ id: number; title: string; handle: string }>(env, kind)) {
      await db.insert('collections', page.map((c) => ({ shopify_id: String(c.id), title: c.title, handle: c.handle })), { onConflict: 'shopify_id' })
      for (const c of page) {
        for await (const colls of shopifyPages<{ product_id: number }>(env, 'collects', { collection_id: String(c.id) })) for (const x of colls) (collIds[String(x.product_id)] ??= []).push(String(c.id))
      }
    }
  }
  for await (const page of shopifyPages<ShopifyProduct>(env, 'products')) {
    await db.insert('products', page.map((p) => mapProduct(p, collIds[String(p.id)] ?? [])), { onConflict: 'shopify_id' })
    n += page.length
  }
  return n
}

/**
 * One-time import of ALL Shopify history (customers, then orders). Resumable: `since_id` cursor in sync_state, processes
 * up to `maxPages` pages per call; the cron keeps calling until `done`. Historical orders do not start COD flows or journeys.
 */
export async function importShopifyHistory(env: Env, db: Db, maxPages = 8): Promise<{ done: boolean; imported: number }> {
  const st = (await getState<{ phase: 'catalogue' | 'customers' | 'orders' | 'done'; since_id: string }>(db, 'shopify_import')) ?? { phase: 'catalogue', since_id: '0' }
  if (st.phase === 'done') return { done: true, imported: 0 }
  let imported = 0
  if (st.phase === 'catalogue') {
    await syncShopifyCatalogue(env, db)
    st.phase = 'customers'; st.since_id = '0'
  }
  const resource = st.phase === 'customers' ? 'customers' : 'orders'
  let pages = 0
  let last = st.since_id
  let reachedEnd = true
  for await (const page of shopifyPages<ShopifyCustomerPayload & ShopifyOrderPayload>(env, resource, { since_id: st.since_id, ...(resource === 'orders' ? { status: 'any' } : {}) })) {
    for (const row of page) {
      if (resource === 'customers') await upsertShopifyCustomer(db, row)
      else await upsertShopifyOrder(env, db, row, { historical: true })
      last = String(row.id)
      imported++
    }
    if (++pages >= maxPages) { reachedEnd = false; break }
  }
  if (reachedEnd) { if (st.phase === 'customers') { st.phase = 'orders'; st.since_id = '0' } else st.phase = 'done' } else st.since_id = last
  await setState(db, 'shopify_import', st)
  return { done: st.phase === 'done', imported }
}

/** GTECH outlets: in-store purchases by phone number, at least daily. Also refreshes stock from GTECH. */
export async function syncGtech(env: Env, db: Db): Promise<number> {
  const since = (await getState<{ at: string }>(db, 'gtech_last_sync'))?.at ?? new Date(Date.now() - 2 * 86_400_000).toISOString()
  const startedAt = new Date().toISOString()
  let n = 0
  for (let page = 1; page; ) {
    const res = await fetchGtechSales(env, since, page)
    for (const sale of res.data) {
      const id = await resolveCustomer(db, { phone: sale.phone, name: sale.name, gtechId: sale.phone, source: 'gtech' })
      if (!id) continue // invalid phone: cannot attach
      const skus = [...new Set(sale.items.map((i) => i.sku))]
      const prods = skus.length ? await db.select<{ id: string; sku: string; category: string | null }>('products', { where: { sku: { in: skus } }, columns: 'id,sku,category' }) : []
      const bySku = new Map(prods.map((p) => [p.sku, p]))
      const ins = await db.insert<{ id: string }>('orders', {
        gtech_invoice_id: sale.invoice_id, customer_id: id.customer.id, source: 'in-store', payment_method: 'prepaid', oms_stage: sale.status === 'returned' ? 'returned' : 'delivered',
        total: sale.total, subtotal: sale.total + (sale.discount ?? 0), discount: sale.discount ?? 0, placed_at: sale.at, delivered_at: sale.at, city: null, order_number: `GT-${sale.invoice_id}`,
      }, { onConflict: 'gtech_invoice_id', ignoreDuplicates: true })
      // an existing order is RESUMED, not skipped: a previous run may have died after the order insert (items / event / stats missing)
      const orderId = ins[0]?.id ?? (await one<{ id: string }>(db, 'orders', { gtech_invoice_id: sale.invoice_id }))?.id
      if (!orderId) continue
      if ((await db.count('order_items', { order_id: orderId })) === 0 && sale.items.length) {
        await db.insert('order_items', sale.items.map((i) => ({ order_id: orderId, product_id: bySku.get(i.sku)?.id ?? null, title: i.title ?? i.sku, category: i.category ?? bySku.get(i.sku)?.category ?? null, quantity: i.quantity, price: i.price })))
      }
      await recordEvent(db, { name: EVENT.completeOrder, customerId: id.customer.id, source: 'gtech', occurredAt: sale.at, idempotencyKey: `gtech:${sale.invoice_id}`, properties: { order_id: `GT-${sale.invoice_id}`, total: sale.total, payment_method: 'prepaid', outlet: sale.outlet, channel: 'in-store' } })
      await db.rpc('recompute_customer_stats', { p_customer: id.customer.id })
      n++
    }
    page = res.next_page ?? 0
  }
  // stock: a product is "in stock" if any outlet / warehouse has units (GTECH stock wins for synced SKUs)
  const stock = (await fetchGtechStock(env)).data
  const qty = new Map<string, number>()
  for (const s of stock) qty.set(s.sku, (qty.get(s.sku) ?? 0) + s.quantity)
  for (const [sku, q] of qty) await db.update('products', { sku }, { in_stock: q > 0, stock_source: 'gtech' })
  await setState(db, 'gtech_last_sync', { at: startedAt })
  return n
}

/** Poll WhatsApp template approval status; notify on approval / rejection (with the reason). */
export async function syncWhatsAppTemplates(env: Env, db: Db): Promise<number> {
  const remote = await listWhatsAppTemplates(env)
  let changed = 0
  for (const r of remote) {
    const status = r.status.toLowerCase() === 'approved' ? 'approved' : r.status.toLowerCase() === 'rejected' ? 'rejected' : 'pending'
    const rows = await db.select<{ id: string; wa_status: string | null; name: string }>('templates', { where: { wa_template_name: r.name }, columns: 'id,wa_status,name' })
    for (const t of rows) {
      if (t.wa_status === status) continue
      await db.update('templates', { id: t.id }, { wa_status: status, wa_reject_reason: status === 'rejected' ? r.rejected_reason ?? 'Rejected by Meta' : null, wa_meta_id: r.id })
      changed++
      if (status !== 'pending') await notify(env, db, { type: status === 'approved' ? 'template_approved' : 'template_rejected', title: `WhatsApp template "${t.name}" ${status}`, body: status === 'rejected' ? r.rejected_reason ?? undefined : undefined, severity: status === 'approved' ? 'success' : 'warning', link: `/templates` })
    }
  }
  return changed
}
