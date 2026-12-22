"use client"

import Link from 'next/link'
import { Plus, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { fmtNum } from '@/lib/format'
import { hashStr } from '@/lib/hash'
import { useEventOptions, useJourneyOptions } from './store'
import { Field, FieldSelect } from './ui-bits'
import type { JourneyOptions, JourneySettings, RuleGroup, RuleRow } from './types'

const ATTRIBUTES = ['City', 'Total orders', 'Total spent', 'Days since last order', 'Lifecycle stage', 'Language', 'Gender', 'COD refused orders', 'Channel consent: WhatsApp']
const OPS = ['is', 'is not', 'at least', 'at most', 'contains']
const WINDOWS = [
  { value: 'ever', label: 'ever' }, { value: '7d', label: 'in the last 7 days' }, { value: '30d', label: 'in the last 30 days' },
  { value: '60d', label: 'in the last 60 days' }, { value: '90d', label: 'in the last 90 days' },
]

let uid = 0
const rid = () => `r${++uid}-${hashStr(String(uid)) % 1000}`
export const newRow = (): RuleRow => ({ id: rid(), kind: 'did', subject: 'Complete Order', op: 'is', value: '', window: '30d' })
export const newGroup = (): RuleGroup => ({ id: rid(), join: 'AND', rows: [newRow()] })

export function describeRow(r: RuleRow): string {
  const win = WINDOWS.find((w) => w.value === r.window)?.label ?? ''
  if (r.kind === 'did') return `Did Event: ${r.subject}, ${win}`
  if (r.kind === 'didnt') return `Did not do Event: ${r.subject}, ${win}`
  return `Have Attribute: ${r.subject} ${r.op} ${r.value || '…'}`
}

/** Audience size when it can be known exactly: everyone, or a saved segment. Custom rules have no size until the server evaluates them (null). */
export function estimateAudience(s: JourneySettings, opts: JourneyOptions | undefined): number | null {
  if (!opts) return null
  if (s.segmentMode === 'everyone') return opts.customers
  if (s.segmentMode === 'saved') return opts.segments.find((x) => x.id === s.segmentId)?.size ?? 0
  return null
}

export function SegmentRules({ settings, onChange, error }: { settings: JourneySettings; onChange: (p: Partial<JourneySettings>) => void; error?: string }) {
  const { data: opts, error: optsError, loading: optsLoading, reload } = useJourneyOptions()
  const events = useEventOptions()
  const segments = opts?.segments ?? []
  const groups = settings.ruleGroups
  const seg = segments.find((s) => s.id === settings.segmentId)
  const size = estimateAudience(settings, opts)
  const setGroups = (next: RuleGroup[]) => onChange({ ruleGroups: next })
  const updateRow = (gi: number, ri: number, patch: Partial<RuleRow>) =>
    setGroups(groups.map((g, i) => (i === gi ? { ...g, rows: g.rows.map((r, j) => (j === ri ? { ...r, ...patch } : r)) } : g)))

  return (
    <div className="space-y-5">
      <ToggleGroup
        value={[settings.segmentMode]}
        onValueChange={(v) => {
          const mode = v[0] as JourneySettings['segmentMode'] | undefined
          if (!mode) return
          onChange({ segmentMode: mode, ...(mode === 'rules' && groups.length === 0 ? { ruleGroups: [newGroup()] } : {}) })
        }}
        variant="outline"
        aria-label="Who can enter"
      >
        <ToggleGroupItem value="everyone">Everyone</ToggleGroupItem>
        <ToggleGroupItem value="saved">Saved segment</ToggleGroupItem>
        <ToggleGroupItem value="rules">Build with rules</ToggleGroupItem>
      </ToggleGroup>

      {settings.segmentMode === 'everyone' && (
        <p className="text-sm text-muted-foreground">Every customer with a valid contact and consent for the channels used can enter. Goals and exit criteria still apply.</p>
      )}

      {settings.segmentMode === 'saved' && (
        <div className="space-y-3">
          <Field label="Segment" error={error}>
            <FieldSelect value={settings.segmentId} onChange={(v) => onChange({ segmentId: v })} placeholder={optsLoading && !opts ? 'Loading segments…' : segments.length ? 'Pick a segment' : 'No segments yet'} options={segments.map((s) => ({ value: s.id, label: `${s.name} (${fmtNum(s.size)})` }))} />
          </Field>
          {optsError && <p role="alert" className="text-sm text-destructive">Could not load segments: {optsError} <Button variant="link" size="sm" className="h-auto p-0" onClick={reload}>Try again</Button></p>}
          {opts && segments.length === 0 && <p className="text-sm text-muted-foreground">There are no segments yet. <Link href="/audience/segments/new" className="text-primary underline-offset-4 hover:underline">Create a segment</Link>, or choose Everyone.</p>}
          {seg && (
            <div className="space-y-2 border-t pt-3">
              {seg.description && <p className="text-sm">{seg.description}</p>}
              <p className="text-xs text-muted-foreground tabular-nums">Reach: WhatsApp {fmtNum(seg.reach.whatsapp ?? 0)} · SMS {fmtNum(seg.reach.sms ?? 0)} · Email {fmtNum(seg.reach.email ?? 0)} · Push {fmtNum(seg.reach.push ?? 0)}</p>
            </div>
          )}
        </div>
      )}

      {settings.segmentMode === 'rules' && (
        <div className="space-y-4">
          {groups.map((g, gi) => (
            <div key={g.id}>
              {gi > 0 && <div className="mb-4 flex items-center gap-3 text-xs font-medium text-muted-foreground"><span className="h-px flex-1 bg-border" />or<span className="h-px flex-1 bg-border" /></div>}
              <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <ToggleGroup value={[g.join]} onValueChange={(v) => v[0] && setGroups(groups.map((x, i) => (i === gi ? { ...x, join: v[0] as 'AND' | 'OR' } : x)))} variant="outline" size="sm">
                      <ToggleGroupItem value="AND">Match all (AND)</ToggleGroupItem>
                      <ToggleGroupItem value="OR">Match any (OR)</ToggleGroupItem>
                    </ToggleGroup>
                    {groups.length > 1 && <Button variant="ghost" size="icon-sm" aria-label={`Remove group ${gi + 1}`} onClick={() => setGroups(groups.filter((_, i) => i !== gi))}><Trash2 className="size-4" /></Button>}
                  </div>
                  {g.rows.map((r, ri) => (
                    <div key={r.id} className="grid grid-cols-12 items-center gap-2">
                      <div className="col-span-3">
                        <FieldSelect aria-label="Condition type" value={r.kind} onChange={(v) => updateRow(gi, ri, { kind: v as RuleRow['kind'], subject: v === 'attr' ? ATTRIBUTES[0] : 'Complete Order' })}
                          options={[{ value: 'did', label: 'Did Event' }, { value: 'didnt', label: 'Did not do Event' }, { value: 'attr', label: 'Have Attribute' }]} />
                      </div>
                      <div className="col-span-3"><FieldSelect aria-label={r.kind === 'attr' ? 'Attribute' : 'Event'} value={r.subject} onChange={(v) => updateRow(gi, ri, { subject: v })} options={r.kind === 'attr' ? ATTRIBUTES : events} /></div>
                      {r.kind === 'attr' ? (
                        <>
                          <div className="col-span-2"><FieldSelect aria-label="Operator" value={r.op} onChange={(v) => updateRow(gi, ri, { op: v })} options={OPS} /></div>
                          <div className="col-span-3"><Input aria-label="Value" value={r.value} onChange={(e) => updateRow(gi, ri, { value: e.target.value })} placeholder="Value" /></div>
                        </>
                      ) : (
                        <div className="col-span-5"><FieldSelect aria-label="Time window" value={r.window} onChange={(v) => updateRow(gi, ri, { window: v })} options={WINDOWS} /></div>
                      )}
                      <div className="col-span-1 text-right">
                        {g.rows.length > 1 && <Button variant="ghost" size="icon-sm" aria-label={`Remove condition ${ri + 1}`} onClick={() => setGroups(groups.map((x, i) => (i === gi ? { ...x, rows: x.rows.filter((_, j) => j !== ri) } : x)))}><Trash2 className="size-4" /></Button>}
                      </div>
                    </div>
                  ))}
                  <Button variant="outline" onClick={() => setGroups(groups.map((x, i) => (i === gi ? { ...x, rows: [...x.rows, newRow()] } : x)))}><Plus className="size-4" /> Add condition</Button>
              </div>
            </div>
          ))}
          <Button variant="outline" onClick={() => setGroups([...groups, newGroup()])}><Plus className="size-4" /> Add OR group</Button>
          {error && <p className="text-xs text-destructive">{error}</p>}
          {groups.some((g) => g.rows.length) && (
            <div className="flex flex-wrap gap-1">
              {groups.map((g, gi) => g.rows.map((r) => <Badge key={r.id} variant="secondary" className="h-auto whitespace-normal py-0.5">{gi > 0 ? 'OR ' : ''}{describeRow(r)}</Badge>))}
            </div>
          )}
        </div>
      )}

      <div className="border-t pt-4" aria-live="polite">
        <p className="text-xs text-muted-foreground">Estimated audience</p>
        <p className="text-lg font-semibold tabular-nums">{size === null ? '–' : `${fmtNum(size)} customers`}</p>
        {size === null && <p className="text-xs text-muted-foreground">{opts ? 'The size of a custom rule set is worked out when the journey runs.' : 'Loading the audience size…'}</p>}
      </div>
    </div>
  )
}
