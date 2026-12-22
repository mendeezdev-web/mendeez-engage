"use client"

import Link from 'next/link'
import { Copy, GitFork, Plus, Trash2, X, AlertTriangle, ExternalLink } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { fmtNum } from '@/lib/format'
import { isBranching, outputsOf } from './graph'
import { useEventOptions, useJourneyOptions } from './store'
import { Field, FieldSelect } from './ui-bits'
import { blockMeta, CHANNELS, TIME_UNITS } from './types'
import type { Cfg, FlowNode, Issue } from './types'

const MERGE_TAGS = ['{{name}}', '{{order_no}}', '{{product}}', '{{discount_code}}', '{{cart_link}}']
const CONDITION_FIELDS = [
  'Payment method', 'City', 'Customer answer', 'Has ordered', 'In segment', 'Order total', 'Customer language', 'Total orders',
  'Days since last order', 'WhatsApp delivery status', 'Courier status', 'Channel consent: WhatsApp', 'Channel consent: Email',
]
const CONDITION_OPS = ['is', 'is not', 'greater than', 'less than', 'contains']
const DESIGNER: Record<string, { href: string; label: string } | undefined> = {
  email: { href: '/templates/email/new', label: 'Open email designer' },
  whatsapp: { href: '/templates/whatsapp/new', label: 'Open WhatsApp template builder' },
}

export interface BlockSettingsProps {
  node: FlowNode
  issues: Issue[]
  readOnly?: boolean
  onChange: (patch: Cfg) => void
  onClose: () => void
  onDelete: () => void
  onCopyBlock: () => void
  onCopyBranch: () => void
}

function NumberInput({ value, onChange, min = 0 }: { value: number | string; onChange: (v: number | string) => void; min?: number }) {
  return <Input type="number" min={min} value={value} onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))} />
}

function DurationFields({ amount, unit, onAmount, onUnit }: { amount: number | string; unit: string; onAmount: (v: number | string) => void; onUnit: (v: string) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <NumberInput value={amount} onChange={onAmount} />
      <FieldSelect value={unit} onChange={onUnit} options={TIME_UNITS} />
    </div>
  )
}

