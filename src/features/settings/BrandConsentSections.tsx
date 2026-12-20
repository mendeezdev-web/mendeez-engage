"use client"

import { useState } from 'react'
import { toast } from 'sonner'
import { Download, Plus, Trash2, Upload, X } from 'lucide-react'
import { EmptyState } from '@/components/app/empty-state'
import { Logo } from '@/components/app/logo'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'
import { fmtNum } from '@/data/mock'
import { FieldRow, SettingCard } from './shared'
import { SimpleSelect } from '@/components/app/simple-select'

function ChipInput({ label, values, onChange, placeholder }: { label: string; values: string[]; onChange: (v: string[]) => void; placeholder: string }) {
  const [text, setText] = useState('')
  function add() {
    const v = text.trim()
    if (!v || values.includes(v)) return
    onChange([...values, v])
    setText('')
  }
  return (
    <FieldRow label={label}>
      <div className="flex gap-2">
        <Input aria-label={label} value={text} placeholder={placeholder} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }} />
        <Button variant="outline" onClick={add}><Plus /> Add</Button>
      </div>
      <div className="flex flex-wrap gap-1.5 pt-1" aria-live="polite">
        {values.map((v) => (
          <Badge key={v} variant="secondary" className="gap-1">
            {v}
            <Button type="button" variant="ghost" size="icon-xs" className="size-5" aria-label={`Remove ${v}`} onClick={() => onChange(values.filter((x) => x !== v))}><X className="size-3" /></Button>
          </Badge>
        ))}
        {values.length === 0 && <span className="text-xs text-muted-foreground">None yet</span>}
      </div>
    </FieldRow>
  )
}

export function BrandSection() {
  const [colors, setColors] = useState({ primary: '#1f2937', accent: '#b45309', background: '#ffffff', text: '#111827' })
  const [headingFont, setHeadingFont] = useState('Playfair Display')
  const [bodyFont, setBodyFont] = useState('Inter')
  const [logoName, setLogoName] = useState('mendeez-logo.png')
  const [header, setHeader] = useState('Mendeez | Free delivery on orders above Rs 3,000')
  const [footer, setFooter] = useState('Mendeez, Lahore, Pakistan. You are receiving this because you opted in.')
  const [tone, setTone] = useState('friendly')
  const [use, setUse] = useState(['new arrivals', 'limited time', 'crafted'])
  const [avoid, setAvoid] = useState(['cheap', 'guaranteed', 'act now'])
  const [emoji, setEmoji] = useState('light')
  const [maxDiscount, setMaxDiscount] = useState('20')
  const [guide, setGuide] = useState('Speak like a helpful shop assistant. Short sentences. Use the customer first name. Mix English with light Roman Urdu where natural. Never promise delivery dates that are not in the order system.')

  const fonts = ['Inter', 'Playfair Display', 'Poppins', 'Lora', 'Noto Nastaliq Urdu', 'Roboto'].map((f) => ({ value: f, label: f }))
  const pct = Number(maxDiscount)

  function save() {
    if (!pct || pct < 1 || pct > 90) { toast.error('Discount limit must be between 1 and 90'); return }
    toast.success('Brand settings saved')
  }

  return (
    <div className="space-y-6">
      <SettingCard title="Logo, colours and fonts" description="Used by the email and pop-up designers." onSave={save}>
        <div className="flex flex-wrap items-center justify-between gap-4 border-y py-3">
          <div className="flex items-center gap-4">
            <Logo height={20} />
            <div>
              <p className="text-sm font-medium">{logoName}</p>
              <p className="text-xs text-muted-foreground">SVG or PNG, at least 400px wide</p>
            </div>
          </div>
          <Button variant="outline" onClick={() => { setLogoName('mendeez-logo-new.png'); toast.success('Logo uploaded') }}><Upload /> Replace</Button>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {(Object.keys(colors) as (keyof typeof colors)[]).map((k) => (
            <FieldRow key={k} label={k[0].toUpperCase() + k.slice(1) + ' colour'} htmlFor={`c-${k}`}>
              <div className="flex items-center gap-2">
                <Input id={`c-${k}`} type="color" className="size-9 shrink-0 cursor-pointer p-0.5" value={colors[k]} onChange={(e) => setColors({ ...colors, [k]: e.target.value })} />
                <Input aria-label={`${k} colour hex`} value={colors[k]} onChange={(e) => setColors({ ...colors, [k]: e.target.value })} className="num" />
              </div>
            </FieldRow>
          ))}
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <FieldRow label="Heading font"><SimpleSelect value={headingFont} onChange={setHeadingFont} options={fonts} /></FieldRow>
          <FieldRow label="Body font"><SimpleSelect value={bodyFont} onChange={setBodyFont} options={fonts} /></FieldRow>
        </div>
        <div className="rounded-md border p-4" style={{ background: colors.background, color: colors.text }}>
          <p className="text-lg font-semibold" style={{ fontFamily: headingFont }}>Winter Collection is here</p>
          <p className="mt-1 text-sm" style={{ fontFamily: bodyFont }}>Handcrafted kurtas and shawls, delivered across Pakistan.</p>
          <span className="mt-3 inline-block rounded-md px-3 py-1.5 text-sm" style={{ background: colors.primary, color: colors.background }}>Shop now</span>
          <span className="ml-2 text-sm font-medium" style={{ color: colors.accent }}>Up to 15% off</span>
        </div>
      </SettingCard>

      <SettingCard title="Email header and footer" description="Saved as reusable blocks in the email designer. The unsubscribe link in the footer cannot be removed." onSave={save}>
        <FieldRow label="Header text" htmlFor="eh"><Input id="eh" value={header} onChange={(e) => setHeader(e.target.value)} /></FieldRow>
        <FieldRow label="Footer text" htmlFor="ef"><Textarea id="ef" rows={2} value={footer} onChange={(e) => setFooter(e.target.value)} /></FieldRow>
      </SettingCard>

      <SettingCard title="AI brand guide" description="The AI assistant must follow this guide for every draft. It cannot invent discounts, prices or products." onSave={save}>
        <div className="grid gap-4 md:grid-cols-2">
          <FieldRow label="Tone of voice">
            <SimpleSelect value={tone} onChange={setTone} options={[{ value: 'friendly', label: 'Friendly and warm' }, { value: 'premium', label: 'Premium and refined' }, { value: 'playful', label: 'Playful' }, { value: 'direct', label: 'Direct and concise' }]} />
          </FieldRow>
          <FieldRow label="Emoji policy">
            <SimpleSelect value={emoji} onChange={setEmoji} options={[{ value: 'none', label: 'No emojis' }, { value: 'light', label: 'Light (max 1 per message)' }, { value: 'free', label: 'Free use' }]} />
          </FieldRow>
        </div>
        <ChipInput label="Words to use" values={use} onChange={setUse} placeholder="Add a word or phrase and press Enter" />
        <ChipInput label="Words to avoid" values={avoid} onChange={setAvoid} placeholder="Add a word or phrase and press Enter" />
        <FieldRow label="Discount limit for AI drafts (%)" htmlFor="ai-disc" hint="The AI will never propose a discount above this." error={!pct || pct > 90 ? 'Enter a value between 1 and 90' : undefined}>
          <Input id="ai-disc" type="number" className="max-w-40" value={maxDiscount} onChange={(e) => setMaxDiscount(e.target.value)} />
        </FieldRow>
        <FieldRow label="Extra guidance" htmlFor="guide"><Textarea id="guide" rows={4} value={guide} onChange={(e) => setGuide(e.target.value)} /></FieldRow>
      </SettingCard>
    </div>
  )
}

