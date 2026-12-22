"use client"

import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { EmptyState } from '@/components/app/empty-state'
import { SimpleSelect } from '@/components/app/simple-select'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { fmtNum } from '@/lib/format'
import { CodeBlock, ConnectionBadge, FieldRow, GroupGate, Metric, MetricGrid, SaveBar, SettingCard, ToggleRow } from './shared'
import { useSettingsGroup, type GroupResponse } from './useSettingsGroup'

interface Rules {
  frequency_cap: { per_day: number; per_week: number }
  quiet_hours: { enabled: boolean; start: string; end: string }
  timezone: string
  smart_send_window_hours: number
  throttle_per_hour: number
  approval_audience_threshold: number
  defaults: { frequency_cap: boolean; quiet_hours: boolean; smart_send: boolean }
}
interface RulesResponse extends GroupResponse<Rules> {
  warmup?: { stages: { idx: number; min_total_sent: number; per_minute: number; label: string }[]; state: { total_sent: number; paused: boolean; slowdown_factor: number; slowdown_reason: string | null } | null }
}

function validateRules(r: Rules): string | null {
  if (!(r.frequency_cap.per_day >= 1 && r.frequency_cap.per_week >= 1)) return 'Frequency caps must be at least 1'
  if (r.frequency_cap.per_day > r.frequency_cap.per_week) return 'Daily cap cannot be higher than the weekly cap'
  if (r.quiet_hours.start === r.quiet_hours.end) return 'Quiet hours start and end must differ'
  if (!(r.throttle_per_hour >= 1)) return 'Messages per hour must be at least 1'
  if (!(r.approval_audience_threshold >= 1)) return 'Approval limit must be at least 1'
  return null
}

const num = (v: string) => (v === '' ? 0 : Number(v))

