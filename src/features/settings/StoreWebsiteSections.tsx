"use client"

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Copy, KeyRound } from 'lucide-react'
import { SHOWN_CHANNELS } from '@/components/app/channel'
import { ErrorState } from '@/components/app/error-state'
import { SimpleSelect } from '@/components/app/simple-select'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { api, useApiQuery } from '@/lib/api-client'
import { CodeBlock, ConnectionBadge, FieldRow, GroupGate, Metric, MetricGrid, SaveBar, SettingCard, ToggleRow } from './shared'
import { useSettingsGroup, type GroupResponse } from './useSettingsGroup'

interface StoreResponse {
  status: { shopify: { configured: boolean; shop: string | null; webhookReady: boolean }; oms: { configured: boolean; webhookReady: boolean }; gtech: { configured: boolean } }
  last_sync: { shopify: string | null; oms: string | null; gtech: string | null }
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : 'Never')

export function StoreSection() {
  const q = useApiQuery<StoreResponse>('/api/admin/settings/store')
  if (q.loading && !q.data) return <div className="space-y-6" aria-busy="true"><Skeleton className="h-44 w-full" /><Skeleton className="h-44 w-full" /><Skeleton className="h-44 w-full" /></div>
  if (!q.data) return <Card><ErrorState title="Could not load the store connections" description={q.error ?? undefined} onRetry={q.reload} /></Card>
  const { status: s, last_sync: sync } = q.data

  const conns = [
    { id: 'shopify', name: 'Shopify', detail: 'Customers, orders, refunds, checkouts and products arrive by webhook.', configured: s.shopify.configured, webhookReady: s.shopify.webhookReady, last: sync.shopify, ref: s.shopify.shop ? `Shop ${s.shopify.shop}` : null, note: 'Set SHOPIFY_SHOP_DOMAIN and SHOPIFY_ADMIN_TOKEN in the server environment, then register the webhooks.', hookNote: 'SHOPIFY_WEBHOOK_SECRET is not set, so incoming webhooks cannot be verified.' },
    { id: 'oms', name: 'OMS', detail: 'Order stage changes arrive by webhook. COD confirmation tags are written back.', configured: s.oms.configured, webhookReady: s.oms.webhookReady, last: sync.oms, ref: null, note: 'Set OMS_BASE_URL and OMS_API_KEY in the server environment.', hookNote: 'OMS_WEBHOOK_SECRET is not set, so incoming webhooks cannot be verified.' },
    { id: 'gtech', name: 'GTECH (outlets)', detail: 'Daily import of in-store customers and purchases, matched by phone number.', configured: s.gtech.configured, webhookReady: true, last: sync.gtech, ref: null, note: 'Set GTECH_BASE_URL and GTECH_API_KEY in the server environment.', hookNote: '' },
  ]

  return (
    <div className="space-y-6">
      {conns.map((c) => (
        <SettingCard key={c.id} title={c.name} description={c.detail} action={c.configured ? (c.webhookReady ? <ConnectionBadge state="connected">Connected</ConnectionBadge> : <ConnectionBadge state="pending">Webhook secret missing</ConnectionBadge>) : <ConnectionBadge state="off">Not connected</ConnectionBadge>}>
          <MetricGrid>
            <Metric label="Last sync">{when(c.last)}</Metric>
            {c.ref && <Metric label="Connection">{c.ref}</Metric>}
          </MetricGrid>
          <p className="max-w-prose text-sm text-muted-foreground">
            {!c.configured ? c.note : !c.webhookReady ? c.hookNote : 'Credentials are set on the server. They are never shown here. Syncs run on their own schedule.'}
          </p>
        </SettingCard>
      ))}
    </div>
  )
}

const PUSH_SHOWN = SHOWN_CHANNELS.includes('push') // web push is hidden until a push provider is connected

interface WebsiteValue {
  push_prompt: { enabled: boolean; text: string; pages: string; delay_seconds: number }
  popup: { format: string; frequency: string; max_closes: number; hide_after_signup: boolean }
}
interface WebsiteResponse extends GroupResponse<WebsiteValue> { tracking?: { public_key: string | null; allowed_origins: string[] } }