interface Suppressed { id: string; value: string; kind: 'Phone' | 'Email'; reason: string; added: string }

export function ConsentSection() {
  const [sources, setSources] = useState([
    { id: 'checkout', label: 'Checkout checkbox', on: true },
    { id: 'popup', label: 'Pop-up sign-up form', on: true },
    { id: 'whatsapp', label: 'WhatsApp reply (YES / START)', on: true },
    { id: 'outlet', label: 'Outlet sign-up (GTECH)', on: true },
    { id: 'csv', label: 'CSV upload (with declared source)', on: false },
  ])
  const [subject, setSubject] = useState('You have been unsubscribed')
  const [body, setBody] = useState('You will no longer receive marketing emails from Mendeez. You will still get order updates for any orders you place.')
  const [stopText, setStopText] = useState('Reply STOP to unsubscribe')
  const [list, setList] = useState<Suppressed[]>([
    { id: 'x1', value: '+92 300 9998877', kind: 'Phone', reason: 'Replied STOP', added: '2026-12-18' },
    { id: 'x2', value: 'noreply@spam-test.com', kind: 'Email', reason: 'Hard bounce', added: '2026-12-15' },
    { id: 'x3', value: 'shabana.tariq@gmail.com', kind: 'Email', reason: 'Spam complaint', added: '2026-12-10' },
    { id: 'x4', value: '+92 345 1112233', kind: 'Phone', reason: 'Manual', added: '2026-11-30' },
  ])
  const [entry, setEntry] = useState('')
  const [entryError, setEntryError] = useState<string>()
  const [q, setQ] = useState('')

  function addEntry() {
    const v = entry.trim()
    const isEmail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)
    const digits = v.replace(/\D/g, '')
    const isPhone = /^(\+?92|0)?3\d{9}$/.test(digits)
    if (!v) { setEntryError('Enter a phone number or email'); return }
    if (!isEmail && !isPhone) { setEntryError('Enter a valid email or a Pakistani mobile number (03xx xxxxxxx)'); return }
    const norm = isEmail ? v.toLowerCase() : `+92 ${digits.slice(-10, -7)} ${digits.slice(-7)}`
    if (list.some((x) => x.value === norm)) { setEntryError('Already on the suppression list'); return }
    setList((l) => [{ id: `x${Date.now()}`, value: norm, kind: isEmail ? 'Email' : 'Phone', reason: 'Manual', added: '2026-12-20' }, ...l])
    setEntry('')
    setEntryError(undefined)
    toast.success('Added to suppression list. Takes effect immediately.')
  }

  const shown = list.filter((x) => x.value.toLowerCase().includes(q.toLowerCase()))

  return (
    <div className="space-y-6">
      <SettingCard title="Opt-in sources" description="Where customers can give consent. The source is stored with each opt-in, with date and time." onSave={() => toast.success('Opt-in sources saved')}>
        {sources.map((s) => (
          <div key={s.id} className="flex items-center gap-2">
            <Checkbox id={`src-${s.id}`} checked={s.on} onCheckedChange={(c) => setSources((x) => x.map((y) => (y.id === s.id ? { ...y, on: !!c } : y)))} />
            <Label htmlFor={`src-${s.id}`}>{s.label}</Label>
          </div>
        ))}
        <p className="text-xs text-muted-foreground">Marketing goes only to opted-in customers. Order updates go to every customer with an order.</p>
      </SettingCard>

      <SettingCard title="Unsubscribe wording" description="Shown on the unsubscribe page and added to marketing messages." onSave={() => (subject.trim() && body.trim() ? toast.success('Unsubscribe wording saved') : toast.error('Heading and message should not be empty'))}>
        <FieldRow label="Page heading" htmlFor="un-head" error={!subject.trim() ? 'Heading should not be empty' : undefined}><Input id="un-head" value={subject} onChange={(e) => setSubject(e.target.value)} /></FieldRow>
        <FieldRow label="Confirmation message" htmlFor="un-body"><Textarea id="un-body" rows={3} value={body} onChange={(e) => setBody(e.target.value)} /></FieldRow>
        <FieldRow label="SMS / WhatsApp opt-out line" htmlFor="un-sms" hint="Added automatically to marketing messages."><Input id="un-sms" value={stopText} onChange={(e) => setStopText(e.target.value)} /></FieldRow>
        <div className="rounded-md border p-4">
          <p className="text-xs text-muted-foreground">Preview</p>
          <p className="mt-1 font-medium">{subject}</p>
          <p className="mt-1 text-sm text-muted-foreground">{body}</p>
        </div>
      </SettingCard>

      <SettingCard
        title="Suppression list"
        description="Numbers and emails that must never be messaged. Hard bounces and STOP replies are added automatically."
        action={<Button size="sm" variant="outline" onClick={() => toast.success('Suppression list exported. The export is logged.')}><Download /> Export CSV</Button>}
      >
        <div className="flex flex-wrap items-start gap-2">
          <div className="flex-1 space-y-1.5">
            <Input aria-label="Phone number or email to suppress" placeholder="03xx xxxxxxx or an email address" value={entry} onChange={(e) => { setEntry(e.target.value); setEntryError(undefined) }} onKeyDown={(e) => e.key === 'Enter' && addEntry()} aria-invalid={!!entryError} />
            {entryError && <p role="alert" className="text-xs text-destructive">{entryError}</p>}
          </div>
          <Button onClick={addEntry}><Plus /> Add to list</Button>
          <Input aria-label="Search suppression list" className="w-56 sm:ml-auto" placeholder="Search list" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Table>
          <TableHeader><TableRow><TableHead>Contact</TableHead><TableHead>Type</TableHead><TableHead>Reason</TableHead><TableHead>Added</TableHead><TableHead className="w-10"><span className="sr-only">Actions</span></TableHead></TableRow></TableHeader>
          <TableBody>
            {shown.map((x) => (
              <TableRow key={x.id}>
                <TableCell className="font-medium">{x.value}</TableCell>
                <TableCell><Badge variant="outline">{x.kind}</Badge></TableCell>
                <TableCell>{x.reason}</TableCell>
                <TableCell className="tabular-nums">{x.added}</TableCell>
                <TableCell><Button variant="ghost" size="icon-sm" aria-label={`Remove ${x.value} from suppression list`} onClick={() => { setList((l) => l.filter((y) => y.id !== x.id)); toast('Removed from suppression list (logged)') }}><Trash2 /></Button></TableCell>
              </TableRow>
            ))}
            {shown.length === 0 && <TableRow className="hover:bg-transparent"><TableCell colSpan={5}><EmptyState title={q ? 'No matching entries' : 'The suppression list is empty'} description={q ? 'Check the spelling or clear the search.' : 'Add a phone number or email above to stop all messages to it.'} action={q ? <Button variant="outline" onClick={() => setQ('')}>Clear search</Button> : undefined} /></TableCell></TableRow>}
          </TableBody>
        </Table>
        <p className="text-xs text-muted-foreground">{fmtNum(1_284)} contacts are suppressed in total. Customer data export and deletion requests are logged.</p>
      </SettingCard>
    </div>
  )
}
