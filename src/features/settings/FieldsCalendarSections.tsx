"use client"

import { useState } from 'react'
import { toast } from 'sonner'
import { Plus, Trash2 } from 'lucide-react'
import { EmptyState } from '@/components/app/empty-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { events as eventDefs, fmtNum } from '@/data/mock'
import { SettingCard } from './shared'
import { SimpleSelect } from '@/components/app/simple-select'
import { TODAY } from '@/lib/dates'

interface CustomField { id: string; key: string; label: string; type: string; used: number }
interface CustomEvent { id: string; name: string; props: string; source: string; count: number }

const fieldTypes = [
  { value: 'text', label: 'Text' }, { value: 'number', label: 'Number' }, { value: 'date', label: 'Date' },
  { value: 'boolean', label: 'Yes / No' }, { value: 'list', label: 'List' },
]

export function CustomFieldsSection() {
  const [fields, setFields] = useState<CustomField[]>([
    { id: 'f1', key: 'preferred_size', label: 'Preferred size', type: 'text', used: 18_400 },
    { id: 'f2', key: 'outlet_visited', label: 'Outlet visited', type: 'text', used: 31_000 },
    { id: 'f3', key: 'feedback_score', label: 'Feedback score', type: 'number', used: 2_150 },
  ])
  const [events, setEvents] = useState<CustomEvent[]>([
    { id: 'e1', name: 'Chatbot Lead Captured', props: 'channel, intent', source: 'API (chatbot)', count: 3_210 },
    { id: 'e2', name: 'Outlet Visit', props: 'outlet, amount', source: 'API (GTECH)', count: 7_460 },
  ])
  const [fLabel, setFLabel] = useState('')
  const [fType, setFType] = useState('text')
  const [fErr, setFErr] = useState<string>()
  const [eName, setEName] = useState('')
  const [eProps, setEProps] = useState('')
  const [eErr, setEErr] = useState<string>()

  function addField() {
    const label = fLabel.trim()
    if (!label) { setFErr('Field name should not be empty'); return }
    const key = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')
    if (fields.some((f) => f.key === key)) { setFErr('A field with this key already exists'); return }
    setFields((l) => [...l, { id: `f${Date.now()}`, key, label, type: fType, used: 0 }])
    setFLabel(''); setFErr(undefined)
    toast.success(`Field "${label}" added. It can be used in segments and templates.`)
  }

  function addEvent() {
    const name = eName.trim()
    if (!name) { setEErr('Event name should not be empty'); return }
    if ([...eventDefs.map((e) => e.name), ...events.map((e) => e.name)].some((n) => n.toLowerCase() === name.toLowerCase())) { setEErr('An event with this name already exists'); return }
    setEvents((l) => [...l, { id: `e${Date.now()}`, name, props: eProps.trim() || '-', source: 'API', count: 0 }])
    setEName(''); setEProps(''); setEErr(undefined)
    toast.success(`Event "${name}" added. Send it through the API.`)
  }

  return (
    <div className="space-y-6">
      <SettingCard title="Custom profile fields" description="Extra fields on every customer profile. They can be mapped during CSV upload and used in segments and merge tags.">
        <div className="flex flex-wrap items-start gap-2">
          <div className="min-w-56 flex-1 space-y-1.5">
            <Input aria-label="Custom field name" placeholder="Field name, for example Preferred size" value={fLabel} onChange={(e) => { setFLabel(e.target.value); setFErr(undefined) }} onKeyDown={(e) => e.key === 'Enter' && addField()} aria-invalid={!!fErr} />
            {fErr && <p role="alert" className="text-xs text-destructive">{fErr}</p>}
          </div>
          <SimpleSelect aria-label="Field type" className="w-36" value={fType} onChange={setFType} options={fieldTypes} />
          <Button onClick={addField}><Plus /> Add field</Button>
        </div>
        <Table>
          <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Key</TableHead><TableHead>Type</TableHead><TableHead className="text-right">Profiles filled</TableHead><TableHead className="w-10"><span className="sr-only">Actions</span></TableHead></TableRow></TableHeader>
          <TableBody>
            {fields.map((f) => (
              <TableRow key={f.id}>
                <TableCell className="font-medium">{f.label}</TableCell>
                <TableCell className="font-mono text-xs">{f.key}</TableCell>
                <TableCell><Badge variant="outline" className="capitalize">{f.type}</Badge></TableCell>
                <TableCell className="text-right tabular-nums">{fmtNum(f.used)}</TableCell>
                <TableCell><Button variant="ghost" size="icon-sm" aria-label={`Delete field ${f.label}`} onClick={() => { setFields((l) => l.filter((x) => x.id !== f.id)); toast('Field deleted (logged)') }}><Trash2 /></Button></TableCell>
              </TableRow>
            ))}
            {fields.length === 0 && <TableRow className="hover:bg-transparent"><TableCell colSpan={5}><EmptyState title="No custom fields yet" description="Add a field name above, for example Preferred size." /></TableCell></TableRow>}
          </TableBody>
        </Table>
      </SettingCard>

      <SettingCard title="Custom events" description="Events sent through the API, for example from the chatbot or outlets. Every event can be used in segments, goals, journey triggers and reports.">
        <div className="grid gap-2 md:grid-cols-[1fr_1fr_auto]">
          <div className="space-y-1.5">
            <Input aria-label="Custom event name" placeholder="Event name, for example Chatbot Lead Captured" value={eName} onChange={(e) => { setEName(e.target.value); setEErr(undefined) }} aria-invalid={!!eErr} />
            {eErr && <p role="alert" className="text-xs text-destructive">{eErr}</p>}
          </div>
          <Input aria-label="Event properties" placeholder="Properties, comma separated" value={eProps} onChange={(e) => setEProps(e.target.value)} />
          <Button onClick={addEvent}><Plus /> Add event</Button>
        </div>
        <Table>
          <TableHeader><TableRow><TableHead>Event</TableHead><TableHead>Properties</TableHead><TableHead>Source</TableHead><TableHead className="text-right">Last 30 days</TableHead><TableHead className="w-10"><span className="sr-only">Actions</span></TableHead></TableRow></TableHeader>
          <TableBody>
            {events.map((e) => (
              <TableRow key={e.id}>
                <TableCell className="font-medium">{e.name}</TableCell>
                <TableCell className="text-muted-foreground">{e.props}</TableCell>
                <TableCell>{e.source}</TableCell>
                <TableCell className="text-right tabular-nums">{fmtNum(e.count)}</TableCell>
                <TableCell><Button variant="ghost" size="icon-sm" aria-label={`Delete event ${e.name}`} onClick={() => { setEvents((l) => l.filter((x) => x.id !== e.id)); toast('Event deleted (logged)') }}><Trash2 /></Button></TableCell>
              </TableRow>
            ))}
            {events.length === 0 && <TableRow><TableCell colSpan={5}><EmptyState title="No custom events yet" description="Add one above to start tracking it." /></TableCell></TableRow>}
          </TableBody>
        </Table>
      </SettingCard>
    </div>
  )
}

