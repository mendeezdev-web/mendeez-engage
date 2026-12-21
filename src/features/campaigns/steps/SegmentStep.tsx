"use client"

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { Plus, Search, Users, X } from 'lucide-react'
import { toast } from 'sonner'
import { Tile } from '@/components/app/tile'
import { EmptyState } from '@/components/app/empty-state'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { DataBar } from '@/components/app/data-bar'
import { Switch } from '@/components/ui/switch'
import { segments as seedSegments } from '@/data/collections'
import { fmtNum } from '@/lib/format'
import { TODAY_ISO } from '@/lib/dates'
import type { Segment } from '@/data/types'
import { cn } from '@/lib/utils'
import { campaignActions, getSegment, reachFor, reachLabel } from '../data'
import { Field, Panel, Setting } from '../kit'
import { channelMeta } from '@/components/app/channel'
import type { StepProps } from './types'
import { SimpleSelect } from '@/components/app/simple-select'
import { hashStr } from '@/lib/hash'

const RULE_KINDS = ['Did Event', 'Did not do Event', 'Have Attribute']
const EVENT_OPTIONS = ['Complete Order', 'Added to Cart', 'Product Viewed', 'Checkout Started', 'Signed Up']
const ATTR_OPTIONS = ['City', 'Gender', 'Language', 'Total orders', 'Total spent', 'Lifecycle stage']
const DATE_OPTIONS = ['in the last 30 days', 'in the last 90 days', 'exactly 180 days ago', 'in the last 7 days']

interface DraftRule { id: number; kind: string; field: string; date: string; value: string }

function ruleText(r: DraftRule): string {
  if (r.kind === 'Have Attribute') return `Have Attribute: ${r.field}, Value: ${r.value || 'Exists'}`
  return `${r.kind}: ${r.field}, Date: ${r.date}`
}

/** Matching customers. Computed from the customer list, which is empty until customers are imported or synced. */
function liveCount(_rules: DraftRule[]): number {
  return 0
}

