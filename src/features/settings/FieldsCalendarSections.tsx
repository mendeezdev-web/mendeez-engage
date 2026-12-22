"use client"

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Plus, Trash2 } from 'lucide-react'
import { EmptyState } from '@/components/app/empty-state'
import { ErrorState } from '@/components/app/error-state'
import { SimpleSelect } from '@/components/app/simple-select'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { api, useApiQuery } from '@/lib/api-client'
import { fmtNum } from '@/lib/format'
import { SettingCard } from './shared'

interface CustomField { key: string; label: string; data_type: string }
interface CustomEvent { name: string; properties: string[]; source: string; last_30_days: number | null }

const fieldTypes = [
  { value: 'text', label: 'Text' }, { value: 'number', label: 'Number' }, { value: 'date', label: 'Date' }, { value: 'boolean', label: 'Yes / No' },
]

function ListState({ loading, error, reload }: { loading: boolean; error: string | null; reload: () => void }) {
  if (loading) return <div className="space-y-2" aria-busy="true"><Skeleton className="h-9 w-full" /><Skeleton className="h-9 w-full" /></div>
  if (error) return <ErrorState title="Could not load this list" description={error} onRetry={reload} />
  return null
}

export function CustomFieldsSection() {
  const fields = useApiQuery<{ fields: CustomField[] }>('/api/admin/settings/custom-fields')
  const events = useApiQuery<{ names: string[]; custom: CustomEvent[] }>('/api/admin/settings/custom-events')
  const [fLabel, setFLabel] = useState('')
  const [fType, setFType] = useState('text')
  const [fErr, setFErr] = useState<string>()
  const [eName, setEName] = useState('')
  const [eProps, setEProps] = useState('')
  const [eErr, setEErr] = useState<string>()
  const [busy, setBusy] = useState(false)

  async function addField() {
    const label = fLabel.trim()
    if (!label) { setFErr('Field name should not be empty'); return }
    setBusy(true)
    const r = await api.post('/api/admin/settings/custom-fields', { label, data_type: fType })
    setBusy(false)
    if (!r.ok) { setFErr(r.error); return }
    setFLabel(''); setFErr(undefined); fields.reload()
    toast.success(`Field "${label}" added. It can be used in segments and templates.`)
  }

  async function deleteField(f: CustomField) {
    const r = await api.del(`/api/admin/settings/custom-fields/${encodeURIComponent(f.key)}`)
    if (!r.ok) { toast.error(r.error); return }
    fields.reload(); toast('Field deleted (logged)')
  }

  async function addEvent() {
    const name = eName.trim()
    if (!name) { setEErr('Event name should not be empty'); return }
    if (events.data?.names.some((n) => n.toLowerCase() === name.toLowerCase())) { setEErr('An event with this name already exists'); return }
    setBusy(true)
    const r = await api.post('/api/admin/settings/custom-events', { name, properties: eProps.split(',').map((p) => p.trim()).filter(Boolean) })
    setBusy(false)
    if (!r.ok) { setEErr(r.error); return }
    setEName(''); setEProps(''); setEErr(undefined); events.reload()
    toast.success(`Event "${name}" added. Send it through the API.`)
  }

  async function deleteEvent(e: CustomEvent) {
    const r = await api.del(`/api/admin/settings/custom-events/${encodeURIComponent(e.name)}`)
    if (!r.ok) { toast.error(r.error); return }
    events.reload(); toast('Event deleted (logged)')
  }

  const fieldRows = fields.data?.fields ?? []
  const eventRows = events.data?.custom ?? []

  return (
    <div className="space-y-6">
      <SettingCard title="Custom profile fields" description="Extra fields on every customer profile. They can be mapped during CSV upload and used in segments and merge tags.">
        <div className="flex flex-wrap items-start gap-2">
          <div className="min-w-56 flex-1 space-y-1.5">
            <Input aria-label="Custom field name" placeholder="Field name, for example Preferred size" value={fLabel} onChange={(e) => { setFLabel(e.target.value); setFErr(undefined) }} onKeyDown={(e) => e.key === 'Enter' && void addField()} aria-invalid={!!fErr} />
            {fErr && <p role="alert" className="text-xs text-destructive">{fErr}</p>}
          </div>
          <SimpleSelect aria-label="Field type" className="w-36" value={fType} onChange={setFType} options={fieldTypes} />
          <Button disabled={busy} onClick={() => void addField()}><Plus /> Add field</Button>
        </div>
        {fields.loading && !fields.data ? <ListState loading error={null} reload={fields.reload} /> : fields.error && !fields.data ? <ListState loading={false} error={fields.error} reload={fields.reload} /> : (
          <Table>
            <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Key</TableHead><TableHead>Type</TableHead><TableHead className="w-10"><span className="sr-only">Actions</span></TableHead></TableRow></TableHeader>
            <TableBody>
              {fieldRows.map((f) => (
                <TableRow key={f.key}>
                  <TableCell className="font-medium">{f.label}</TableCell>
                  <TableCell className="font-mono text-xs">{f.key}</TableCell>
                  <TableCell><Badge variant="outline" className="capitalize">{f.data_type}</Badge></TableCell>
                  <TableCell><Button variant="ghost" size="icon-sm" aria-label={`Delete field ${f.label}`} onClick={() => void deleteField(f)}><Trash2 /></Button></TableCell>
                </TableRow>
              ))}
              {fieldRows.length === 0 && <TableRow className="hover:bg-transparent"><TableCell colSpan={4}><EmptyState title="No custom fields yet" description="Add a field name above, for example Preferred size." /></TableCell></TableRow>}
            </TableBody>
          </Table>
        )}
      </SettingCard>

      <SettingCard title="Custom events" description="Events sent through the API, for example from the chatbot or outlets. Every event can be used in segments, goals, journey triggers and reports.">
        <div className="grid gap-2 md:grid-cols-[1fr_1fr_auto]">
          <div className="space-y-1.5">
            <Input aria-label="Custom event name" placeholder="Event name, for example Chatbot Lead Captured" value={eName} onChange={(e) => { setEName(e.target.value); setEErr(undefined) }} aria-invalid={!!eErr} />
            {eErr && <p role="alert" className="text-xs text-destructive">{eErr}</p>}
          </div>
          <Input aria-label="Event properties" placeholder="Properties, comma separated" value={eProps} onChange={(e) => setEProps(e.target.value)} />
          <Button disabled={busy} onClick={() => void addEvent()}><Plus /> Add event</Button>
        </div>
        {events.loading && !events.data ? <ListState loading error={null} reload={events.reload} /> : events.error && !events.data ? <ListState loading={false} error={events.error} reload={events.reload} /> : (
          <Table>
            <TableHeader><TableRow><TableHead>Event</TableHead><TableHead>Properties</TableHead><TableHead>Source</TableHead><TableHead className="text-right">Last 30 days</TableHead><TableHead className="w-10"><span className="sr-only">Actions</span></TableHead></TableRow></TableHeader>
            <TableBody>
              {eventRows.map((e) => (
                <TableRow key={e.name}>
                  <TableCell className="font-medium">{e.name}</TableCell>
                  <TableCell className="text-muted-foreground">{e.properties.length ? e.properties.join(', ') : '-'}</TableCell>
                  <TableCell className="uppercase">{e.source}</TableCell>
                  <TableCell className="text-right tabular-nums">{e.last_30_days === null ? '–' : fmtNum(e.last_30_days)}</TableCell>
                  <TableCell><Button variant="ghost" size="icon-sm" aria-label={`Delete event ${e.name}`} onClick={() => void deleteEvent(e)}><Trash2 /></Button></TableCell>
                </TableRow>
              ))}
              {eventRows.length === 0 && <TableRow className="hover:bg-transparent"><TableCell colSpan={5}><EmptyState title="No custom events yet" description="Add one above to start tracking it." /></TableCell></TableRow>}
            </TableBody>
          </Table>
        )}
      </SettingCard>
    </div>
  )
}