export function WebsiteSection() {
  const form = useSettingsGroup<WebsiteValue, WebsiteResponse>('website', {
    label: 'Website settings',
    validate: (w) => (PUSH_SHOWN && !w.push_prompt.text.trim() ? 'Prompt text should not be empty' : w.push_prompt.delay_seconds < 0 || w.popup.max_closes < 1 ? 'Check the delay and close limit' : null),
  })
  const [origin, setOrigin] = useState('')
  const [key, setKey] = useState<string | null | undefined>(undefined) // undefined = use what the server returned
  const [rotating, setRotating] = useState(false)
  useEffect(() => setOrigin(window.location.origin), [])

  const siteKey = key !== undefined ? key : form.response?.tracking?.public_key ?? null
  const snippet = `<script async src="${origin}/api/engage.js" data-key="${siteKey ?? 'YOUR_SITE_KEY'}"></script>`

  async function rotate() {
    if (siteKey && !window.confirm('Generate a new site key? The script already installed on your site stops working until you paste the new snippet.')) return
    setRotating(true)
    const r = await api.post<{ public_key: string }>('/api/admin/tracking/key')
    setRotating(false)
    if (!r.ok) { toast.error(r.error); return }
    setKey(r.data.public_key)
    toast.success(siteKey ? 'New site key generated. Update the snippet on your site.' : 'Site key generated.')
  }

  return (
    <div className="space-y-6">
      <GroupGate form={form}>
        {(w) => (
          <>
            <SettingCard
              title="Tracking script"
              description="One script in the Shopify theme tracks visitors and links them to their profile once known. It loads async and will not slow the site."
              action={<ConnectionBadge state={siteKey ? 'connected' : 'off'}>{siteKey ? 'Site key ready' : 'No site key yet'}</ConnectionBadge>}
            >
              <FieldRow label="Install snippet" hint="Paste before </head> in theme.liquid.">
                <div className="space-y-2">
                  <CodeBlock>{snippet}</CodeBlock>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" disabled={!siteKey} onClick={() => { void navigator.clipboard?.writeText(snippet); toast.success('Snippet copied') }}><Copy /> Copy snippet</Button>
                    <Button size="sm" variant="outline" disabled={rotating} onClick={() => void rotate()}><KeyRound /> {siteKey ? 'Generate new key' : 'Generate site key'}</Button>
                  </div>
                </div>
              </FieldRow>
              <MetricGrid>
                <Metric label="Allowed origins">{form.response?.tracking?.allowed_origins.length ? form.response.tracking.allowed_origins.join(', ') : 'Any origin'}</Metric>
              </MetricGrid>
            </SettingCard>

            {PUSH_SHOWN && <SettingCard title="Web push permission prompt" description="A soft prompt appears first. The browser's own prompt only shows if the visitor agrees.">
              <ToggleRow title="Show soft prompt" description="Visitors who dismiss it are not asked again for 14 days.">
                <Switch checked={w.push_prompt.enabled} onCheckedChange={(c) => form.set((d) => ({ ...d, push_prompt: { ...d.push_prompt, enabled: c } }))} />
              </ToggleRow>
              <FieldRow label="Prompt text" htmlFor="prompt-text" error={!w.push_prompt.text.trim() ? 'Prompt text should not be empty' : undefined}>
                <Input id="prompt-text" value={w.push_prompt.text} onChange={(e) => form.set((d) => ({ ...d, push_prompt: { ...d.push_prompt, text: e.target.value } }))} disabled={!w.push_prompt.enabled} />
              </FieldRow>
              <div className="grid gap-4 md:grid-cols-2">
                <FieldRow label="Show on pages">
                  <SimpleSelect value={w.push_prompt.pages} onChange={(v) => form.set((d) => ({ ...d, push_prompt: { ...d.push_prompt, pages: v } }))} options={[{ value: 'all', label: 'All pages' }, { value: 'product', label: 'Product pages only' }, { value: 'collection', label: 'Collection pages only' }, { value: 'cart', label: 'Cart page' }]} />
                </FieldRow>
                <FieldRow label="Show after (seconds)" htmlFor="prompt-delay">
                  <Input id="prompt-delay" type="number" min={0} value={w.push_prompt.delay_seconds} onChange={(e) => form.set((d) => ({ ...d, push_prompt: { ...d.push_prompt, delay_seconds: Number(e.target.value) } }))} disabled={!w.push_prompt.enabled} />
                </FieldRow>
              </div>
            </SettingCard>}

            <SettingCard title="Pop-up defaults" description="Applied to new pop-ups. Each pop-up can override these.">
              <div className="grid gap-4 md:grid-cols-2">
                <FieldRow label="Default format">
                  <SimpleSelect value={w.popup.format} onChange={(v) => form.set((d) => ({ ...d, popup: { ...d.popup, format: v } }))} options={[{ value: 'center', label: 'Centre pop-up' }, { value: 'full', label: 'Full screen' }, { value: 'slide', label: 'Slide-in' }, { value: 'top', label: 'Top bar' }, { value: 'bottom', label: 'Bottom bar' }, { value: 'teaser', label: 'Teaser tab' }]} />
                </FieldRow>
                <FieldRow label="How often it shows">
                  <SimpleSelect value={w.popup.frequency} onChange={(v) => form.set((d) => ({ ...d, popup: { ...d.popup, frequency: v } }))} options={[{ value: 'visitor', label: 'Once per visitor' }, { value: 'session', label: 'Once per session' }, { value: 'days', label: 'Every 7 days' }]} />
                </FieldRow>
                <FieldRow label="Never show again after closed (times)" htmlFor="max-closes">
                  <Input id="max-closes" type="number" min={1} value={w.popup.max_closes} onChange={(e) => form.set((d) => ({ ...d, popup: { ...d.popup, max_closes: Number(e.target.value) } }))} />
                </FieldRow>
              </div>
              <ToggleRow title="Hide after sign-up" description="Never show a sign-up pop-up again once the visitor has signed up.">
                <Switch checked={w.popup.hide_after_signup} onCheckedChange={(c) => form.set((d) => ({ ...d, popup: { ...d.popup, hide_after_signup: c } }))} />
              </ToggleRow>
            </SettingCard>
            <SaveBar form={form} />
          </>
        )}
      </GroupGate>
    </div>
  )
}
