"use client"

import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { SHOWN_CHANNELS } from '@/components/app/channel'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { api, useApiQuery } from '@/lib/api-client'
import { ConnectionBadge, FieldRow, GroupGate, Metric, MetricGrid, SaveBar, SettingCard } from './shared'
import { useSettingsGroup, type GroupResponse } from './useSettingsGroup'

interface Prefs { email: { from_name: string; from_local: string; reply_to: string }; sms: { low_balance_threshold: number } }
interface ChannelsResponse extends GroupResponse<Prefs> {
  status: {
    whatsapp: { configured: boolean; phoneNumberId: string | null; businessAccountId: string | null; webhookReady: boolean }
    sms: { configured: boolean; senderIdSet: boolean; webhookReady: boolean }
    email: { provider: 'resend' | 'ses'; configured: boolean; domain: string | null; webhookReady: boolean }
    push: { configured: boolean; projectId: string | null }
    livechat?: { override: 'on' | 'off' | null }
  }
  health: Record<string, { ok: boolean; checked_at: string }>
}

const yes = (b: boolean, ok = 'Ready', no = 'Not set') => (b ? ok : no)

function badge(configured: boolean, healthy: boolean | undefined, webhookReady: boolean): ReactNode {
  if (!configured) return <ConnectionBadge state="off">Not connected</ConnectionBadge>
  if (healthy === false) return <ConnectionBadge state="attention">Needs attention</ConnectionBadge>
  if (!webhookReady) return <ConnectionBadge state="pending">Webhook not ready</ConnectionBadge>
  return <ConnectionBadge state="connected">Connected</ConnectionBadge>
}

/** Website live chat: an instant on/off switch (saved as soon as it is flipped). The server environment can force it on or off. */
function LiveChatCard({ override }: { override: 'on' | 'off' | null }) {
  const q = useApiQuery<{ value: { enabled: boolean } }>('/api/admin/settings/livechat')
  const enabled = override ? override === 'on' : q.data?.value.enabled === true
  async function toggle(next: boolean) {
    const r = await api.put<{ value: { enabled: boolean } }>('/api/admin/settings/livechat', { enabled: next })
    if (r.ok) { toast.success(next ? 'Live chat is on. The chat button appears on your store.' : 'Live chat is off. The chat button is removed from your store.'); q.reload() }
    else toast.error(r.error)
  }
  return (
    <SettingCard
      title="Website live chat"
      description="A chat button on your store. Visitors write to you there, and their messages arrive in the Inbox on the customer's page. Replies only: it is never used for marketing."
      action={enabled ? <ConnectionBadge state="connected">On</ConnectionBadge> : <ConnectionBadge state="off">Off</ConnectionBadge>}
    >
      <div className="flex items-center gap-3">
        <Switch aria-label="Turn on website live chat" checked={enabled} disabled={q.loading || !!override} onCheckedChange={(c) => void toggle(c)} />
        <span className="text-sm">{enabled ? 'On' : 'Off'}</span>
      </div>
      {override && <p className="max-w-prose text-sm text-muted-foreground">The server setting LIVECHAT_ENABLED forces live chat {override}. Remove it from the server environment to use this switch.</p>}
      <p className="max-w-prose text-sm text-muted-foreground">The chat button needs the Mendeez tracking script on your store. Chats store the visitor's messages, so mention it in your privacy policy. Someone should be watching the Inbox.</p>
      {q.error && <p className="text-sm text-destructive" role="alert">{q.error}</p>}
    </SettingCard>
  )
}