interface Occasion { id: string; name: string; date: string; recurring: boolean; builtin: boolean; show: boolean }

const MS_DAY = 86_400_000
const dayMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`)

/** The date to count down to: a recurring occasion whose date has passed repeats next year. */
function nextDate(o: Occasion, today: number): string {
  if (!o.recurring || dayMs(o.date) >= today) return o.date
  const d = new Date(dayMs(o.date))
  const year = new Date(today).getUTCFullYear()
  let next = Date.UTC(year, d.getUTCMonth(), d.getUTCDate())
  if (next < today) next = Date.UTC(year + 1, d.getUTCMonth(), d.getUTCDate())
  return new Date(next).toISOString().slice(0, 10)
}

export function CalendarSection() {
  const q = useApiQuery<{ occasions: Occasion[] }>('/api/admin/settings/calendar')
  const [today, setToday] = useState<number | null>(null)
  const [name, setName] = useState('')
  const [date, setDate] = useState('')
  const [err, setErr] = useState<{ name?: string; date?: string }>({})
  const [busy, setBusy] = useState(false)
  const [local, setLocal] = useState<Record<string, boolean>>({}) // optimistic "show" values

  useEffect(() => { const n = new Date(); setToday(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())) }, [])

  async function add() {
    const e: { name?: string; date?: string } = {}
    if (!name.trim()) e.name = 'Name should not be empty'
    if (!date || Number.isNaN(Date.parse(date))) e.date = 'Pick a valid date'
    else if (today !== null && dayMs(date) < today) e.date = 'Date must be today or later'
    setErr(e)
    if (e.name || e.date) return
    setBusy(true)
    const r = await api.post('/api/admin/settings/calendar', { name: name.trim(), date })
    setBusy(false)
    if (!r.ok) { setErr({ name: r.error }); return }
    setName(''); setDate(''); q.reload()
    toast.success('Date added. It will appear under "Coming up" on Home.')
  }

  async function toggle(o: Occasion, show: boolean) {
    setLocal((l) => ({ ...l, [o.id]: show }))
    const r = await api.patch(`/api/admin/settings/calendar/${o.id}`, { show })
    if (!r.ok) toast.error(r.error)
    setLocal((l) => { const { [o.id]: _drop, ...rest } = l; return rest })
    q.reload()
  }

  async function remove(o: Occasion) {
    const r = await api.del(`/api/admin/settings/calendar/${o.id}`)
    if (!r.ok) { toast.error(r.error); return }
    q.reload(); toast('Date deleted (logged)')
  }

  const items = (q.data?.occasions ?? []).map((o) => ({ ...o, show: local[o.id] ?? o.show, next: today === null ? o.date : nextDate(o, today) })).sort((a, b) => a.next.localeCompare(b.next))

  return (
    <SettingCard title="Occasions" description="Shown under Coming up on the home screen with a countdown in days, so campaigns can be planned early.">
      <div className="grid gap-2 md:grid-cols-[1fr_180px_auto]">
        <div className="space-y-1.5"><Input aria-label="Custom date name" placeholder="Add your own date, for example Anniversary sale" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!!err.name} />{err.name && <p role="alert" className="text-xs text-destructive">{err.name}</p>}</div>
        <div className="space-y-1.5"><Input type="date" aria-label="Custom date" value={date} onChange={(e) => setDate(e.target.value)} aria-invalid={!!err.date} />{err.date && <p role="alert" className="text-xs text-destructive">{err.date}</p>}</div>
        <Button disabled={busy} onClick={() => void add()}><Plus /> Add date</Button>
      </div>
      {q.loading && !q.data ? <ListState loading error={null} reload={q.reload} /> : q.error && !q.data ? <ListState loading={false} error={q.error} reload={q.reload} /> : (
        <Table>
          <TableHeader><TableRow><TableHead>Occasion</TableHead><TableHead>Date</TableHead><TableHead>Countdown</TableHead><TableHead>Show on Home</TableHead><TableHead className="w-10"><span className="sr-only">Actions</span></TableHead></TableRow></TableHeader>
          <TableBody>
            {items.map((o) => {
              const d = today === null ? null : Math.round((dayMs(o.next) - today) / MS_DAY)
              return (
                <TableRow key={o.id}>
                  <TableCell className="font-medium">{o.name} {!o.builtin && <Badge variant="secondary" className="ml-1">Custom</Badge>}</TableCell>
                  <TableCell className="tabular-nums">{o.next}</TableCell>
                  <TableCell>{d === null ? '–' : d === 0 ? 'Today' : d > 0 ? `in ${d} days` : `${-d} days ago`}</TableCell>
                  <TableCell><Switch size="sm" aria-label={`Show ${o.name}`} checked={o.show} onCheckedChange={(c) => void toggle(o, c)} /></TableCell>
                  <TableCell>{!o.builtin && <Button variant="ghost" size="icon-sm" aria-label={`Delete ${o.name}`} onClick={() => void remove(o)}><Trash2 /></Button>}</TableCell>
                </TableRow>
              )
            })}
            {items.length === 0 && <TableRow className="hover:bg-transparent"><TableCell colSpan={5}><EmptyState title="No occasions yet" description="Add your own date above, for example an anniversary sale." /></TableCell></TableRow>}
          </TableBody>
        </Table>
      )}
    </SettingCard>
  )
}
