"use client"

import { useState } from 'react'
import { toast } from 'sonner'
import { Copy, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { CodeBlock, ConnectionBadge, FieldRow, Metric, MetricGrid, SettingCard, ToggleRow } from './shared'
import { SimpleSelect } from '@/components/app/simple-select'

const conns = [
  { id: 'shopify', name: 'Shopify', detail: 'Customers, orders, refunds, checkouts and products arrive by webhook.', note: 'Add the shop domain and Admin API token on the server, then register the webhooks.' },
  { id: 'oms', name: 'OMS', detail: 'Order stage changes arrive by webhook. COD confirmation tags are written back.', note: 'Add the OMS base URL, API key and webhook secret on the server.' },
  { id: 'gtech', name: 'GTECH (outlets)', detail: 'Daily import of in-store customers and purchases, matched by phone number.', note: 'Add the GTECH base URL and API key on the server.' },
]

export function StoreSection() {
  return (
    <div className="space-y-6">
      {conns.map((c) => (
        <SettingCard key={c.id} title={c.name} description={c.detail} action={<ConnectionBadge state="off">Not connected</ConnectionBadge>}>
          <MetricGrid>
            <Metric label="Last sync">–</Metric>
            <Metric label="Records synced">–</Metric>
          </MetricGrid>
          <p className="max-w-prose text-sm text-muted-foreground">{c.note}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => toast.info(`${c.name} is not connected yet. Sync becomes available once credentials are saved.`)}>
              <RefreshCw /> Re-sync
            </Button>
          </div>
        </SettingCard>
      ))}
    </div>
  )
}

const snippet = `<script async src="https://cdn.mendeez.com/track.js" data-key="YOUR_SITE_KEY"></script>`

export function WebsiteSection() {
  const [promptOn, setPromptOn] = useState(true)
  const [promptText, setPromptText] = useState('Get notified about new arrivals and sales')
  const [promptPages, setPromptPages] = useState('all')
  const [promptDelay, setPromptDelay] = useState('10')
  const [popupPos, setPopupPos] = useState('center')
  const [popupFreq, setPopupFreq] = useState('session')
  const [maxCloses, setMaxCloses] = useState('3')
  const [suppress, setSuppress] = useState(true)
  const [checking, setChecking] = useState(false)

  function verify() {
    setChecking(true)
    setTimeout(() => {
      setChecking(false)
      toast.info('Tracking script not detected yet. Add the snippet to your theme and try again.')
    }, 600)
  }

  return (
    <div className="space-y-6">
      <SettingCard
        title="Tracking script"
        description="One script in the Shopify theme tracks visitors and links them to their profile once known. It loads async and will not slow the site."
        action={<ConnectionBadge state="off">Not detected</ConnectionBadge>}
      >
        <FieldRow label="Install snippet" hint="Paste before </head> in theme.liquid, or install the Mendeez app block.">
          <div className="space-y-2">
            <CodeBlock>{snippet}</CodeBlock>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard?.writeText(snippet); toast.success('Snippet copied') }}><Copy /> Copy snippet</Button>
              <Button size="sm" variant="outline" disabled={checking} onClick={verify}><RefreshCw className={checking ? 'animate-spin' : ''} /> Verify install</Button>
            </div>
          </div>
        </FieldRow>
        <MetricGrid>
          <Metric label="Last event received">–</Metric>
          <Metric label="Events today">–</Metric>
        </MetricGrid>
      </SettingCard>

      <SettingCard title="Web push permission prompt" description="A soft prompt appears first. The browser's own prompt only shows if the visitor agrees." onSave={() => toast.success('Prompt settings saved')}>
        <ToggleRow title="Show soft prompt" description="Visitors who dismiss it are not asked again for 14 days.">
          <Switch checked={promptOn} onCheckedChange={setPromptOn} />
        </ToggleRow>
        <FieldRow label="Prompt text" htmlFor="prompt-text">
          <Input id="prompt-text" value={promptText} onChange={(e) => setPromptText(e.target.value)} disabled={!promptOn} />
        </FieldRow>
        <div className="grid gap-4 md:grid-cols-2">
          <FieldRow label="Show on pages">
            <SimpleSelect value={promptPages} onChange={setPromptPages} options={[{ value: 'all', label: 'All pages' }, { value: 'product', label: 'Product pages only' }, { value: 'collection', label: 'Collection pages only' }, { value: 'cart', label: 'Cart page' }]} />
          </FieldRow>
          <FieldRow label="Show after (seconds)" htmlFor="prompt-delay">
            <Input id="prompt-delay" type="number" min={0} value={promptDelay} onChange={(e) => setPromptDelay(e.target.value)} disabled={!promptOn} />
          </FieldRow>
        </div>
      </SettingCard>

      <SettingCard title="Pop-up defaults" description="Applied to new pop-ups. Each pop-up can override these." onSave={() => toast.success('Pop-up defaults saved')}>
        <div className="grid gap-4 md:grid-cols-2">
          <FieldRow label="Default format">
            <SimpleSelect value={popupPos} onChange={setPopupPos} options={[{ value: 'center', label: 'Centre pop-up' }, { value: 'full', label: 'Full screen' }, { value: 'slide', label: 'Slide-in' }, { value: 'top', label: 'Top bar' }, { value: 'bottom', label: 'Bottom bar' }, { value: 'teaser', label: 'Teaser tab' }]} />
          </FieldRow>
          <FieldRow label="How often it shows">
            <SimpleSelect value={popupFreq} onChange={setPopupFreq} options={[{ value: 'visitor', label: 'Once per visitor' }, { value: 'session', label: 'Once per session' }, { value: 'days', label: 'Every 7 days' }]} />
          </FieldRow>
          <FieldRow label="Never show again after closed (times)" htmlFor="max-closes">
            <Input id="max-closes" type="number" min={1} value={maxCloses} onChange={(e) => setMaxCloses(e.target.value)} />
          </FieldRow>
        </div>
        <ToggleRow title="Hide after sign-up" description="Never show a sign-up pop-up again once the visitor has signed up.">
          <Switch checked={suppress} onCheckedChange={setSuppress} />
        </ToggleRow>
      </SettingCard>
    </div>
  )
}