function SendFields({ c, set }: { c: Cfg; set: (p: Cfg) => void }) {
  const { data: opts, error: optsError, loading: optsLoading, reload } = useJourneyOptions()
  const templates = opts?.templates ?? []
  const mode: string = c.contentMode ?? (c.templateId || c.templateName ? 'template' : 'custom')
  const channelTemplates = templates.filter((t) => t.channel === c.channel)
  const tpl = templates.find((t) => t.id === c.templateId)
  const designer = DESIGNER[c.channel as string]
  const body = String(c.body ?? '')
  return (
    <div className="space-y-4">
      <Field label="Channel">
        <FieldSelect value={c.channel} onChange={(v) => set({ channel: v, templateId: '', templateName: '' })} options={CHANNELS.map((x) => ({ value: x.value, label: x.label }))} />
      </Field>
      <Field label="Content">
        <ToggleGroup value={[mode]} onValueChange={(v) => v[0] && set({ contentMode: v[0] })} variant="outline" className="w-full">
          <ToggleGroupItem value="template" className="flex-1">Use a template</ToggleGroupItem>
          <ToggleGroupItem value="custom" className="flex-1">Write message</ToggleGroupItem>
        </ToggleGroup>
      </Field>
      {mode === 'template' ? (
        <div className="space-y-3">
          <Field label="Template" hint={optsError ? undefined : c.templateName && !c.templateId ? `Placeholder template: ${c.templateName}. Pick a real one from the library.` : 'Same template library as campaigns.'}>
            <FieldSelect
              value={c.templateId} placeholder={optsLoading && !opts ? 'Loading templates…' : channelTemplates.length ? 'Pick a template' : 'No templates for this channel'}
              onChange={(v) => { const t = templates.find((x) => x.id === v); set({ templateId: v, templateName: t?.name ?? '', body: t?.preview ?? c.body, subject: t?.subject ?? c.subject }) }}
              options={channelTemplates.map((t) => ({ value: t.id, label: t.channel === 'whatsapp' && t.status !== 'approved' ? `${t.name} (${t.status ?? 'draft'})` : t.name }))}
            />
          </Field>
          {optsError && <p role="alert" className="text-xs text-destructive">Could not load templates: {optsError} <Button variant="link" size="sm" className="h-auto p-0" onClick={reload}>Try again</Button></p>}
          {tpl && (
            <div className="rounded-md bg-muted p-3 text-xs">
              <div className="mb-1 flex items-center gap-2">
                <span className="font-medium">{tpl.name}</span>
                {tpl.status && <Badge variant="outline" className="capitalize">{tpl.status}</Badge>}
              </div>
              {tpl.subject && <p className="text-muted-foreground">Subject: {tpl.subject}</p>}
              <p dir="auto" className="text-muted-foreground">{tpl.preview}</p>
            </div>
          )}
          {!tpl && c.templateName && <p dir="auto" className="rounded-md bg-muted p-3 text-xs text-muted-foreground">{body}</p>}
          {designer && (
            <Button variant="outline" size="sm" nativeButton={false} render={<Link href={designer.href} target="_blank" />}>
              <ExternalLink className="size-3.5" /> {designer.label}
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {c.channel === 'email' && (
            <Field label="Subject line"><Input dir="auto" value={c.subject ?? ''} onChange={(e) => set({ subject: e.target.value })} placeholder="Your cart is waiting" /></Field>
          )}
          <Field label="Message" hint={c.channel === 'sms' ? `${body.length}/160 characters` : c.channel === 'whatsapp' ? 'Outside the 24-hour window WhatsApp needs an approved template.' : undefined}>
            <Textarea rows={5} dir="auto" value={body} onChange={(e) => set({ body: e.target.value })} placeholder="Write your message…" />
          </Field>
          <div className="flex flex-wrap gap-1">
            {MERGE_TAGS.map((m) => (
              <Button key={m} variant="outline" size="sm" onClick={() => set({ body: `${body}${body && !body.endsWith(' ') ? ' ' : ''}${m}` })}>{m}</Button>
            ))}
          </div>
          {designer && (
            <Button variant="outline" size="sm" nativeButton={false} render={<Link href={designer.href} target="_blank" />}>
              <ExternalLink className="size-3.5" /> {designer.label}
            </Button>
          )}
        </div>
      )}
      {c.channel === 'whatsapp' && (
        <Field label="Quick-reply buttons" hint="Comma separated, up to 3. Replies are written back to the journey.">
          <Input value={((c.buttons as string[]) ?? []).join(', ')} onChange={(e) => set({ buttons: e.target.value.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 3) })} placeholder="Confirm, Cancel, Change address" />
        </Field>
      )}
      <Separator />
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium">Unique discount code</p>
          <p className="text-xs text-muted-foreground">Generated per customer at send time</p>
        </div>
        <Switch aria-label="Unique discount code" checked={!!c.coupon} onCheckedChange={(on) => set({ coupon: on ? { code: 'unique per customer', offer: '10% off', expiryHours: 48 } : undefined })} />
      </div>
      {c.coupon && (
        <div className="grid grid-cols-2 gap-2">
          <Field label="Offer"><Input value={c.coupon.offer} onChange={(e) => set({ coupon: { ...c.coupon, offer: e.target.value } })} /></Field>
          <Field label="Expires after (hours)"><NumberInput value={c.coupon.expiryHours ?? 48} onChange={(v) => set({ coupon: { ...c.coupon, expiryHours: v } })} min={1} /></Field>
        </div>
      )}
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium">Transactional message</p>
          <p className="text-xs text-muted-foreground">Order updates ignore quiet hours. Marketing waits until 9 am.</p>
        </div>
        <Switch aria-label="Transactional message" checked={!!c.transactional} onCheckedChange={(on) => set({ transactional: on })} />
      </div>
      {c.sendWithin && <p className="text-xs text-muted-foreground">Delivery target: within {c.sendWithin} of the event.</p>}
    </div>
  )
}

function Body({ node, c, set }: { node: FlowNode; c: Cfg; set: (p: Cfg) => void }) {
  const { data: opts } = useJourneyOptions()
  const segments = opts?.segments ?? []
  const EVENT_OPTIONS = useEventOptions()
  switch (node.type) {
    case 'trigger':
      return (
        <div className="space-y-4">
          <Field label="Starts when">
            <FieldSelect value={c.kind} onChange={(v) => set({ kind: v })} options={[{ value: 'event', label: 'Customer does an event' }, { value: 'segment', label: 'Customer joins a segment' }, { value: 'date', label: 'A date (e.g. birthday)' }, { value: 'api', label: 'An API call' }]} />
          </Field>
          {c.kind === 'event' && <Field label="Event"><FieldSelect value={c.event} onChange={(v) => set({ event: v })} options={EVENT_OPTIONS} placeholder="Choose an event" /></Field>}
          {c.kind === 'segment' && (
            <Field label="Segment" hint="Scheduled journeys take in whoever matches the journey segment.">
              <FieldSelect value={segments.find((s) => s.name === c.segmentName)?.id ?? ''} onChange={(v) => set({ segmentName: segments.find((s) => s.id === v)?.name ?? '' })} options={segments.map((s) => ({ value: s.id, label: `${s.name} (${fmtNum(s.size)})` }))} placeholder="Journey segment" />
            </Field>
          )}
          {c.kind === 'date' && (
            <div className="grid grid-cols-2 gap-2">
              <Field label="Date field"><FieldSelect value={c.dateField} onChange={(v) => set({ dateField: v })} options={['Birthday', 'Anniversary', 'Sign-up date']} /></Field>
              <Field label="Days before"><NumberInput value={c.offsetDays ?? 0} onChange={(v) => set({ offsetDays: v })} /></Field>
            </div>
          )}
          {c.kind === 'api' && (
            <Field label="Endpoint" hint="Call this from your own system to start the journey for a customer."><Input readOnly value="POST /api/journeys/trigger" /></Field>
          )}
        </div>
      )
    case 'send': return <SendFields c={c} set={set} />
    case 'wait':
      return (
        <div className="space-y-4">
          <ToggleGroup value={[c.mode]} onValueChange={(v) => v[0] && set({ mode: v[0] })} variant="outline" className="w-full">
            <ToggleGroupItem value="duration" className="flex-1">Fixed time</ToggleGroupItem>
            <ToggleGroupItem value="time-of-day" className="flex-1">Until time of day</ToggleGroupItem>
          </ToggleGroup>
          {c.mode === 'time-of-day'
            ? <Field label="Wait until" hint="If the time has passed, the customer waits until the next day."><Input type="time" value={c.time ?? ''} onChange={(e) => set({ time: e.target.value })} /></Field>
            : <Field label="Wait for"><DurationFields amount={c.amount} unit={c.unit} onAmount={(v) => set({ amount: v })} onUnit={(v) => set({ unit: v })} /></Field>}
        </div>
      )
    case 'wait-event':
      return (
        <div className="space-y-4">
          <Field label="Wait until the customer"><FieldSelect value={c.event} onChange={(v) => set({ event: v })} options={EVENT_OPTIONS} placeholder="Choose an event" /></Field>
          <Field label="Time limit" hint="Customers who do the event follow the Happened path. Everyone else follows Timed out."><DurationFields amount={c.amount} unit={c.unit} onAmount={(v) => set({ amount: v })} onUnit={(v) => set({ unit: v })} /></Field>
        </div>
      )
    case 'condition':
      return (
        <div className="space-y-4">
          <Field label="Field"><FieldSelect value={c.field} onChange={(v) => set({ field: v })} options={CONDITION_FIELDS} placeholder="Choose a field" /></Field>
          <Field label="Operator"><FieldSelect value={c.op} onChange={(v) => set({ op: v })} options={CONDITION_OPS} /></Field>
          <Field label="Value"><Input value={c.value ?? ''} onChange={(e) => set({ value: e.target.value })} placeholder="e.g. COD" /></Field>
          <p className="text-xs text-muted-foreground">Customers matching the rule follow Yes, everyone else follows No. Both paths can rejoin later.</p>
        </div>
      )
    case 'ab-split': {
      const variants = c.variants as { id: string; label: string; pct: number }[]
      const total = variants.reduce((a, v) => a + Number(v.pct || 0), 0)
      const update = (next: typeof variants) => set({ variants: next })
      return (
        <div className="space-y-3">
          {variants.map((v, i) => (
            <div key={v.id} className="flex items-center gap-2">
              <Badge variant="secondary" className="w-12 justify-center">Path {v.label}</Badge>
              <Input type="number" min={0} max={100} value={v.pct} onChange={(e) => update(variants.map((x, j) => (j === i ? { ...x, pct: Number(e.target.value) } : x)))} />
              <span className="text-sm text-muted-foreground">%</span>
              {variants.length > 2 && <Button variant="ghost" size="icon-sm" aria-label={`Remove path ${v.label}`} onClick={() => update(variants.filter((_, j) => j !== i))}><X className="size-4" /></Button>}
            </div>
          ))}
          <div className="flex gap-2">
            {variants.length < 3 && (
              <Button variant="outline" size="sm" onClick={() => { const id = ['a', 'b', 'c'].find((x) => !variants.some((v) => v.id === x))!; update([...variants, { id, label: id.toUpperCase(), pct: 0 }]) }}><Plus className="size-3.5" /> Add path</Button>
            )}
            <Button variant="outline" size="sm" onClick={() => { const n = variants.length; update(variants.map((v, i) => ({ ...v, pct: i === n - 1 ? 100 - Math.floor(100 / n) * (n - 1) : Math.floor(100 / n) }))) }}>Split evenly</Button>
          </div>
          <p className={total === 100 ? 'text-xs text-muted-foreground' : 'text-xs text-destructive'}>Total {total}%{total === 100 ? '' : ', must be 100%'}</p>
        </div>
      )
    }
    case 'update-profile':
      return (
        <div className="space-y-4">
          <ToggleGroup value={[c.action]} onValueChange={(v) => v[0] && set({ action: v[0] })} variant="outline" className="w-full">
            <ToggleGroupItem value="tag" className="flex-1">Add a tag</ToggleGroupItem>
            <ToggleGroupItem value="field" className="flex-1">Set a field</ToggleGroupItem>
          </ToggleGroup>
          <Field label={c.action === 'tag' ? 'Tag' : 'Field'}><Input value={c.field ?? ''} onChange={(e) => set({ field: e.target.value })} placeholder={c.action === 'tag' ? 'e.g. cart-recovered' : 'e.g. preferred_channel'} /></Field>
          {c.action !== 'tag' && <Field label="Value"><Input value={c.value ?? ''} onChange={(e) => set({ value: e.target.value })} /></Field>}
        </div>
      )
    case 'webhook':
      return (
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-2">
            <Field label="Method"><FieldSelect value={c.method} onChange={(v) => set({ method: v })} options={['POST', 'PUT', 'PATCH', 'GET']} /></Field>
            <Field label="URL" className="col-span-2"><Input value={c.url ?? ''} onChange={(e) => set({ url: e.target.value })} placeholder="https://oms.example.com/api/…" /></Field>
          </div>
          <Field label="Payload (JSON)"><Textarea rows={5} className="font-mono text-xs" value={c.payload ?? ''} onChange={(e) => set({ payload: e.target.value })} /></Field>
          <Button variant="outline" size="sm" onClick={() => set({ method: 'POST', url: 'https://oms.mendeez.example/api/orders/{{order_no}}/tags', payload: '{"tag":"Customer confirmed","note":"Updated by Mendeez Engage at {{timestamp}}"}' })}>Use OMS tag preset</Button>
        </div>
      )
    case 'exit':
      return <Field label="Reason (optional)" hint="Shown in reports for customers who leave here."><Input value={c.reason ?? ''} onChange={(e) => set({ reason: e.target.value })} placeholder="e.g. Ordered" /></Field>
  }
}

export function BlockSettings({ node, issues, readOnly, onChange, onClose, onDelete, onCopyBlock, onCopyBranch }: BlockSettingsProps) {
  const meta = blockMeta(node.type)
  const errors = issues.filter((i) => i.severity === 'error')
  const outs = outputsOf(node)
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start gap-2 border-b p-3">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><meta.icon className="size-3.5" aria-hidden /> {meta.label} block</p>
          <p className="truncate text-sm font-medium">{(node.config.label as string) || meta.label}</p>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Close block settings" onClick={onClose}><X className="size-4" /></Button>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <fieldset disabled={readOnly} className="space-y-4 p-3">
          {errors.length > 0 && (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" />
              <AlertDescription>
                <ul className="list-disc pl-4">{errors.map((e, i) => <li key={i}>{e.message.replace(/^[^:]+: /, '')}</li>)}</ul>
              </AlertDescription>
            </Alert>
          )}
          <Field label="Block name"><Input value={node.config.label ?? ''} onChange={(e) => onChange({ label: e.target.value })} /></Field>
          <Body node={node} c={node.config} set={onChange} />
          {outs.length > 1 && <p className="text-xs text-muted-foreground">Paths: {outs.map((o) => o.label).join(', ')}. Each path can continue with its own blocks and rejoin later.</p>}
        </fieldset>
      </ScrollArea>
      {!readOnly && node.type !== 'trigger' && (
        <div className="flex flex-wrap gap-2 border-t p-3">
          <Button variant="outline" size="sm" onClick={onCopyBlock}><Copy className="size-3.5" /> Copy block</Button>
          {isBranching(node) && <Button variant="outline" size="sm" onClick={onCopyBranch}><GitFork className="size-3.5" /> Copy branch</Button>}
          <Button variant="destructive" size="sm" className="ml-auto" onClick={onDelete}><Trash2 className="size-3.5" /> Delete</Button>
        </div>
      )}
    </div>
  )
}
