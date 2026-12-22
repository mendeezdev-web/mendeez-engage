"use client"

import { useState } from 'react'
import Link from 'next/link'
import { CalendarPlus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { ChannelBadge } from '@/components/app/channel'
import { ChannelPicker } from '@/components/app/channel-picker'
import { EmptyState } from '@/components/app/empty-state'
import { Field } from '@/components/app/field'
import { SectionCard } from '@/components/app/section-card'
import { SimpleSelect } from '@/components/app/simple-select'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api-client'
import { countdownLabel, daysUntil, fmtDate, fmtWhen, type HomeSummary, type Occasion } from './data'
import { textProps } from './urdu'

const CALENDAR = '/api/admin/settings/calendar'

/** Scheduled campaigns and journeys (read from the database), then calendar occasions with a countdown. */
export function ComingUp({ summary, onChanged }: { summary: HomeSummary; onChanged: () => void }) {
  const [showAll, setShowAll] = useState(false)
  const { today, upcoming, occasions } = summary
  const visible = showAll ? occasions : occasions.slice(0, 5)

  const remove = async (o: Occasion) => {
    const r = await api.del(`${CALENDAR}/${o.id}`)
    if (!r.ok) return toast.error(r.error)
    toast.success(`Removed ${o.name}`)
    onChanged()
  }

  return (
    <SectionCard
      flush
      title="Coming up"
      description="Scheduled sends and dates to plan campaigns for"
      action={<AddDateDialog onAdded={onChanged} />}
      footer={occasions.length > 5 ? <Button variant="ghost" className="w-full" onClick={() => setShowAll((s) => !s)}>{showAll ? 'Show fewer' : `Show all ${occasions.length}`}</Button> : undefined}
    >
      {upcoming.length > 0 && (
        <div>
          <h3 className="px-4 pt-3 pb-1 text-xs font-medium text-muted-foreground">Scheduled to send</h3>
          <ul className="divide-y">
            {upcoming.map((u) => (
              <li key={`${u.kind}-${u.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
                <div className="min-w-0 flex-1 basis-48">
                  <Link href={u.kind === 'campaign' ? `/campaigns/${u.id}` : `/journeys/${u.id}`} {...textProps(u.name, 'block truncate text-sm font-medium underline-offset-4 hover:underline')}>{u.name}</Link>
                  <p className="text-xs text-muted-foreground tabular-nums">{fmtWhen(u.at)} · {u.detail}</p>
                </div>
                {u.channel && <ChannelBadge channel={u.channel} />}
              </li>
            ))}
          </ul>
          <h3 className="border-t px-4 pt-3 pb-1 text-xs font-medium text-muted-foreground">Dates</h3>
        </div>
      )}
      {visible.length === 0 ? (
        <EmptyState icon={CalendarPlus} title="No upcoming dates" description="Add a launch, sale or outlet opening and it appears here with a countdown." action={<AddDateDialog onAdded={onChanged} label="Add your first date" />} />
      ) : (
        <ul className="divide-y">
          {visible.map((o) => {
            const n = daysUntil(o.date, today)
            return (
              <li key={o.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
                <p className="w-16 shrink-0 tabular-nums">
                  <span className="text-lg font-semibold">{n}</span> <span className="text-xs text-muted-foreground">{n === 1 ? 'day' : 'days'}</span>
                </p>
                <div className="min-w-0 flex-1 basis-48">
                  <div className="flex flex-wrap items-center gap-2">
                    <p {...textProps(o.name, 'truncate text-sm font-medium')}>{o.name}</p>
                    {!o.builtin && <Badge variant="outline">Custom</Badge>}
                    {n <= 14 && <Badge variant="warning">Plan now</Badge>}
                  </div>
                  <p className="text-xs text-muted-foreground tabular-nums">{fmtDate(o.date)} · {countdownLabel(n)}</p>
                </div>
                <div className="flex items-center gap-1">
                  <ChannelPicker trigger={<Button variant="outline" aria-label={`Plan a campaign for ${o.name}`}>Plan campaign</Button>} />
                  {!o.builtin && (
                    <Button variant="ghost" size="icon" aria-label={`Remove ${o.name}`} onClick={() => void remove(o)}>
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

function AddDateDialog({ onAdded, label = 'Add date' }: { onAdded: () => void; label?: string }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [date, setDate] = useState('')
  const [recurring, setRecurring] = useState('no')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ name?: string; date?: string }>({})

  const save = async () => {
    const e: typeof error = {}
    if (!name.trim()) e.name = 'Enter a name for this date.'
    if (!date) e.date = 'Pick a date.'
    setError(e)
    if (Object.keys(e).length) return
    setBusy(true)
    const r = await api.post(CALENDAR, { name: name.trim(), date, recurring: recurring === 'yearly' })
    setBusy(false)
    if (!r.ok) return toast.error(r.error)
    toast.success(`Added ${name.trim()} to the calendar`)
    setName('')
    setDate('')
    setRecurring('no')
    setOpen(false)
    onAdded()
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" />}><CalendarPlus /> {label}</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add your own date</DialogTitle>
          <DialogDescription>Add a launch, outlet opening or sale. It is saved to the shared calendar (Settings, Calendar). Only admins can change the calendar.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Field label="Name" error={error.name}>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Spring collection launch" aria-invalid={!!error.name} {...textProps(name)} />
          </Field>
          <Field label="Date" error={error.date}>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-invalid={!!error.date} />
          </Field>
          <Field label="Repeats">
            <SimpleSelect aria-label="Repeats" className="w-full" value={recurring} onChange={setRecurring} options={[{ value: 'no', label: 'Does not repeat' }, { value: 'yearly', label: 'Every year' }]} />
          </Field>
        </div>
        <DialogFooter>
          <Button onClick={() => void save()} disabled={busy}>Add to calendar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