export function SendingRulesSection() {
  const form = useSettingsGroup<Rules, RulesResponse>('sending-rules', { label: 'Sending rules', validate: validateRules })
  const warmup = form.response?.warmup

  return (
    <div className="space-y-6">
      <GroupGate form={form}>
        {(r) => {
          const set = form.set
          const capErr = r.frequency_cap.per_day > r.frequency_cap.per_week ? 'Daily cap cannot be higher than the weekly cap' : undefined
          return (
            <>
              <SettingCard title="Frequency cap" description="Limits marketing messages per customer across all channels. Order updates never count toward the cap.">
                <ToggleRow title="Apply frequency cap by default" description="New campaigns start with the cap switched on.">
                  <Switch checked={r.defaults.frequency_cap} onCheckedChange={(c) => set((d) => ({ ...d, defaults: { ...d.defaults, frequency_cap: c } }))} />
                </ToggleRow>
                <div className="grid gap-4 md:grid-cols-2">
                  <FieldRow label="Max marketing messages per week" htmlFor="cap-week">
                    <Input id="cap-week" type="number" min={1} max={50} value={r.frequency_cap.per_week} onChange={(e) => set((d) => ({ ...d, frequency_cap: { ...d.frequency_cap, per_week: num(e.target.value) } }))} />
                  </FieldRow>
                  <FieldRow label="Max marketing messages per day" htmlFor="cap-day" error={capErr}>
                    <Input id="cap-day" type="number" min={1} max={20} value={r.frequency_cap.per_day} onChange={(e) => set((d) => ({ ...d, frequency_cap: { ...d.frequency_cap, per_day: num(e.target.value) } }))} aria-invalid={!!capErr} />
                  </FieldRow>
                </div>
                <p className="text-xs text-muted-foreground">Currently {r.frequency_cap.per_day} per day and {r.frequency_cap.per_week} per week.</p>
              </SettingCard>

              <SettingCard title="Quiet hours (do not disturb)" description="Marketing messages wait until quiet hours end. Transactional messages are not held.">
                <ToggleRow title="Apply quiet hours" description="When off, marketing messages can go out at any hour.">
                  <Switch checked={r.quiet_hours.enabled} onCheckedChange={(c) => set((d) => ({ ...d, quiet_hours: { ...d.quiet_hours, enabled: c }, defaults: { ...d.defaults, quiet_hours: c } }))} />
                </ToggleRow>
                <div className="grid gap-4 md:grid-cols-3">
                  <FieldRow label="From" htmlFor="q-from"><Input id="q-from" type="time" value={r.quiet_hours.start} disabled={!r.quiet_hours.enabled} onChange={(e) => set((d) => ({ ...d, quiet_hours: { ...d.quiet_hours, start: e.target.value } }))} /></FieldRow>
                  <FieldRow label="Until" htmlFor="q-to"><Input id="q-to" type="time" value={r.quiet_hours.end} disabled={!r.quiet_hours.enabled} onChange={(e) => set((d) => ({ ...d, quiet_hours: { ...d.quiet_hours, end: e.target.value } }))} /></FieldRow>
                  <FieldRow label="Time zone" hint="All sending times use Pakistan time.">
                    <SimpleSelect value={r.timezone} onChange={() => undefined} disabled options={[{ value: r.timezone, label: r.timezone === 'Asia/Karachi' ? 'Asia/Karachi (PKT, UTC+5)' : r.timezone }]} />
                  </FieldRow>
                </div>
              </SettingCard>

              <SettingCard title="Smart Send" description="Skips customers who already received a message from us recently.">
                <ToggleRow title="Apply Smart Send by default">
                  <Switch checked={r.defaults.smart_send} onCheckedChange={(c) => set((d) => ({ ...d, defaults: { ...d.defaults, smart_send: c } }))} />
                </ToggleRow>
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Label>Smart Send window</Label>
                    <Badge variant="secondary">{r.smart_send_window_hours} hours</Badge>
                  </div>
                  <Slider aria-label="Smart Send window in hours" value={[r.smart_send_window_hours]} min={1} max={72} onValueChange={(v) => set((d) => ({ ...d, smart_send_window_hours: Array.isArray(v) ? (v[0] ?? 1) : v }))} />
                  <p className="text-xs text-muted-foreground">Customers who received any marketing message in the last {r.smart_send_window_hours} hours are skipped.</p>
                </div>
              </SettingCard>

              <SettingCard title="Throttling and approval" description="Protect the website and support team from large bursts.">
                <div className="grid gap-4 md:grid-cols-2">
                  <FieldRow label="Messages per hour" htmlFor="batch" hint="Large sends go out in batches of this size per hour."><Input id="batch" type="number" min={1} value={r.throttle_per_hour} onChange={(e) => set((d) => ({ ...d, throttle_per_hour: num(e.target.value) }))} /></FieldRow>
                  <FieldRow label="Approval needed above (audience size)" htmlFor="approval" hint="A manager must approve campaigns larger than this.">
                    <Input id="approval" type="number" min={1} value={r.approval_audience_threshold} onChange={(e) => set((d) => ({ ...d, approval_audience_threshold: num(e.target.value) }))} />
                  </FieldRow>
                </div>
              </SettingCard>
              <SaveBar form={form} />
            </>
          )
        }}
      </GroupGate>

      {!form.loading && !form.error && <WarmupCard warmup={warmup} />}
    </div>
  )
}

