"use client"

import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Field } from '@/components/app/field'
import { ATTRS, ATTR_OPS, DATE_KINDS, EVENT_DEFS, PROP_OPS, attrDef, eventDef, newAttrRule, ruleText } from './rules'
import type { AttrRule, DateCond, EventRule, PropFilter, Rule } from './rules'
import { opts } from './parts'
import { SimpleSelect } from '@/components/app/simple-select'

export type EditorSection = 'all' | 'date' | 'property' | 'occurred' | 'time'

const hours = Array.from({ length: 25 }, (_, i) => ({ value: String(i), label: `${String(i).padStart(2, '0')}:00` }))

function validate(r: Rule): string | null {
  if (r.type === 'segment') return null
  if (r.type === 'attr') {
    const def = attrDef(r.attr)
    if (def.type === 'number') {
      if (r.value === '' || Number.isNaN(Number(r.value))) return 'Enter a number for the value.'
      if (r.op === 'between' && (r.value2 === '' || Number.isNaN(Number(r.value2)))) return 'Enter both numbers for the range.'
    }
    if (def.type === 'days') {
      if (['within', 'older', 'exactly'].includes(r.op) && !(Number(r.value) >= 0 && r.value !== '')) return 'Enter the number of days.'
      if (['before', 'after'].includes(r.op) && !r.value) return 'Pick a date.'
      if (r.op === 'between') { if (!r.value || !r.value2) return 'Pick both dates.'; if (r.value > r.value2) return 'The first date must be earlier than the second.' }
    }
    return null
  }
  const d = r.date
  if ((d.kind === 'exactly' || d.kind === 'within') && !(Number.isFinite(d.n) && d.n >= 0)) return 'Enter the number of days.'
  if (d.kind === 'range' && !(d.from >= 0 && d.to >= 0)) return 'Enter both day counts.'
  if ((d.kind === 'before' || d.kind === 'after') && !d.date) return 'Pick a date.'
  if (d.kind === 'between') { if (!d.from || !d.to) return 'Pick both dates.'; if (d.from > d.to) return 'The start date must be before the end date.' }
  for (const p of r.props) if (p.value === '') return `Give property “${p.prop}” a value.`
  if (r.occurred && !(Number.isFinite(r.occurred.n) && r.occurred.n >= (r.occurred.op === '>=' ? 1 : 0))) return 'Enter how many times it occurred.'
  return null
}

export function RuleEditor({ open, rule, section, isNew, onSave, onClose }: {
  open: boolean
  rule: Rule | null
  section: EditorSection
  isNew: boolean
  onSave: (r: Rule) => void
  onClose: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="sm:max-w-lg">
        {rule && <EditorBody key={rule.id + section} rule={rule} section={section} isNew={isNew} onSave={onSave} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  )
}

function EditorBody({ rule, section, isNew, onSave, onClose }: { rule: Rule; section: EditorSection; isNew: boolean; onSave: (r: Rule) => void; onClose: () => void }) {
  const [draft, setDraft] = useState<Rule>(rule)
  const [touched, setTouched] = useState(false)
  const err = validate(draft)
  const show = (s: EditorSection) => section === 'all' || section === s

  const title = draft.type === 'attr' ? 'Has attribute' : draft.type === 'did' ? 'Did event' : draft.type === 'didnt' ? 'Did not do event' : 'Segment'
  const sectionTitle = section === 'all' ? '' : ` · ${section[0].toUpperCase()}${section.slice(1)}`

  return (
    <>
      <DialogHeader>
        <DialogTitle>{isNew ? 'Add rule' : 'Edit rule'}: {title}{sectionTitle}</DialogTitle>
        <DialogDescription>{ruleText(draft)}</DialogDescription>
      </DialogHeader>
      <div className="max-h-[50vh] space-y-4 overflow-y-auto pr-1">
        {draft.type === 'attr' ? <AttrEditor r={draft} set={setDraft} /> : draft.type === 'segment' ? null : (
          <EventEditor r={draft} set={setDraft} show={show} />
        )}
      </div>
      {touched && err && <p role="alert" className="text-sm text-destructive">{err}</p>}
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={() => { setTouched(true); if (!err) onSave(draft) }}>{isNew ? 'Add rule' : 'Apply'}</Button>
      </DialogFooter>
    </>
  )
}

function AttrEditor({ r, set }: { r: AttrRule; set: (r: AttrRule) => void }) {
  const def = attrDef(r.attr)
  const groups = [...new Set(ATTRS.map((a) => a.group))]
  return (
    <>
      <Field label="Attribute">
        <SimpleSelect value={r.attr} onChange={(v) => { const n = newAttrRule(v, r.join); set({ ...n, id: r.id }) }}
          options={groups.flatMap((g) => ATTRS.filter((a) => a.group === g).map((a) => ({ value: a.key, label: `${g} · ${a.label}` })))} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        {def.type !== 'bool' && (
          <Field label="Condition">
            <SimpleSelect value={r.op} onChange={(v) => set(def.type === 'days' && ['within', 'older', 'exactly'].includes(v) !== ['within', 'older', 'exactly'].includes(r.op) ? { ...r, op: v, value: ['within', 'older', 'exactly'].includes(v) ? '30' : '', value2: '' } : { ...r, op: v })} options={ATTR_OPS[def.type].map((o) => ({ value: o.op, label: o.label }))} />
          </Field>
        )}
        {def.type === 'enum' && (
          <Field label="Value"><SimpleSelect value={r.value} onChange={(v) => set({ ...r, value: v })} options={opts(def.options!)} /></Field>
        )}
        {def.type === 'bool' && (
          <Field label="Value"><SimpleSelect value={r.value} onChange={(v) => set({ ...r, value: v })} options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} /></Field>
        )}
        {def.type === 'number' && (
          <>
            <Field label={r.op === 'between' ? 'From' : 'Value'}><Input type="number" value={r.value} onChange={(e) => set({ ...r, value: e.target.value })} /></Field>
            {r.op === 'between' && <Field label="To"><Input type="number" value={r.value2 ?? ''} onChange={(e) => set({ ...r, value2: e.target.value })} /></Field>}
          </>
        )}
        {def.type === 'days' && ['within', 'older', 'exactly'].includes(r.op) && (
          <Field label="Days"><Input type="number" min={0} value={r.value} onChange={(e) => set({ ...r, value: e.target.value })} /></Field>
        )}
        {def.type === 'days' && ['before', 'after'].includes(r.op) && (
          <Field label="Date"><Input type="date" value={r.value} onChange={(e) => set({ ...r, value: e.target.value })} /></Field>
        )}
        {def.type === 'days' && r.op === 'between' && (
          <>
            <Field label="From date"><Input type="date" value={r.value} onChange={(e) => set({ ...r, value: e.target.value })} /></Field>
            <Field label="To date"><Input type="date" value={r.value2 ?? ''} onChange={(e) => set({ ...r, value2: e.target.value })} /></Field>
          </>
        )}
      </div>
    </>
  )
}

