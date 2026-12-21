"use client"

import { TODAY_ISO } from '@/lib/dates'
import { useMemo, useState } from 'react'
import { CalendarPlus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { ChannelPicker } from '@/components/app/channel-picker'
import { EmptyState } from '@/components/app/empty-state'
import { Field } from '@/components/app/field'
import { SectionCard } from '@/components/app/section-card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { countdownLabel, daysUntil, defaultOccasions, fmtDate, type Occasion } from './data'
import { textProps } from './urdu'
import { SimpleSelect } from '@/components/app/simple-select'

export function ComingUp() {
  const [items, setItems] = useState<Occasion[]>(defaultOccasions)
  const [showAll, setShowAll] = useState(false)

  const sorted = useMemo(() => [...items].sort((a, b) => a.date.localeCompare(b.date)).filter((o) => daysUntil(o.date) >= 0), [items])
  const visible = showAll ? sorted : sorted.slice(0, 5)
  const add = (o: Occasion) => setItems((cur) => [...cur, o])

  return (
    <SectionCard
      flush
      title="Coming up"
      description="Plan campaigns early for upcoming occasions"
      action={<AddDateDialog onAdd={add} />}
      footer={sorted.length > 5 ? <Button variant="ghost" className="w-full" onClick={() => setShowAll((s) => !s)}>{showAll ? 'Show fewer' : `Show all ${sorted.length}`}</Button> : undefined}
    >
      {visible.length === 0 ? (
        <EmptyState icon={CalendarPlus} title="No upcoming dates" description="Add a launch, sale or outlet opening and it appears here with a countdown." action={<AddDateDialog onAdd={add} label="Add your first date" />} />
      ) : (
        <ul className="divide-y">
          {visible.map((o) => {
            const n = daysUntil(o.date)
            return (
              <li key={o.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
                <p className="w-16 shrink-0 tabular-nums">
                  <span className="text-lg font-semibold">{n}</span> <span className="text-xs text-muted-foreground">{n === 1 ? 'day' : 'days'}</span>
                </p>
                <div className="min-w-0 flex-1 basis-48">
                  <div className="flex flex-wrap items-center gap-2">
                    <p {...textProps(o.name, "truncate text-sm font-medium")}>{o.name}</p>
                    {o.custom && <Badge variant="outline">Custom</Badge>}
                    {o.kind === 'Sale' && <Badge variant="secondary">Sale</Badge>}
                    {n <= 14 && <Badge variant="warning">Plan now</Badge>}
                  </div>
                  <p className="text-xs text-muted-foreground tabular-nums">{fmtDate(o.date)} · {countdownLabel(n)}{o.note ? ` · ${o.note}` : ''}</p>
                </div>
                <div className="flex items-center gap-1">
                  <ChannelPicker trigger={<Button variant="outline" aria-label={`Plan a campaign for ${o.name}`}>Plan campaign</Button>} />
                  {o.custom && (
                    <Button variant="ghost" size="icon" aria-label={`Remove ${o.name}`} onClick={() => { setItems((cur) => cur.filter((x) => x.id !== o.id)); toast.success(`Removed ${o.name}`) }}>
                      <Trash2 />
                    </Button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </SectionCard>
  )
}

function AddDateDialog({ onAdd, label = 'Add date' }: { onAdd: (o: Occasion) => void; label?: string }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [date, setDate] = useState('')
  const [kind, setKind] = useState<Occasion['kind']>('Custom')
  const [error, setError] = useState<{ name?: string; date?: string }>({})

  const save = () => {
    const e: typeof error = {}
    if (!name.trim()) e.name = 'Enter a name for this date.'
    if (!date) e.date = 'Pick a date.'
    else if (daysUntil(date) < 0) e.date = 'Pick a date that has not passed yet.'
    setError(e)
    if (Object.keys(e).length) return
    onAdd({ id: `custom-${crypto.randomUUID()}`, name: name.trim(), date, kind, custom: true })
    toast.success(`Added ${name.trim()} to the calendar`)
    setName('')
    setDate('')
    setKind('Custom')
    setOpen(false)
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" />}><CalendarPlus /> {label}</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add your own date</DialogTitle>
          <DialogDescription>Add a launch, outlet opening or sale. It appears here with a countdown.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Field label="Name" error={error.name}>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Spring collection launch" aria-invalid={!!error.name} {...textProps(name)} />
          </Field>
          <Field label="Date" error={error.date}>
            <Input type="date" value={date} min={TODAY_ISO} onChange={(e) => setDate(e.target.value)} aria-invalid={!!error.date} />
          </Field>
          <Field label="Type">
            <SimpleSelect aria-label="Type" className="w-full" value={kind} onChange={(v) => setKind(v as Occasion['kind'])} options={[{ value: 'Custom', label: 'Custom date' }, { value: 'Sale', label: 'Sale' }, { value: 'Occasion', label: 'Occasion' }]} />
          </Field>
        </div>
        <DialogFooter>
          <Button onClick={save}>Add to calendar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