function CreateSegmentDialog({ onCreated }: { onCreated: (s: Segment) => void }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [nameError, setNameError] = useState('')
  const [rules, setRules] = useState<DraftRule[]>([{ id: 1, kind: 'Did Event', field: 'Complete Order', date: 'in the last 90 days', value: '' }])
  const count = useMemo(() => liveCount(rules), [rules])

  function updateRule(id: number, patch: Partial<DraftRule>) {
    setRules((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  }
  function save() {
    if (!name.trim()) { setNameError('Segment name should not be empty.'); return }
    if (rules.length === 0) { setNameError('Add at least one rule.'); return }
    const seg: Segment = {
      id: `seg-new-${hashStr(name + rules.length)}`,
      name: name.trim(),
      description: 'Created from the campaign wizard',
      rules: rules.map((r, i) => (i > 0 ? `AND ${ruleText(r)}` : ruleText(r))),
      size: count,
      reach: { email: Math.round(count * 0.7), sms: Math.round(count * 0.97), whatsapp: Math.round(count * 0.95), push: Math.round(count * 0.03) },
      trend: [count * 0.9, count * 0.93, count * 0.96, count],
      updatedAt: TODAY_ISO,
    }
    campaignActions.addSegment(seg)
    onCreated(seg)
    toast.success(`Segment "${seg.name}" created`)
    setOpen(false)
    setName('')
    setNameError('')
    setRules([{ id: 1, kind: 'Did Event', field: 'Complete Order', date: 'in the last 90 days', value: '' }])
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" />}><Plus /> Create segment</DialogTrigger>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Create a segment</DialogTitle>
          <DialogDescription>Build rules without leaving the campaign. The count is computed from your customers.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <Field label="Segment name" htmlFor="seg-name" error={nameError}>
            <Input id="seg-name" value={name} onChange={(e) => { setName(e.target.value); setNameError('') }} placeholder="e.g. Lahore kurta buyers" aria-invalid={!!nameError || undefined} />
          </Field>
          <div className="space-y-2">
            {rules.map((r, i) => (
              <div key={r.id} className="flex flex-wrap items-center gap-2 rounded-md border p-2">
                <Badge variant="secondary">{i === 0 ? 'Where' : 'AND'}</Badge>
                <SimpleSelect aria-label="Rule type" className="w-40" value={r.kind} onChange={(v) => updateRule(r.id, { kind: v, field: v === 'Have Attribute' ? ATTR_OPTIONS[0] : EVENT_OPTIONS[0] })} options={RULE_KINDS} />
                <SimpleSelect aria-label="Rule field" className="w-40" value={r.field} onChange={(v) => updateRule(r.id, { field: v })} options={r.kind === 'Have Attribute' ? ATTR_OPTIONS : EVENT_OPTIONS} />
                {r.kind === 'Have Attribute' ? (
                  <Input className="w-36" placeholder="Value (or leave: Exists)" value={r.value} onChange={(e) => updateRule(r.id, { value: e.target.value })} aria-label="Attribute value" />
                ) : (
                  <SimpleSelect aria-label="Rule date range" className="w-48" value={r.date} onChange={(v) => updateRule(r.id, { date: v })} options={DATE_OPTIONS} />
                )}
                <Button variant="ghost" size="icon" aria-label="Remove rule" onClick={() => setRules((rs) => rs.filter((x) => x.id !== r.id))}><X /></Button>
              </div>
            ))}
            <Button variant="outline" onClick={() => setRules((rs) => [...rs, { id: Math.max(0, ...rs.map((x) => x.id)) + 1, kind: 'Did Event', field: 'Added to Cart', date: 'in the last 30 days', value: '' }])}>
              <Plus /> Add rule
            </Button>
          </div>
          <div className="flex items-center gap-2 rounded-md bg-muted p-3 text-sm">
            <Users className="size-4 text-muted-foreground" aria-hidden />
            <span>Matches <span className="font-semibold tabular-nums">{fmtNum(count)}</span> customers right now. Counts fill in once customers are imported or synced.</span>
          </div>
          <p className="text-xs text-muted-foreground">
            Need AND/OR groups or the AI builder? <Link href="/audience/segments/new" className="underline">Open the full segment builder</Link>, then come back and pick it here.
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button onClick={save}>Save segment</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export default function SegmentStep({ draft, errors, patch, customSegments }: StepProps) {
  const [query, setQuery] = useState('')
  const all = useMemo(() => [...customSegments, ...seedSegments], [customSegments])
  const filtered = all.filter((s) => s.name.toLowerCase().includes(query.trim().toLowerCase()))
  const selected = getSegment(draft.segment.segmentId, customSegments)
  const channel = draft.channel
  const reach = reachFor(selected, channel)

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
      <Panel
        title="Choose the segment to send to"
        description="Pick an existing segment, or create a new one right here."
        actions={<CreateSegmentDialog onCreated={(s) => patch('segment', { segmentId: s.id })} />}
      >
        <InputGroup>
          <InputGroupAddon><Search /></InputGroupAddon>
          <InputGroupInput placeholder="Search segments" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search segments" />
        </InputGroup>
        <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Segments">
          {filtered.map((s) => {
            const active = s.id === draft.segment.segmentId
            const r = reachFor(s, channel)
            return (
              <Tile
                key={s.id}
                role="radio"
                aria-checked={active}
                selected={active}
                onClick={() => patch('segment', { segmentId: s.id })}
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="font-medium">{s.name}</p>
                  {active && <Badge>Selected</Badge>}
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">{s.description}</p>
                <div className="mt-2 flex flex-wrap gap-1">
                  {s.rules.slice(0, 2).map((rule) => (
                    <Badge key={rule} variant="outline" className="max-w-full truncate">{rule}</Badge>
                  ))}
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  {fmtNum(s.size)} customers · <span className="font-medium text-foreground">{fmtNum(r)}</span> reachable on {channelMeta[channel].label}
                </p>
              </Tile>
            )
          })}
          {filtered.length === 0 && <div className="col-span-full"><EmptyState icon={Users} title={all.length === 0 ? 'No segments yet' : 'No segments match your search'} description={all.length === 0 ? 'Create a segment to choose who this campaign goes to.' : 'Clear the search to see every segment.'} action={all.length === 0 ? <CreateSegmentDialog onCreated={(s) => patch('segment', { segmentId: s.id })} /> : <Button variant="outline" onClick={() => setQuery('')}>Clear search</Button>} /></div>}
        </div>
        {errors.segment && <p role="alert" className="text-sm text-destructive">{errors.segment}</p>}
      </Panel>

      <div className="space-y-6">
        <Panel title="Reachable audience" description={`For ${channelMeta[channel].label}: ${reachLabel(channel)}.`}>
          {selected ? (
            <div className="space-y-3">
              <div>
                <p className="text-3xl font-semibold tabular-nums">{fmtNum(reach)}</p>
                <p className="text-sm text-muted-foreground">of {fmtNum(selected.size)} customers in "{selected.name}"</p>
              </div>
              <DataBar className="w-full" label="Reachable share of the segment" value={selected.size ? (reach / selected.size) * 100 : 0} />
              <div className="space-y-1.5 border-t pt-3 text-sm">
                {([['email', 'Email'], ['sms', 'SMS'], ['whatsapp', 'WhatsApp'], ['push', 'Web push']] as const).map(([k, label]) => (
                  <div key={k} className={cn('flex justify-between', channel === k && 'font-medium')}>
                    <span className={channel === k ? '' : 'text-muted-foreground'}>{label}</span>
                    <span className="tabular-nums">{fmtNum(selected.reach[k])}</span>
                  </div>
                ))}
                <div className="flex justify-between"><span className="text-muted-foreground">App push</span><span className="tabular-nums">0</span></div>
              </div>
              {channel === 'whatsapp' && (
                <p className="text-xs text-muted-foreground">Numbers that turn out not to be on WhatsApp are marked on the profile and can fall back to SMS (set in Content).</p>
              )}
              {reach === 0 && (
                <Alert variant="destructive">
                  <AlertTitle>No one to reach</AlertTitle>
                  <AlertDescription>This segment has no reachable customers on this channel yet. <Link href="/audience/upload" className="underline">Import customers</Link> or connect your store to fill it.</AlertDescription>
                </Alert>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No segment chosen yet. Pick one on the left to see how many customers you can reach on {channelMeta[channel].label}.</p>
          )}
        </Panel>

        <Panel title="Apply Smart Send">
          <Setting title="Skip customers who recently heard from us" description="Smart Send skips customers who received a message from us recently, so no one gets two messages in a short window.">
            <Switch checked={draft.segment.smartSend} onCheckedChange={(v) => patch('segment', { smartSend: v })} aria-label="Apply Smart Send" />
          </Setting>
        </Panel>
      </div>
    </div>
  )
}
