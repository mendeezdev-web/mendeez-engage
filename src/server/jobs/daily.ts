// Daily jobs (02:00 Pakistan time = 21:00 UTC): partitions, housekeeping, RFM + lifecycle, recommendation scoring, GTECH + Shopify syncs,
// segment refresh, birthday journey, plus the weekly manager summary.
import type { Env } from '../types'
import type { Db } from '../db/rest'
import { refreshMatchingProducts } from './recommend'
import { importShopifyHistory, syncGtech, syncShopifyCatalogue, syncWhatsAppTemplates } from './sync'
import { enrollBirthdays } from './journeys'
import { runSegmentRefresh, snapshotSegmentSizes } from './segments'
import { notify } from '../core/notify'
import { sendEmail } from '../providers/email'
import { escapeHtml } from '../core/render'
import { getSetting } from '../lib/settings'
import { runSteps, type StepResult } from './guard'

/**
 * Daily work, split into steps so each /api/cron/daily call can run one group inside the route's maxDuration.
 * The SQL-only steps (partitions, prune, rfm, bought-together) are also scheduled directly in pg_cron (0011_cron.sql);
 * they stay here so a manual / fallback run is possible.
 */
export const dailySteps = {
  partitions: (_env: Env, db: Db) => db.rpc('ensure_event_partitions', { months_ahead: 3 }),
  prune: (_env: Env, db: Db) => db.rpc('prune_ephemeral'),
  'rfm+lifecycle': (_env: Env, db: Db) => db.rpc('refresh_customer_calculated'), // RFM score + lifecycle stage + VIP percentile
  'bought-together': (_env: Env, db: Db) => db.rpc('refresh_bought_together'),
  'shopify-catalogue': (env: Env, db: Db) => syncShopifyCatalogue(env, db),
  gtech: (env: Env, db: Db) => syncGtech(env, db),
  recommendations: (env: Env, db: Db) => refreshMatchingProducts(env, db), // scores + matching products refreshed at least daily
  segments: (env: Env, db: Db) => runSegmentRefresh(env, db, { staleMinutes: 20 * 60, limit: 20 }),
  'segment-history': (_env: Env, db: Db) => snapshotSegmentSizes(db),
  birthdays: (env: Env, db: Db) => enrollBirthdays(env, db),
  templates: (env: Env, db: Db) => syncWhatsAppTemplates(env, db),
} satisfies Record<string, (env: Env, db: Db) => Promise<unknown>>
export type DailyStep = keyof typeof dailySteps

/** Groups run by separate /api/cron/daily?group=... calls (each fits a serverless time budget). */
export const DAILY_GROUPS = {
  sql: ['partitions', 'prune', 'rfm+lifecycle', 'bought-together'],
  sync: ['shopify-catalogue', 'gtech', 'templates'],
  scoring: ['recommendations', 'segments', 'segment-history', 'birthdays'],
} as const satisfies Record<string, readonly DailyStep[]>
export type DailyGroup = keyof typeof DAILY_GROUPS

export async function runDailySteps(env: Env, db: Db, names: readonly DailyStep[]): Promise<StepResult[]> {
  return runSteps(names.map((n) => [`daily:${n}`, () => dailySteps[n](env, db)] as [string, () => Promise<unknown>]))
}

export const runDailyGroup = (env: Env, db: Db, group: DailyGroup) => runDailySteps(env, db, DAILY_GROUPS[group])

/** Everything, in order (used when one call has enough time, and by tests). */
export const runDaily = (env: Env, db: Db) => runDailySteps(env, db, Object.values(DAILY_GROUPS).flat())

/** Hourly: GTECH (so outlet purchases are at most 1h old), history import continuation, template approvals. */
export async function runHourly(env: Env, db: Db): Promise<StepResult[]> {
  return runSteps([
    ['hourly:gtech', () => syncGtech(env, db)],
    ['hourly:shopify-import', () => importShopifyHistory(env, db)],
    ['hourly:templates', () => syncWhatsAppTemplates(env, db)],
  ])
}

export async function sendWeeklySummary(env: Env, db: Db): Promise<void> {
  const cfg = await getSetting(db, 'weekly_summary', { enabled: true, recipients: [] as string[] })
  if (!cfg.enabled) return
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10)
  const days = await db.select<{ platform_revenue: number; online_revenue: number; platform_conversions: number; messages_sent: number }>('v_dashboard_daily', { where: { day: { gte: since } } })
  const sum = (k: 'platform_revenue' | 'online_revenue' | 'platform_conversions' | 'messages_sent') => days.reduce((n, d) => n + Number(d[k] ?? 0), 0)
  const top = await db.select<{ name: string; revenue: number; conversions: number }>('v_campaign_stats', { order: ['revenue', 'desc'], limit: 5 })
  const body = [
    `Revenue from the platform: Rs ${Math.round(sum('platform_revenue')).toLocaleString('en-US')} (${sum('online_revenue') ? ((sum('platform_revenue') / sum('online_revenue')) * 100).toFixed(1) : '0'}% of online revenue)`,
    `Conversions: ${sum('platform_conversions')}`, `Messages sent: ${sum('messages_sent').toLocaleString('en-US')}`, '', 'Top campaigns:',
    ...top.map((t) => `- ${t.name}: Rs ${Math.round(Number(t.revenue)).toLocaleString('en-US')} (${t.conversions} orders)`),
  ].join('\n')
  const managers = cfg.recipients.length ? cfg.recipients : (await db.select<{ email: string }>('app_users', { where: { role: { in: ['admin', 'marketing_manager'] }, active: true }, columns: 'email' })).map((u) => u.email)
  for (const to of managers) await sendEmail(env, { fromName: 'Mendeez Engage', fromLocal: 'reports', to, subject: 'Mendeez Engage: weekly results', html: `<pre style="font-family:inherit">${escapeHtml(body)}</pre>`, idempotencyKey: `weekly:${since}:${to}` }).catch(() => undefined)
  await notify(env, db, { type: 'weekly_summary', title: 'Weekly results summary is ready', body, severity: 'info', link: '/reports/dashboard' })
}