export function ChannelsSection() {
  const form = useSettingsGroup<Prefs, ChannelsResponse>('channels', {
    label: 'Channel settings',
    validate: (p) => (!p.email.from_name.trim() ? 'From name should not be empty' : !/^[a-z0-9._-]{1,64}$/i.test(p.email.from_local) ? 'The from address can use letters, digits and . _ - only' : p.email.reply_to && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p.email.reply_to) ? 'Enter a valid reply-to email' : !(p.sms.low_balance_threshold >= 0) ? 'Low-balance alert must be 0 or more' : null),
  })
  const r = form.response

  return (
    <div className="space-y-6">
      <GroupGate form={form}>
        {(p) => {
          const s = r!.status
          const health = r!.health
          return (
            <>
              <SettingCard
                title="WhatsApp (Meta Cloud API)"
                description="Connect your Meta Business account and WhatsApp number. Opt-out by replying STOP is always on."
                action={badge(s.whatsapp.configured, health.whatsapp?.ok, s.whatsapp.webhookReady)}
              >
                <MetricGrid>
                  <Metric label="Phone number ID">{s.whatsapp.phoneNumberId ?? 'Not set'}</Metric>
                  <Metric label="Business account ID">{s.whatsapp.businessAccountId ?? 'Not set'}</Metric>
                  <Metric label="Incoming webhook">{yes(s.whatsapp.webhookReady)}</Metric>
                </MetricGrid>
                <p className="max-w-prose text-sm text-muted-foreground">
                  {s.whatsapp.configured ? 'The access token and app secret are stored on the server and are never shown here.' : 'Set WA_PHONE_NUMBER_ID and WA_ACCESS_TOKEN (and WA_VERIFY_TOKEN, WA_APP_SECRET for the webhook) in the server environment.'}
                </p>
              </SettingCard>

              <SettingCard
                title="SMS"
                description="Pakistan SMS aggregator with a PTA-registered sender ID."
                action={badge(s.sms.configured, health.sms?.ok, s.sms.webhookReady)}
              >
                <MetricGrid>
                  <Metric label="Sender ID">{yes(s.sms.senderIdSet, 'Set', 'Not set')}</Metric>
                  <Metric label="Delivery reports">{yes(s.sms.webhookReady)}</Metric>
                </MetricGrid>
                <FieldRow label="Low-balance alert below (Rs)" htmlFor="sms-low" hint="You get an alert in the bell when the SMS balance drops below this." className="max-w-xs">
                  <Input id="sms-low" type="number" min={0} value={p.sms.low_balance_threshold} onChange={(e) => form.set((d) => ({ ...d, sms: { ...d.sms, low_balance_threshold: e.target.value === '' ? 0 : Number(e.target.value) } }))} />
                </FieldRow>
                {!s.sms.configured && <p className="max-w-prose text-sm text-muted-foreground">Set SMS_API_URL and SMS_API_KEY in the server environment to connect your provider.</p>}
              </SettingCard>

              <SettingCard
                title="Email sending domain"
                description="Emails only go out from your verified domain. Authentication records protect deliverability."
                action={badge(s.email.configured, health.email?.ok, s.email.webhookReady)}
              >
                <MetricGrid>
                  <Metric label="Provider">{s.email.provider === 'ses' ? 'Amazon SES' : 'Resend'}</Metric>
                  <Metric label="Sending domain">{s.email.domain ?? 'Not set'}</Metric>
                  <Metric label="Bounce and complaint reports">{yes(s.email.webhookReady)}</Metric>
                </MetricGrid>
                <div className="grid gap-4 md:grid-cols-2">
                  <FieldRow label="From name" htmlFor="email-from-name"><Input id="email-from-name" value={p.email.from_name} onChange={(e) => form.set((d) => ({ ...d, email: { ...d.email, from_name: e.target.value } }))} /></FieldRow>
                  <FieldRow label="Default from address" htmlFor="email-from" hint="Only the part before @ is editable.">
                    <div className="flex items-center gap-2">
                      <Input id="email-from" value={p.email.from_local} onChange={(e) => form.set((d) => ({ ...d, email: { ...d.email, from_local: e.target.value.replace(/[^a-z0-9._-]/gi, '') } }))} />
                      <span className="text-sm text-muted-foreground">@{s.email.domain ?? 'your-domain'}</span>
                    </div>
                  </FieldRow>
                  <FieldRow label="Reply-to address" htmlFor="reply-to"><Input id="reply-to" type="email" value={p.email.reply_to} onChange={(e) => form.set((d) => ({ ...d, email: { ...d.email, reply_to: e.target.value } }))} /></FieldRow>
                </div>
                <p className="max-w-prose text-xs text-muted-foreground">Add the SPF, DKIM and DMARC records your email provider gives you for the sending domain. Bounce and spam complaint rates are monitored, and hard bounces are suppressed automatically.</p>
              </SettingCard>

              {SHOWN_CHANNELS.includes('push') && <SettingCard
                title="Web push"
                description="Browser push through Firebase Cloud Messaging. Only visitors who allowed notifications are reachable."
                action={s.push.configured ? <ConnectionBadge state="connected">Connected</ConnectionBadge> : <ConnectionBadge state="off">Not configured</ConnectionBadge>}
              >
                <MetricGrid>
                  <Metric label="Firebase project ID">{s.push.projectId ?? 'Not set'}</Metric>
                </MetricGrid>
                <p className="max-w-prose text-sm text-muted-foreground">
                  {s.push.configured ? 'The service account key is stored on the server and is never shown here.' : 'Set FCM_PROJECT_ID, FCM_CLIENT_EMAIL and FCM_PRIVATE_KEY in the server environment.'}
                </p>
              </SettingCard>}
              <LiveChatCard override={s.livechat?.override ?? null} />
              <SaveBar form={form} />
            </>
          )
        }}
      </GroupGate>
    </div>
  )
}