function WarmupCard({ warmup }: { warmup: RulesResponse['warmup'] }) {
  const stages = warmup?.stages ?? []
  const state = warmup?.state ?? null
  const sent = state?.total_sent ?? 0
  let current = stages[0]
  for (const s of stages) if (sent >= s.min_total_sent) current = s
  const next = current ? stages.find((s) => s.idx === current!.idx + 1) : undefined
  const slowed = state && state.slowdown_factor < 1

  return (
    <SettingCard
      title="Email IP warm-up"
      description="Sending speed rises step by step as volume builds. Campaigns above the limit are queued automatically. This runs by itself and is shown here for information."
      action={current ? <Badge variant="secondary">Stage {current.idx + 1} of {stages.length}</Badge> : undefined}
    >
      {stages.length === 0 ? (
        <EmptyState title="No warm-up stages configured" description="Warm-up stages are set up in the database. Once they exist they appear here." />
      ) : (
        <>
          <MetricGrid>
            <Metric label="Emails sent so far">{fmtNum(sent)}</Metric>
            <Metric label="Current limit">Up to {fmtNum(Math.round(current!.per_minute * (state?.slowdown_factor ?? 1)))} emails a minute</Metric>
            {next && <Metric label="Next stage">{fmtNum(Math.max(0, next.min_total_sent - sent))} more emails until {fmtNum(next.per_minute)} a minute</Metric>}
          </MetricGrid>
          {(state?.paused || slowed) && (
            <p role="status" className="text-sm text-warning">{state?.paused ? 'Email sending is paused' : 'Sending is slowed'}{state?.slowdown_reason ? `: ${state.slowdown_reason}` : '.'}</p>
          )}
          <Table>
            <TableHeader><TableRow><TableHead>Stage</TableHead><TableHead>Speed</TableHead><TableHead>From total sent</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
            <TableBody>
              {stages.map((s) => (
                <TableRow key={s.idx}>
                  <TableCell className="tabular-nums">{s.idx + 1}. {s.label}</TableCell>
                  <TableCell>{fmtNum(s.per_minute)} / min</TableCell>
                  <TableCell className="tabular-nums">{fmtNum(s.min_total_sent)}</TableCell>
                  <TableCell>{s.idx === current!.idx ? <Badge variant="info">Current</Badge> : s.idx < current!.idx ? <Badge variant="success">Done</Badge> : <Badge variant="outline">Upcoming</Badge>}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </>
      )}
      <p className="text-xs text-muted-foreground">If bounce or spam complaint rates rise, sending slows down automatically and an alert is sent.</p>
    </SettingCard>
  )
}

interface Tracking { source: string; medium: string; campaign: string; shortener_domain: string }

export function TrackingLinksSection() {
  const form = useSettingsGroup<Tracking>('tracking-links', {
    label: 'Tracking settings',
    validate: (t) => (!t.source.trim() || !t.medium.trim() || !t.campaign.trim() ? 'Source, medium and campaign naming are required' : null),
  })
  const fill = (v: string) => v.replace('{{channel}}', 'whatsapp').replace('{{campaign_slug}}', 'winter-kurta-launch')

  return (
    <div className="space-y-6">
      <GroupGate form={form}>
        {(t) => (
          <>
            <SettingCard title="UTM settings" description="Added automatically to every tracked link and button, unless the link already has its own. Use {{channel}} and {{campaign_slug}} as placeholders.">
              <div className="grid gap-4 md:grid-cols-2">
                <FieldRow label="utm_source" htmlFor="utm-source" error={!t.source.trim() ? 'Source should not be empty' : undefined}><Input id="utm-source" value={t.source} onChange={(e) => form.set((d) => ({ ...d, source: e.target.value }))} /></FieldRow>
                <FieldRow label="utm_medium" htmlFor="utm-medium" error={!t.medium.trim() ? 'Medium should not be empty' : undefined}><Input id="utm-medium" value={t.medium} onChange={(e) => form.set((d) => ({ ...d, medium: e.target.value }))} /></FieldRow>
                <FieldRow label="utm_campaign" htmlFor="utm-campaign" error={!t.campaign.trim() ? 'Campaign naming should not be empty' : undefined}><Input id="utm-campaign" value={t.campaign} onChange={(e) => form.set((d) => ({ ...d, campaign: e.target.value }))} /></FieldRow>
              </div>
              <FieldRow label="Example link">
                <CodeBlock>{`https://mendeez.com/products/winter-embroidered-kurta?utm_source=${encodeURIComponent(fill(t.source))}&utm_medium=${encodeURIComponent(fill(t.medium))}&utm_campaign=${encodeURIComponent(fill(t.campaign))}`}</CodeBlock>
              </FieldRow>
            </SettingCard>

            <SettingCard
              title="Link shortener"
              description="Links in SMS and WhatsApp are shortened and tracked for clicks."
              action={<ConnectionBadge state={t.shortener_domain ? 'connected' : 'off'}>{t.shortener_domain ? 'Custom domain set' : 'Using the app domain'}</ConnectionBadge>}
            >
              <FieldRow label="Shortener domain" htmlFor="short-domain" hint="Optional. Add a CNAME for this domain pointing at this app, then enter it here. Leave empty to use the app's own domain.">
                <Input id="short-domain" placeholder="go.yourbrand.com" value={t.shortener_domain} onChange={(e) => form.set((d) => ({ ...d, shortener_domain: e.target.value.trim().toLowerCase() }))} />
              </FieldRow>
              <p className="text-xs text-muted-foreground">Example: https://{t.shortener_domain || 'your-short-domain'}/api/s/abc1234</p>
            </SettingCard>
            <SaveBar form={form} />
          </>
        )}
      </GroupGate>
    </div>
  )
}

interface VoucherRule { id: string; label: string; prefix: string; type: 'percent' | 'fixed'; amount: number; expiry_days: number }
interface Vouchers { prefix: string; max_percent: number; max_fixed: number; default_expiry_days: number; single_use: boolean; rules: VoucherRule[] }

const emptyDraft = { label: '', prefix: '', type: 'percent', amount: '10', expiryDays: '7' }

export function VouchersSection() {
  const form = useSettingsGroup<Vouchers>('vouchers', {
    label: 'Voucher settings',
    validate: (v) => {
      if (!/^[A-Za-z0-9]{2,8}$/.test(v.prefix)) return 'Code prefix must be 2 to 8 letters or digits'
      if (!(v.max_percent >= 1 && v.max_percent <= 100)) return 'Maximum percentage must be between 1 and 100'
      if (!(v.max_fixed >= 1)) return 'Maximum fixed discount must be at least 1'
      if (!(v.default_expiry_days >= 1)) return 'Default expiry must be at least 1 day'
      return v.rules.find((r) => r.amount > (r.type === 'percent' ? v.max_percent : v.max_fixed)) ? 'A code rule is above the discount limit' : null
    },
  })
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(emptyDraft)
  const [errors, setErrors] = useState<Record<string, string>>({})

  function add(v: Vouchers) {
    const limit = draft.type === 'percent' ? v.max_percent : v.max_fixed
    const e: Record<string, string> = {}
    if (!draft.label.trim()) e.label = 'Name should not be empty'
    if (!/^[A-Za-z0-9]{2,8}$/.test(draft.prefix)) e.prefix = 'Prefix must be 2 to 8 letters or digits'
    const amount = Number(draft.amount)
    if (!amount || amount <= 0) e.amount = 'Enter an amount above 0'
    else if (amount > limit) e.amount = `Above the limit of ${limit}${draft.type === 'percent' ? '%' : ''}`
    if (!Number.isInteger(Number(draft.expiryDays)) || Number(draft.expiryDays) < 1) e.expiryDays = 'Enter expiry in whole days'
    setErrors(e)
    if (Object.keys(e).length) return
    form.set((d) => ({ ...d, rules: [...d.rules, { id: crypto.randomUUID(), label: draft.label.trim(), prefix: draft.prefix.toUpperCase(), type: draft.type as 'percent' | 'fixed', amount, expiry_days: Number(draft.expiryDays) }] }))
    setDraft(emptyDraft); setOpen(false)
  }

  return (
    <div className="space-y-6">
      <GroupGate form={form}>
        {(v) => {
          const limit = (r: VoucherRule) => (r.type === 'percent' ? v.max_percent : v.max_fixed)
          return (
            <>
              <SettingCard title="Discount limits" description="The AI assistant and designers can never exceed these limits.">
                <div className="grid gap-4 md:grid-cols-2">
                  <FieldRow label="Maximum percentage discount (%)" htmlFor="max-pct"><Input id="max-pct" type="number" value={v.max_percent} onChange={(e) => form.set((d) => ({ ...d, max_percent: num(e.target.value) }))} /></FieldRow>
                  <FieldRow label="Maximum fixed discount (Rs)" htmlFor="max-fixed"><Input id="max-fixed" type="number" value={v.max_fixed} onChange={(e) => form.set((d) => ({ ...d, max_fixed: num(e.target.value) }))} /></FieldRow>
                  <FieldRow label="Code prefix" htmlFor="v-default-prefix" hint="Codes look like MDZ-7K2Q9X."><Input id="v-default-prefix" value={v.prefix} maxLength={8} onChange={(e) => form.set((d) => ({ ...d, prefix: e.target.value.toUpperCase() }))} /></FieldRow>
                  <FieldRow label="Default expiry (days)" htmlFor="v-default-exp"><Input id="v-default-exp" type="number" min={1} value={v.default_expiry_days} onChange={(e) => form.set((d) => ({ ...d, default_expiry_days: num(e.target.value) }))} /></FieldRow>
                </div>
                <ToggleRow title="Single use per customer" description="Each generated code can be redeemed once, by the customer it was issued to."><Switch checked={v.single_use} onCheckedChange={(c) => form.set((d) => ({ ...d, single_use: c }))} /></ToggleRow>
                <p className="text-xs text-muted-foreground">A unique Shopify discount code is created per customer at send time.</p>
              </SettingCard>

              <SettingCard
                title="Code rules"
                description="Reusable rules for generating unique codes, such as WB-AYESHA-7K2Q."
                action={<Button size="sm" onClick={() => setOpen(true)}><Plus /> Add rule</Button>}
              >
                {open && (
                  <div className="space-y-4 border-y py-4">
                    <div className="grid gap-4 md:grid-cols-3">
                      <FieldRow label="Name" htmlFor="v-label" error={errors.label}><Input id="v-label" value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} aria-invalid={!!errors.label} /></FieldRow>
                      <FieldRow label="Prefix" htmlFor="v-prefix" error={errors.prefix}><Input id="v-prefix" value={draft.prefix} onChange={(e) => setDraft({ ...draft, prefix: e.target.value })} aria-invalid={!!errors.prefix} /></FieldRow>
                      <FieldRow label="Type"><SimpleSelect value={draft.type} onChange={(t) => setDraft({ ...draft, type: t })} options={[{ value: 'percent', label: 'Percentage' }, { value: 'fixed', label: 'Fixed amount (Rs)' }]} /></FieldRow>
                      <FieldRow label="Amount" htmlFor="v-amount" error={errors.amount}><Input id="v-amount" type="number" value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value })} aria-invalid={!!errors.amount} /></FieldRow>
                      <FieldRow label="Expires after (days)" htmlFor="v-exp" error={errors.expiryDays}><Input id="v-exp" type="number" value={draft.expiryDays} onChange={(e) => setDraft({ ...draft, expiryDays: e.target.value })} aria-invalid={!!errors.expiryDays} /></FieldRow>
                    </div>
                    <div className="flex justify-end gap-2">
                      <Button variant="ghost" onClick={() => { setOpen(false); setErrors({}) }}>Cancel</Button>
                      <Button onClick={() => add(v)}>Add rule</Button>
                    </div>
                  </div>
                )}
                <Table>
                  <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Prefix</TableHead><TableHead>Discount</TableHead><TableHead>Expiry</TableHead><TableHead>Limit check</TableHead><TableHead className="w-10"><span className="sr-only">Actions</span></TableHead></TableRow></TableHeader>
                  <TableBody>
                    {v.rules.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell className="font-medium">{r.label}</TableCell>
                        <TableCell className="font-mono text-xs">{r.prefix}-XXXX</TableCell>
                        <TableCell>{r.type === 'percent' ? `${r.amount}%` : `Rs ${fmtNum(r.amount)}`}</TableCell>
                        <TableCell>{r.expiry_days} days</TableCell>
                        <TableCell>{r.amount <= limit(r) ? <Badge variant="success">Within limit</Badge> : <Badge variant="destructive">Over limit</Badge>}</TableCell>
                        <TableCell><Button variant="ghost" size="icon-sm" aria-label={`Delete rule ${r.label}`} onClick={() => form.set((d) => ({ ...d, rules: d.rules.filter((x) => x.id !== r.id) }))}><Trash2 /></Button></TableCell>
                      </TableRow>
                    ))}
                    {v.rules.length === 0 && <TableRow className="hover:bg-transparent"><TableCell colSpan={6}><EmptyState title="No code rules yet" description="Add a rule for win-back, birthday or welcome codes. Rules are saved with the Save button below." action={<Button onClick={() => setOpen(true)}><Plus /> Add rule</Button>} /></TableCell></TableRow>}
                  </TableBody>
                </Table>
              </SettingCard>
              <SaveBar form={form} />
            </>
          )
        }}
      </GroupGate>
    </div>
  )
}
