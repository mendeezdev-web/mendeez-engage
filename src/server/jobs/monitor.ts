// Monitoring: provider failures, delivery-rate drops, stalled journeys, WhatsApp quality rating, SMS balance, OMS write-backs.
import type { Env } from '../types'
import type { Db } from '../db/rest'
import { notify } from '../core/notify'
import { getSetting } from '../lib/settings'
import { getWhatsAppHealth } from '../providers/whatsapp'
import { getSmsBalance } from '../providers/sms'

export interface ChannelHealth { channel: string; sent: number; failed: number }

/** Pure: which channels have a delivery problem in the window (>= 30 attempts and >= 25% failed). */
export function failingChannels(rows: ChannelHealth[], minSample = 30, threshold = 0.25): ChannelHealth[] {
  return rows.filter((r) => r.sent + r.failed >= minSample && r.failed / (r.sent + r.failed) >= threshold)
}

const RANK: Record<string, number> = { GREEN: 3, YELLOW: 2, RED: 1 }

export async function runMonitor(env: Env, db: Db): Promise<void> {
  const safe = async (name: string, fn: () => Promise<void>) => { try { await fn() } catch (e) { console.error(`monitor ${name}`, e) } }
  const now = Date.now()

  await safe('delivery', async () => {
    const since = new Date(now - 30 * 60_000).toISOString()
    const rows = await db.select<{ channel: string; status: string }>('messages', { where: { created_at: { gte: since }, is_test: false, status: { in: ['sent', 'delivered', 'read', 'failed'] } }, columns: 'channel,status', limit: 20000 })
    const agg = new Map<string, ChannelHealth>()
    for (const r of rows) { const a = agg.get(r.channel) ?? { channel: r.channel, sent: 0, failed: 0 }; if (r.status === 'failed') a.failed++; else a.sent++; agg.set(r.channel, a) }
    for (const f of failingChannels([...agg.values()])) {
      await notify(env, db, { type: 'delivery_rate_drop', title: `${f.channel} delivery rate dropped`, body: `${f.failed} of ${f.sent + f.failed} messages failed in the last 30 minutes.`, severity: 'critical' })
    }
  })

  await safe('journeys', async () => {
    const stalled = await db.count('journey_enrollments', { status: { in: ['active', 'waiting'] }, next_run_at: { lt: new Date(now - 15 * 60_000).toISOString() } })
    if (stalled > 0) await notify(env, db, { type: 'journey_stalled', title: 'A journey has stopped processing', body: `${stalled} customers are overdue by more than 15 minutes.`, severity: 'critical' })
  })

  await safe('oms', async () => {
    const stuck = await db.count('oms_outbox', { status: 'pending', attempts: { gte: 5 } })
    if (stuck > 0) await notify(env, db, { type: 'oms_writeback_failing', title: 'OMS write-back is failing', body: `${stuck} tags/notes could not be written to the OMS after several attempts.`, severity: 'critical' })
  })

  await safe('whatsapp', async () => {
    const h = await getWhatsAppHealth(env)
    const prev = (await db.select<{ detail: { quality_rating?: string; messaging_limit_tier?: string } }>('provider_health', { where: { provider: 'whatsapp' }, order: ['checked_at', 'desc'], limit: 1 }))[0]?.detail
    await db.insert('provider_health', { provider: 'whatsapp', ok: (RANK[h.quality_rating ?? 'GREEN'] ?? 3) >= 2, detail: h })
    const dropped = (RANK[h.quality_rating ?? 'GREEN'] ?? 3) < (RANK[prev?.quality_rating ?? 'GREEN'] ?? 3)
    const tierDown = prev?.messaging_limit_tier && h.messaging_limit_tier && tierNum(h.messaging_limit_tier) < tierNum(prev.messaging_limit_tier)
    if (dropped || tierDown) await notify(env, db, { type: 'whatsapp_quality_drop', title: 'WhatsApp quality rating or messaging limit dropped', body: `Quality ${prev?.quality_rating ?? '?'} -> ${h.quality_rating}; limit ${prev?.messaging_limit_tier ?? '?'} -> ${h.messaging_limit_tier}.`, severity: 'critical' })
  })

  await safe('sms', async () => {
    const bal = await getSmsBalance(env)
    if (bal == null) return
    const { low_balance_threshold } = await getSetting(db, 'sms', { low_balance_threshold: 5000 })
    await db.insert('provider_health', { provider: 'sms', ok: bal >= low_balance_threshold, detail: { balance: bal } })
    if (bal < low_balance_threshold) await notify(env, db, { type: 'sms_balance_low', title: 'SMS balance is running low', body: `Balance ${bal} is below ${low_balance_threshold}.`, severity: 'warning' })
  })
}

const tierNum = (t: string) => Number(/(\d+)/.exec(t.replace(/K/gi, '000'))?.[1] ?? 0)