interface Occasion { id: string; name: string; date: string; show: boolean; custom: boolean }

const MS_DAY = 86_400_000
const daysUntil = (iso: string) => Math.round((Date.parse(iso) - TODAY) / MS_DAY)

export function CalendarSection() {
  const [items, setItems] = useState<Occasion[]>([
    { id: 'o1', name: 'Quaid-e-Azam Day', date: '2026-12-25', show: true, custom: false },
    { id: 'o2', name: 'New Year', date: '2027-01-01', show: true, custom: false },
    { id: 'o3', name: 'Valentine\'s Day', date: '2027-02-14', show: false, custom: false },
    { id: 'o4', name: 'Ramadan begins', date: '2027-02-08', show: true, custom: false },
    { id: 'o5', name: 'Eid ul-Fitr', date: '2027-03-09', show: true, custom: false },
    { id: 'o6', name: 'Pakistan Day', date: '2027-03-23', show: true, custom: false },
    { id: 'o7', name: 'Eid ul-Adha', date: '2027-05-16', show: true, custom: false },
    { id: 'o8', name: '11.11 Sale', date: '2027-11-11', show: true, custom: false },
    { id: 'o9', name: 'White Friday', date: '2027-11-26', show: true, custom: false },
    { id: 'o10', name: 'Outlet anniversary sale', date: '2027-01-15', show: true, custom: true },
  ])
  const [name, setName] = useState('')
  const [date, setDate] = useState('')
  const [err, setErr] = useState<{ name?: string; date?: string }>({})

  function add() {
    const e: { name?: string; date?: string } = {}
    if (!name.trim()) e.name = 'Name should not be empty'
    if (!date || Number.isNaN(Date.parse(date))) e.date = 'Pick a valid date'
    else if (daysUntil(date) < 0) e.date = 'Date must be today or later'
    setErr(e)
    if (e.name || e.date) return
    setItems((l) => [...l, { id: `o${Date.now()}`, name: name.trim(), date, show: true, custom: true }])
    setName(''); setDate('')
    toast.success('Date added. It will appear under "Coming up" on Home.')
  }

  const sorted = [...items].sort((a, b) => a.date.localeCompare(b.date))

  return (
    <SettingCard title="Occasions" description="Shown under Coming up on the home screen with a countdown in days, so campaigns can be planned early.">
      <div className="grid gap-2 md:grid-cols-[1fr_180px_auto]">
        <div className="space-y-1.5"><Input aria-label="Custom date name" placeholder="Add your own date, for example Anniversary sale" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!!err.name} />{err.name && <p role="alert" className="text-xs text-destructive">{err.name}</p>}</div>
        <div className="space-y-1.5"><Input type="date" aria-label="Custom date" value={date} onChange={(e) => setDate(e.target.value)} aria-invalid={!!err.date} />{err.date && <p role="alert" className="text-xs text-destructive">{err.date}</p>}</div>
        <Button onClick={add}><Plus /> Add date</Button>
      </div>
      <Table>
        <TableHeader><TableRow><TableHead>Occasion</TableHead><TableHead>Date</TableHead><TableHead>Countdown</TableHead><TableHead>Show on Home</TableHead><TableHead className="w-10"><span className="sr-only">Actions</span></TableHead></TableRow></TableHeader>
        <TableBody>
          {sorted.map((o) => {
            const d = daysUntil(o.date)
            return (
              <TableRow key={o.id}>
                <TableCell className="font-medium">{o.name} {o.custom && <Badge variant="secondary" className="ml-1">Custom</Badge>}</TableCell>
                <TableCell className="tabular-nums">{o.date}</TableCell>
                <TableCell>{d === 0 ? 'Today' : d > 0 ? `in ${d} days` : `${-d} days ago`}</TableCell>
                <TableCell><Switch size="sm" aria-label={`Show ${o.name}`} checked={o.show} onCheckedChange={(c) => setItems((l) => l.map((x) => (x.id === o.id ? { ...x, show: c } : x)))} /></TableCell>
                <TableCell>{o.custom && <Button variant="ghost" size="icon-sm" aria-label={`Delete ${o.name}`} onClick={() => setItems((l) => l.filter((x) => x.id !== o.id))}><Trash2 /></Button>}</TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </SettingCard>
  )
}
