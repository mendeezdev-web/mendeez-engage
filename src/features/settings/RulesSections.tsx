"use client"

import { RULE_DEFAULTS } from '@/data/rates'
import { useState } from 'react'
import { toast } from 'sonner'
import { Plus, Trash2 } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { fmtNum } from '@/data/mock'
import { CodeBlock, ConnectionBadge, FieldRow, Metric, MetricGrid, SettingCard, ToggleRow } from './shared'
import { SimpleSelect } from '@/components/app/simple-select'

const timezones = [
  { value: 'Asia/Karachi', label: 'Asia/Karachi (PKT, UTC+5)' },
  { value: 'Asia/Dubai', label: 'Asia/Dubai (GST, UTC+4)' },
  { value: 'Europe/London', label: 'Europe/London (GMT)' },
  { value: 'America/New_York', label: 'America/New_York (EST)' },
]

const warmupStages = [
  { stage: 1, limit: 200, until: 50_000, done: true },
  { stage: 2, limit: 300, until: 150_000, done: true },
  { stage: 3, limit: 500, until: 400_000, done: false },
  { stage: 4, limit: 1_000, until: 1_000_000, done: false },
  { stage: 5, limit: 2_000, until: 0, done: false },
]

export function SendingRulesSection() {
  const [perWeek, setPerWeek] = useState<number>(RULE_DEFAULTS.capPerWeek)
  const [perDay, setPerDay] = useState<number>(RULE_DEFAULTS.capPerDay)
  const [capOn, setCapOn] = useState(true)
  const [quietOn, setQuietOn] = useState(true)
  const [quietFrom, setQuietFrom] = useState('22:00')
  const [quietTo, setQuietTo] = useState('09:00')
  const [smartOn, setSmartOn] = useState(true)
  const [smartHours, setSmartHours] = useState([24])
  const [tz, setTz] = useState('Asia/Karachi')
  const [throttleOn, setThrottleOn] = useState(true)
  const [batch, setBatch] = useState('5000')
  const [approvalOn, setApprovalOn] = useState(true)
  const [approvalSize, setApprovalSize] = useState(String(RULE_DEFAULTS.approvalThreshold))
  const [warmupOn, setWarmupOn] = useState(true)
  const [error, setError] = useState<string>()

  function save() {
    if (perDay > perWeek) { setError('Daily cap cannot be higher than the weekly cap'); return }
    if (quietFrom === quietTo) { setError('Quiet hours start and end must differ'); return }
    setError(undefined)
    toast.success('Sending rules saved')
  }

  const sentSoFar = 220_000
  const current = warmupStages.find((s) => sentSoFar < s.until) ?? warmupStages[warmupStages.length - 1]
  const remaining = current.until ? current.until - sentSoFar : 0
  const next = warmupStages[warmupStages.indexOf(current) + 1]

  return (
    <div className="space-y-6">
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      <SettingCard title="Frequency cap" description="Limits marketing messages per customer across all channels. Order updates never count toward the cap." onSave={save}>
        <ToggleRow title="Apply frequency cap by default" description="New campaigns start with the cap switched on.">
          <Switch checked={capOn} onCheckedChange={setCapOn} />
        </ToggleRow>
        <div className="grid gap-4 md:grid-cols-2">
          <FieldRow label="Max marketing messages per week" htmlFor="cap-week">
            <Input id="cap-week" type="number" min={1} max={14} value={perWeek} disabled={!capOn} onChange={(e) => setPerWeek(Number(e.target.value))} />
          </FieldRow>
          <FieldRow label="Max marketing messages per day" htmlFor="cap-day">
            <Input id="cap-day" type="number" min={1} max={5} value={perDay} disabled={!capOn} onChange={(e) => setPerDay(Number(e.target.value))} />
          </FieldRow>
        </div>
        <p className="text-xs text-muted-foreground">Currently {perDay} per day and {perWeek} per week. About {fmtNum(2_480)} sends were skipped by the cap in the last 7 days.</p>
      </SettingCard>

      <SettingCard title="Quiet hours (do not disturb)" description="Marketing messages wait until quiet hours end. Transactional messages are not held." onSave={save}>
        <ToggleRow title="Apply quiet hours by default">
          <Switch checked={quietOn} onCheckedChange={setQuietOn} />
        </ToggleRow>
        <div className="grid gap-4 md:grid-cols-3">
          <FieldRow label="From" htmlFor="q-from"><Input id="q-from" type="time" value={quietFrom} disabled={!quietOn} onChange={(e) => setQuietFrom(e.target.value)} /></FieldRow>
          <FieldRow label="Until" htmlFor="q-to"><Input id="q-to" type="time" value={quietTo} disabled={!quietOn} onChange={(e) => setQuietTo(e.target.value)} /></FieldRow>
          <FieldRow label="Time zone"><SimpleSelect value={tz} onChange={setTz} options={timezones} /></FieldRow>
        </div>
      </SettingCard>

      <SettingCard title="Smart Send" description="Skips customers who already received a message from us recently." onSave={save}>
        <ToggleRow title="Apply Smart Send by default">
          <Switch checked={smartOn} onCheckedChange={setSmartOn} />
        </ToggleRow>
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <Label>Smart Send window</Label>
            <Badge variant="secondary">{smartHours[0]} hours</Badge>
          </div>
          <Slider aria-label="Smart Send window in hours" value={smartHours} min={1} max={72} disabled={!smartOn} onValueChange={(v) => setSmartHours(Array.isArray(v) ? v : [v])} />
          <p className="text-xs text-muted-foreground">Customers who received any marketing message in the last {smartHours[0]} hours are skipped.</p>
        </div>
      </SettingCard>

      <SettingCard title="Throttling and approval" description="Protect the website and support team from large bursts." onSave={save}>
        <ToggleRow title="Throttle large sends" description="Send in batches instead of all at once.">
          <Switch checked={throttleOn} onCheckedChange={setThrottleOn} />
        </ToggleRow>
        <div className="grid gap-4 md:grid-cols-2">
          <FieldRow label="Messages per hour" htmlFor="batch"><Input id="batch" type="number" value={batch} disabled={!throttleOn} onChange={(e) => setBatch(e.target.value)} /></FieldRow>
          <FieldRow label="Approval needed above (audience size)" htmlFor="approval" hint="A manager must approve campaigns larger than this.">
            <Input id="approval" type="number" value={approvalSize} disabled={!approvalOn} onChange={(e) => setApprovalSize(e.target.value)} />
          </FieldRow>
        </div>
        <ToggleRow title="Require manager approval for large sends">
          <Switch checked={approvalOn} onCheckedChange={setApprovalOn} />
        </ToggleRow>
      </SettingCard>

      <SettingCard
        title="Email IP warm-up"
        description="Sending speed rises step by step as volume builds. Campaigns above the limit are queued automatically."
        action={<Badge variant="secondary">Stage {current.stage} of {warmupStages.length}</Badge>}
        onSave={() => toast.success('Warm-up settings saved')}
      >
        <ToggleRow title="Automatic IP warm-up">
          <Switch checked={warmupOn} onCheckedChange={setWarmupOn} />
        </ToggleRow>
        <MetricGrid>
          <Metric label="Current limit">Up to {fmtNum(current.limit)} emails a minute</Metric>
          {next && remaining > 0 && <Metric label="Next stage">{fmtNum(remaining)} more emails until {fmtNum(next.limit)} a minute</Metric>}
        </MetricGrid>
        <Table>
          <TableHeader><TableRow><TableHead>Stage</TableHead><TableHead>Speed</TableHead><TableHead>Until total sent</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
          <TableBody>
            {warmupStages.map((s) => (
              <TableRow key={s.stage}>
                <TableCell className="tabular-nums">{s.stage}</TableCell>
                <TableCell>{fmtNum(s.limit)} / min</TableCell>
                <TableCell>{s.until ? fmtNum(s.until) : 'Full speed'}</TableCell>
                <TableCell>{s.stage === current.stage ? <Badge variant="info">Current</Badge> : s.done ? <Badge variant="success">Done</Badge> : <Badge variant="outline">Upcoming</Badge>}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <p className="text-xs text-muted-foreground">If bounce or spam complaint rates rise, sending slows down automatically and an alert is sent.</p>
      </SettingCard>
    </div>
  )
}

export function TrackingLinksSection() {
  const [source, setSource] = useState('mendeez')
  const [medium, setMedium] = useState('{channel}')
  const [campaign, setCampaign] = useState('{campaign_name}_{send_date}')
  const [term, setTerm] = useState('')
  const [content, setContent] = useState('{variant}')
  const [auto, setAuto] = useState(true)
  const [domain, setDomain] = useState('go.mendeez.com')
  const [shortenOn, setShortenOn] = useState(true)
  const [domainStatus, setDomainStatus] = useState<'verified' | 'pending'>('verified')

  const slug = (v: string) => v.replace('{channel}', 'whatsapp').replace('{campaign_name}', 'winter-kurta-launch').replace('{send_date}', '2026-12-12').replace('{variant}', 'a')
  const preview = `https://mendeez.com/products/winter-embroidered-kurta?utm_source=${encodeURIComponent(slug(source))}&utm_medium=${encodeURIComponent(slug(medium))}&utm_campaign=${encodeURIComponent(slug(campaign))}${content ? `&utm_content=${encodeURIComponent(slug(content))}` : ''}${term ? `&utm_term=${encodeURIComponent(slug(term))}` : ''}`

  function save() {
    if (!source.trim() || !medium.trim() || !campaign.trim()) { toast.error('Source, medium and campaign naming are required'); return }
    toast.success('Tracking settings saved')
  }

  return (
    <div className="space-y-6">
      <SettingCard title="UTM settings" description="Added automatically to every link and button. Use {channel}, {campaign_name}, {send_date} and {variant} as placeholders." onSave={save}>
        <ToggleRow title="Add UTM tags automatically"><Switch checked={auto} onCheckedChange={setAuto} /></ToggleRow>
        <div className="grid gap-4 md:grid-cols-2">
          <FieldRow label="utm_source" htmlFor="utm-source" error={!source.trim() ? 'Source should not be empty' : undefined}><Input id="utm-source" value={source} disabled={!auto} onChange={(e) => setSource(e.target.value)} /></FieldRow>
          <FieldRow label="utm_medium" htmlFor="utm-medium" error={!medium.trim() ? 'Medium should not be empty' : undefined}><Input id="utm-medium" value={medium} disabled={!auto} onChange={(e) => setMedium(e.target.value)} /></FieldRow>
          <FieldRow label="utm_campaign" htmlFor="utm-campaign" error={!campaign.trim() ? 'Campaign naming should not be empty' : undefined}><Input id="utm-campaign" value={campaign} disabled={!auto} onChange={(e) => setCampaign(e.target.value)} /></FieldRow>
          <FieldRow label="utm_content" htmlFor="utm-content"><Input id="utm-content" value={content} disabled={!auto} onChange={(e) => setContent(e.target.value)} /></FieldRow>
          <FieldRow label="utm_term (optional)" htmlFor="utm-term"><Input id="utm-term" value={term} disabled={!auto} onChange={(e) => setTerm(e.target.value)} /></FieldRow>
        </div>
        <FieldRow label="Example link">
          <CodeBlock>{auto ? preview : 'https://mendeez.com/products/winter-embroidered-kurta'}</CodeBlock>
        </FieldRow>
      </SettingCard>

      <SettingCard
        title="Link shortener"
        description="Links in SMS and WhatsApp are shortened and tracked for clicks."
        action={<ConnectionBadge state={domainStatus === 'verified' ? 'connected' : 'pending'}>{domainStatus === 'verified' ? 'Verified' : 'Pending DNS'}</ConnectionBadge>}
        onSave={() => toast.success('Shortener settings saved')}
      >
        <ToggleRow title="Shorten links automatically"><Switch checked={shortenOn} onCheckedChange={setShortenOn} /></ToggleRow>
        <FieldRow label="Shortener domain" htmlFor="short-domain" hint="Add a CNAME for this domain pointing to links.mendeez.workers.dev.">
          <div className="flex gap-2">
            <Input id="short-domain" value={domain} disabled={!shortenOn} onChange={(e) => { setDomain(e.target.value); setDomainStatus('pending') }} />
            <Button variant="outline" onClick={() => { setDomainStatus('verified'); toast.success('Domain verified') }}>Verify</Button>
          </div>
        </FieldRow>
        <p className="text-xs text-muted-foreground">Example: https://{domain || 'go.mendeez.com'}/k7Fq2</p>
      </SettingCard>
    </div>
  )
}

interface VoucherRule { id: string; prefix: string; type: 'percent' | 'fixed'; amount: number; expiryDays: number; label: string }

export function VouchersSection() {
  const [rules, setRules] = useState<VoucherRule[]>([
    { id: 'v1', label: 'Win-back', prefix: 'WB', type: 'percent', amount: 10, expiryDays: 5 },
    { id: 'v2', label: 'Birthday', prefix: 'BDAY', type: 'percent', amount: 15, expiryDays: 14 },
    { id: 'v3', label: 'Welcome', prefix: 'HELLO', type: 'fixed', amount: 500, expiryDays: 7 },
  ])
  const [maxPercent, setMaxPercent] = useState('20')
  const [maxFixed, setMaxFixed] = useState('1000')
  const [singleUse, setSingleUse] = useState(true)
  const [sync, setSync] = useState(true)
  const [dialogLabel, setDialogLabel] = useState('')
  const [draft, setDraft] = useState({ label: '', prefix: '', type: 'percent', amount: '10', expiryDays: '7' })
  const [errors, setErrors] = useState<Record<string, string>>({})

  const limit = (r: { type: string; amount: number }) => (r.type === 'percent' ? Number(maxPercent) : Number(maxFixed))

  function add() {
    const e: Record<string, string> = {}
    if (!draft.label.trim()) e.label = 'Name should not be empty'
    if (!/^[A-Za-z0-9]{2,8}$/.test(draft.prefix)) e.prefix = 'Prefix must be 2 to 8 letters or digits'
    const amount = Number(draft.amount)
    if (!amount || amount <= 0) e.amount = 'Enter an amount above 0'
    else if (amount > limit({ type: draft.type, amount })) e.amount = `Above the limit of ${limit({ type: draft.type, amount })}${draft.type === 'percent' ? '%' : ''}`
    if (!Number(draft.expiryDays)) e.expiryDays = 'Enter expiry in days'
    setErrors(e)
    if (Object.keys(e).length) return
    setRules((r) => [...r, { id: `v${Date.now()}`, label: draft.label, prefix: draft.prefix.toUpperCase(), type: draft.type as 'percent' | 'fixed', amount, expiryDays: Number(draft.expiryDays) }])
    setDraft({ label: '', prefix: '', type: 'percent', amount: '10', expiryDays: '7' })
    setDialogLabel('')
    toast.success('Voucher rule added')
  }

  return (
    <div className="space-y-6">
      <SettingCard title="Discount limits" description="The AI assistant and designers can never exceed these limits." onSave={() => toast.success('Voucher limits saved')}>
        <div className="grid gap-4 md:grid-cols-2">
          <FieldRow label="Maximum percentage discount (%)" htmlFor="max-pct"><Input id="max-pct" type="number" value={maxPercent} onChange={(e) => setMaxPercent(e.target.value)} /></FieldRow>
          <FieldRow label="Maximum fixed discount (Rs)" htmlFor="max-fixed"><Input id="max-fixed" type="number" value={maxFixed} onChange={(e) => setMaxFixed(e.target.value)} /></FieldRow>
        </div>
        <ToggleRow title="Single use per customer" description="Each generated code can be redeemed once, by the customer it was issued to."><Switch checked={singleUse} onCheckedChange={setSingleUse} /></ToggleRow>
        <ToggleRow title="Sync codes to Shopify" description="A unique Shopify discount code is created per customer at send time."><Switch checked={sync} onCheckedChange={setSync} /></ToggleRow>
      </SettingCard>

      <SettingCard
        title="Code rules"
        description="Reusable rules for generating unique codes, such as WB-AYESHA-7K2Q."
        action={<Button size="sm" onClick={() => setDialogLabel('open')}><Plus /> Add rule</Button>}
      >
        {dialogLabel && (
          <div className="space-y-4 border-y py-4">
            <div className="grid gap-4 md:grid-cols-3">
              <FieldRow label="Name" htmlFor="v-label" error={errors.label}><Input id="v-label" value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} aria-invalid={!!errors.label} /></FieldRow>
              <FieldRow label="Prefix" htmlFor="v-prefix" error={errors.prefix}><Input id="v-prefix" value={draft.prefix} onChange={(e) => setDraft({ ...draft, prefix: e.target.value })} aria-invalid={!!errors.prefix} /></FieldRow>
              <FieldRow label="Type"><SimpleSelect value={draft.type} onChange={(v) => setDraft({ ...draft, type: v })} options={[{ value: 'percent', label: 'Percentage' }, { value: 'fixed', label: 'Fixed amount (Rs)' }]} /></FieldRow>
              <FieldRow label="Amount" htmlFor="v-amount" error={errors.amount}><Input id="v-amount" type="number" value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value })} aria-invalid={!!errors.amount} /></FieldRow>
              <FieldRow label="Expires after (days)" htmlFor="v-exp" error={errors.expiryDays}><Input id="v-exp" type="number" value={draft.expiryDays} onChange={(e) => setDraft({ ...draft, expiryDays: e.target.value })} aria-invalid={!!errors.expiryDays} /></FieldRow>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => { setDialogLabel(''); setErrors({}) }}>Cancel</Button>
              <Button onClick={add}>Add rule</Button>
            </div>
          </div>
        )}
        <Table>
          <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Prefix</TableHead><TableHead>Discount</TableHead><TableHead>Expiry</TableHead><TableHead>Limit check</TableHead><TableHead className="w-10"><span className="sr-only">Actions</span></TableHead></TableRow></TableHeader>
          <TableBody>
            {rules.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="font-medium">{r.label}</TableCell>
                <TableCell className="font-mono text-xs">{r.prefix}-XXXX</TableCell>
                <TableCell>{r.type === 'percent' ? `${r.amount}%` : `Rs ${fmtNum(r.amount)}`}</TableCell>
                <TableCell>{r.expiryDays} days</TableCell>
                <TableCell>{r.amount <= limit(r) ? <Badge variant="success">Within limit</Badge> : <Badge variant="destructive">Over limit</Badge>}</TableCell>
                <TableCell><Button variant="ghost" size="icon-sm" aria-label={`Delete rule ${r.label}`} onClick={() => { setRules((x) => x.filter((y) => y.id !== r.id)); toast('Rule removed') }}><Trash2 /></Button></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <div className="flex items-center gap-2"><Checkbox checked={singleUse} onCheckedChange={(c) => setSingleUse(!!c)} id="su" /><Label htmlFor="su">Single use per customer applies to all rules</Label></div>
      </SettingCard>
    </div>
  )
}