function EventEditor({ r, set, show }: { r: EventRule; set: (r: EventRule) => void; show: (s: EditorSection) => boolean }) {
  const def = eventDef(r.event)
  const setDate = (d: DateCond) => set({ ...r, date: d })
  const dk = r.date.kind
  const setProp = (i: number, p: Partial<PropFilter>) => set({ ...r, props: r.props.map((x, k) => (k === i ? { ...x, ...p } : x)) })
  return (
    <>
      {show('all') && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Rule type">
            <SimpleSelect value={r.type} onChange={(v) => set({ ...r, type: v as 'did' | 'didnt', occurred: v === 'did' ? r.occurred ?? { op: '>=', n: 1 } : undefined })} options={[{ value: 'did', label: 'Did event' }, { value: 'didnt', label: 'Did not do event' }]} />
          </Field>
          <Field label="Event">
            <SimpleSelect value={r.event} onChange={(v) => set({ ...r, event: v, props: [] })} options={EVENT_DEFS.map((e) => ({ value: e.name, label: e.name }))} />
          </Field>
        </div>
      )}

      {show('date') && (
        <div className="space-y-3 border-t pt-4 first:border-t-0 first:pt-0">
          <h3>Date</h3>
          <SimpleSelect aria-label="Date condition" value={dk} onChange={(v) => {
            const k = v as DateCond['kind']
            setDate(k === 'any' ? { kind: 'any' } : k === 'exactly' ? { kind: 'exactly', n: 180 } : k === 'within' ? { kind: 'within', n: 30 } : k === 'range' ? { kind: 'range', from: 60, to: 120 } : k === 'before' ? { kind: 'before', date: '2026-11-01' } : k === 'after' ? { kind: 'after', date: '2026-11-01' } : { kind: 'between', from: '2026-11-01', to: '2026-11-30' })
          }} options={DATE_KINDS.map((d) => ({ value: d.kind, label: d.label }))} />
          <div className="grid gap-3 sm:grid-cols-2">
            {(r.date.kind === 'exactly' || r.date.kind === 'within') && (
              <Field label="Days"><Input type="number" min={0} value={Number.isFinite(r.date.n) ? r.date.n : ''} onChange={(e) => setDate({ kind: dk as 'exactly' | 'within', n: e.target.value === '' ? NaN : Number(e.target.value) })} /></Field>
            )}
            {r.date.kind === 'range' && (
              <>
                <Field label="From (days ago)"><Input type="number" min={0} value={r.date.from} onChange={(e) => setDate({ kind: 'range', from: Number(e.target.value), to: (r.date as { to: number }).to })} /></Field>
                <Field label="To (days ago)"><Input type="number" min={0} value={r.date.to} onChange={(e) => setDate({ kind: 'range', from: (r.date as { from: number }).from, to: Number(e.target.value) })} /></Field>
              </>
            )}
            {(r.date.kind === 'before' || r.date.kind === 'after') && (
              <Field label="Date"><Input type="date" value={r.date.date} onChange={(e) => setDate({ kind: dk as 'before' | 'after', date: e.target.value })} /></Field>
            )}
            {r.date.kind === 'between' && (
              <>
                <Field label="From"><Input type="date" value={r.date.from} onChange={(e) => setDate({ kind: 'between', from: e.target.value, to: (r.date as { to: string }).to })} /></Field>
                <Field label="To"><Input type="date" value={r.date.to} onChange={(e) => setDate({ kind: 'between', from: (r.date as { from: string }).from, to: e.target.value })} /></Field>
              </>
            )}
          </div>
        </div>
      )}

      {show('property') && (
        <div className="space-y-3 border-t pt-4 first:border-t-0 first:pt-0">
          <div className="flex items-center justify-between">
            <h3>Property</h3>
            <Button variant="outline" size="sm" onClick={() => set({ ...r, props: [...r.props, { prop: def.props[0].key, op: 'is', value: '' }] })}><Plus />Add property</Button>
          </div>
          {r.props.length === 0 && <p className="text-xs text-muted-foreground">No property filters. Add one to narrow the event, for example payment method is COD.</p>}
          {r.props.map((p, i) => {
            const pd = def.props.find((x) => x.key === p.prop) ?? def.props[0]
            const ops = PROP_OPS[pd.type]
            return (
              <div key={i} className="grid grid-cols-[1fr_7rem_1fr_auto] items-center gap-2">
                <SimpleSelect aria-label="Property" value={p.prop} onChange={(v) => { const nd = def.props.find((x) => x.key === v)!; setProp(i, { prop: v, op: PROP_OPS[nd.type][0], value: '' }) }} options={def.props.map((x) => ({ value: x.key, label: x.label }))} />
                <SimpleSelect aria-label="Condition" value={p.op} onChange={(v) => setProp(i, { op: v })} options={opts(ops)} />
                {pd.type === 'enum' ? (
                  <SimpleSelect aria-label="Value" value={p.value} placeholder="Choose" onChange={(v) => setProp(i, { value: v })} options={opts(pd.options!)} />
                ) : (
                  <Input aria-label="Value" type={pd.type === 'number' ? 'number' : 'text'} value={p.value} placeholder="Value" onChange={(e) => setProp(i, { value: e.target.value })} />
                )}
                <Button variant="ghost" size="icon" aria-label={`Remove property filter ${i + 1}`} onClick={() => set({ ...r, props: r.props.filter((_, k) => k !== i) })}><X /></Button>
              </div>
            )
          })}
        </div>
      )}

      {show('occurred') && (
        <div className="space-y-3 border-t pt-4 first:border-t-0 first:pt-0">
          <h3>Occurred</h3>
          {r.type === 'didnt' ? (
            <p className="text-xs text-muted-foreground">“Did not do” rules match customers who never did the event in the date window, so a count does not apply.</p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="How often">
                <SimpleSelect value={r.occurred?.op ?? '>='} onChange={(v) => set({ ...r, occurred: { op: v as '>=' | '=' | '<=', n: r.occurred?.n ?? 1 } })} options={[{ value: '>=', label: 'At least' }, { value: '=', label: 'Exactly' }, { value: '<=', label: 'At most' }]} />
              </Field>
              <Field label="Times"><Input type="number" min={0} value={r.occurred?.n ?? 1} onChange={(e) => set({ ...r, occurred: { op: r.occurred?.op ?? '>=', n: Number(e.target.value) } })} /></Field>
            </div>
          )}
        </div>
      )}

      {show('time') && (
        <div className="space-y-3 border-t pt-4 first:border-t-0 first:pt-0">
          <div className="flex items-center gap-2">
            <Checkbox checked={!!r.time} onCheckedChange={(c) => set({ ...r, time: c ? { from: 18, to: 23 } : undefined })} id="time-on" />
            <Label htmlFor="time-on">Only count events at a time of day</Label>
          </div>
          {r.time && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="From"><SimpleSelect value={String(r.time.from)} onChange={(v) => set({ ...r, time: { from: Number(v), to: r.time!.to } })} options={hours.slice(0, 24)} /></Field>
              <Field label="To"><SimpleSelect value={String(r.time.to)} onChange={(v) => set({ ...r, time: { from: r.time!.from, to: Number(v) } })} options={hours} /></Field>
            </div>
          )}
        </div>
      )}
    </>
  )
}
