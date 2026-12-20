// In-app notifications (bell icon) + email for important ones. Users choose what they get (notification_prefs).
import type { Env } from '../types'
import type { Db } from '../db/rest'
import { sendEmail } from '../providers/email'
import { escapeHtml } from './render'

export type NotificationType =
  | 'campaign_sent' | 'campaign_finished' | 'campaign_paused' | 'campaign_failed'
  | 'journey_paused' | 'journey_missing_content' | 'template_approved' | 'template_rejected'
  | 'approval_needed' | 'whatsapp_quality_drop' | 'email_bounce_high' | 'email_spam_high' | 'sms_balance_low'
  | 'upload_finished' | 'weekly_summary' | 'provider_failure' | 'delivery_rate_drop' | 'journey_stalled' | 'oms_writeback_failing' | 'email_warmup_advanced' | 'queue_dead_letter'

const EMAIL_WORTHY: NotificationType[] = [
  'campaign_failed', 'journey_paused', 'template_rejected', 'approval_needed', 'whatsapp_quality_drop',
  'email_bounce_high', 'email_spam_high', 'sms_balance_low', 'weekly_summary', 'provider_failure', 'delivery_rate_drop', 'journey_stalled',
]

export async function notify(env: Env, db: Db, n: { type: NotificationType; title: string; body?: string; severity?: 'info' | 'success' | 'warning' | 'critical'; link?: string; userId?: string | null }): Promise<void> {
  // do not spam the same alert: one per type+title per hour
  const recent = await db.select('notifications', { where: { type: n.type, title: n.title, created_at: { gte: new Date(Date.now() - 3_600_000).toISOString() } }, limit: 1 })
  if (recent.length) return
  const emailed = EMAIL_WORTHY.includes(n.type)
  await db.insert('notifications', {
    user_id: n.userId ?? null, type: n.type, title: n.title, body: n.body ?? null, severity: n.severity ?? 'info', link: n.link ?? null,
    emailed_at: emailed ? new Date().toISOString() : null,
  })
  if (emailed && env.ALERT_EMAIL) {
    const recipients = await recipientsFor(db, n.type, env.ALERT_EMAIL, n.userId ?? null)
    for (const to of recipients) {
      await sendEmail(env, {
        fromName: 'Mendeez Engage', fromLocal: 'alerts', to, subject: `[Mendeez Engage] ${n.title}`,
        html: `<p><strong>${escapeHtml(n.title)}</strong></p><p>${escapeHtml(n.body ?? '')}</p>`, idempotencyKey: `notif:${n.type}:${n.title}:${new Date().toISOString().slice(0, 13)}:${to}`,
      }).catch(() => undefined)
    }
  }
}

async function recipientsFor(db: Db, type: string, fallback: string, userId: string | null): Promise<string[]> {
  const users = await db.select<{ id: string; email: string; role: string }>('app_users', { where: userId ? { id: userId, active: true } : { active: true }, columns: 'id,email,role' })
  const wanted = users.filter((u) => (userId ? true : u.role === 'admin' || u.role === 'marketing_manager'))
  if (!wanted.length) return [fallback]
  const prefs = await db.select<{ user_id: string; email: boolean }>('notification_prefs', { where: { type } })
  const off = new Set(prefs.filter((p) => !p.email).map((p) => p.user_id))
  const out = wanted.filter((u) => !off.has(u.id)).map((u) => u.email)
  return out.length ? out : []
}
