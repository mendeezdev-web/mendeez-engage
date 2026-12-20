"use client"

import { useState } from 'react'
import { toast } from 'sonner'
import { Copy, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Switch } from '@/components/ui/switch'
import { fmtNum } from '@/data/mock'
import { CodeBlock, ConnectionBadge, FieldRow, Metric, MetricGrid, SettingCard, ToggleRow } from './shared'
import { SimpleSelect } from '@/components/app/simple-select'

interface Connection {
  id: string
  name: string
  detail: string
  connected: boolean
  lastSync: string
  records: string
  note: string
}

export function StoreSection() {
  const [conns, setConns] = useState<Connection[]>([
    { id: 'shopify', name: 'Shopify', detail: 'mendeez.myshopify.com', connected: true, lastSync: '2026-12-20 09:42', records: `${fmtNum(128_400)} customers · ${fmtNum(341_200)} orders`, note: 'Webhooks active: customers, orders, refunds, checkouts, products, collections' },
    { id: 'oms', name: 'OMS', detail: 'oms.mendeez.com/api', connected: true, lastSync: '2026-12-20 09:44', records: `${fmtNum(51_700)} stage changes in 30 days`, note: 'COD confirmation tags are written back to Pending Orders' },
    { id: 'gtech', name: 'GTECH (outlets)', detail: 'gtech.mendeez.com (daily at 03:00)', connected: false, lastSync: '2026-12-19 03:00', records: `${fmtNum(31_000)} in-store customers`, note: 'In-store purchases are matched by phone number. Last daily run failed: timeout.' },
  ])
  const [syncing, setSyncing] = useState<string | null>(null)
  const [progress, setProgress] = useState(0)

  function resync(c: Connection) {
    setSyncing(c.id)
    setProgress(0)
    let p = 0
    const t = setInterval(() => {
      p += 25
      setProgress(p)
      if (p >= 100) {
        clearInterval(t)
        setSyncing(null)
        setConns((list) => list.map((x) => (x.id === c.id ? { ...x, connected: true, lastSync: '2026-12-20 10:05' } : x)))
        toast.success(`${c.name} re-synced`)
      }
    }, 350)
  }

  return (
    <div className="space-y-6">
      {conns.map((c) => (
        <SettingCard
          key={c.id}
          title={c.name}
          description={c.detail}
          action={<ConnectionBadge state={c.connected ? 'connected' : 'attention'}>{c.connected ? 'Connected' : 'Needs attention'}</ConnectionBadge>}
        >
          <MetricGrid>
            <Metric label="Last sync">{c.lastSync}</Metric>
            <Metric label="Data">{c.records}</Metric>
          </MetricGrid>
          <p className={c.connected ? 'max-w-prose text-sm text-muted-foreground' : 'max-w-prose text-sm text-destructive'}>{c.note}</p>
          {syncing === c.id && <Progress value={progress} aria-label={`Syncing ${c.name}`} />}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={syncing !== null} onClick={() => resync(c)}>
              <RefreshCw className={syncing === c.id ? 'animate-spin' : ''} /> Re-sync
            </Button>
            <Button size="sm" variant="outline" onClick={() => toast.success(`${c.name} connection test passed`)}>Test connection</Button>
            {c.id === 'shopify' && <Button size="sm" variant="outline" onClick={() => toast('Full history import queued')}>Re-import all history</Button>}
          </div>
        </SettingCard>
      ))}
    </div>
  )
}

const snippet = `<script async src="https://cdn.mendeez.com/track.js" data-key="mdz_live_8f3a91c2"></script>`

export function WebsiteSection() {
  const [installed, setInstalled] = useState(true)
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
      setInstalled(true)
      toast.success('Tracking script detected on mendeez.com')
    }, 900)
  }

  return (
    <div className="space-y-6">
      <SettingCard
        title="Tracking script"
        description="One script in the Shopify theme tracks visitors and links them to their profile once known. It loads async and will not slow the site."
        action={<ConnectionBadge state={installed ? 'connected' : 'attention'}>{installed ? 'Installed' : 'Not detected'}</ConnectionBadge>}
      >
        <FieldRow label="Install snippet" hint="Paste before </head> in theme.liquid, or install the Mendeez app block.">
          <div className="space-y-2">
            <CodeBlock>{snippet}</CodeBlock>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard?.writeText(snippet); toast.success('Snippet copied') }}><Copy /> Copy snippet</Button>
              <Button size="sm" variant="outline" disabled={checking} onClick={verify}><RefreshCw className={checking ? 'animate-spin' : ''} /> Verify install</Button>
              <Button size="sm" variant="outline" onClick={() => setInstalled((i) => !i)}>Simulate {installed ? 'removal' : 'install'}</Button>
            </div>
          </div>
        </FieldRow>
        <MetricGrid>
          <Metric label="Last event received">2 minutes ago</Metric>
          <Metric label="Events today">{fmtNum(41_220)}</Metric>
          <Metric label="Script size">6.2 KB gzip</Metric>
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
