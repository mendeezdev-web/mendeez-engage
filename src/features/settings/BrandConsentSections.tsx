"use client"

import { useState } from 'react'
import { toast } from 'sonner'
import { api, useApiQuery, withQuery } from '@/lib/api-client'
import { ErrorState } from '@/components/app/error-state'
import { Skeleton } from '@/components/ui/skeleton'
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
import { fmtNum } from '@/lib/format'
import { FieldRow, GroupGate, SaveBar, SettingCard } from './shared'
import { useSettingsGroup } from './useSettingsGroup'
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

interface BrandValue { colors: { primary: string; accent: string; background: string; text: string }; heading_font: string; body_font: string; email_header: string; email_footer: string }
interface GuideValue { tone: string; emoji_policy: string; use: string[]; avoid: string[]; max_discount_percent: number; guidance: string }

const baseFonts = ['Inter', 'Playfair Display', 'Poppins', 'Lora', 'Noto Nastaliq Urdu', 'Roboto']
const hexOk = (v: string) => /^#[0-9a-fA-F]{6}$/.test(v)

export function BrandSection() {
  const brand = useSettingsGroup<BrandValue>('brand', { label: 'Brand settings', validate: (b) => (Object.values(b.colors).every(hexOk) ? null : 'Colours must be hex values like #1f2937') })
  const guide = useSettingsGroup<GuideValue>('brand-guide', { label: 'AI brand guide', validate: (g) => (Number.isInteger(g.max_discount_percent) && g.max_discount_percent >= 1 && g.max_discount_percent <= 90 ? null : 'Discount limit must be a whole number between 1 and 90') })

  return (
    <div className="space-y-10">
      <div className="space-y-6">
        <GroupGate form={brand}>
          {(b) => {
            const fonts = [...new Set([...baseFonts, b.heading_font, b.body_font])].map((f) => ({ value: f, label: f }))
            return (
              <>
                <SettingCard title="Logo, colours and fonts" description="Used by the email and pop-up designers.">
                  <div className="flex flex-wrap items-center justify-between gap-4 border-y py-3">
                    <div className="flex items-center gap-4">
                      <Logo height={20} />
                      <div>
                        <p className="text-sm font-medium">Mendeez logo</p>
                        <p className="text-xs text-muted-foreground">SVG or PNG, at least 400px wide</p>
                      </div>
                    </div>
                    <Button variant="outline" onClick={() => { toast.info('Logo upload becomes available once file storage is connected') }}><Upload /> Replace</Button>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    {(Object.keys(b.colors) as (keyof BrandValue['colors'])[]).map((k) => (
                      <FieldRow key={k} label={k[0].toUpperCase() + k.slice(1) + ' colour'} htmlFor={`c-${k}`} error={hexOk(b.colors[k]) ? undefined : 'Use a hex value like #1f2937'}>
                        <div className="flex items-center gap-2">
                          <Input id={`c-${k}`} type="color" className="size-9 shrink-0 cursor-pointer p-0.5" value={hexOk(b.colors[k]) ? b.colors[k] : '#000000'} onChange={(e) => brand.set((d) => ({ ...d, colors: { ...d.colors, [k]: e.target.value } }))} />
                          <Input aria-label={`${k} colour hex`} value={b.colors[k]} onChange={(e) => brand.set((d) => ({ ...d, colors: { ...d.colors, [k]: e.target.value } }))} className="num" />
                        </div>
                      </FieldRow>
                    ))}
                  </div>
                  <div className="grid gap-4 md:grid-cols-2">
                    <FieldRow label="Heading font"><SimpleSelect value={b.heading_font} onChange={(v) => brand.set((d) => ({ ...d, heading_font: v }))} options={fonts} /></FieldRow>
                    <FieldRow label="Body font"><SimpleSelect value={b.body_font} onChange={(v) => brand.set((d) => ({ ...d, body_font: v }))} options={fonts} /></FieldRow>
                  </div>
                  <div className="rounded-md border p-4" style={{ background: hexOk(b.colors.background) ? b.colors.background : undefined, color: hexOk(b.colors.text) ? b.colors.text : undefined }}>
                    <p className="text-lg font-semibold" style={{ fontFamily: b.heading_font }}>Headline preview</p>
                    <p className="mt-1 text-sm" style={{ fontFamily: b.body_font }}>Body text preview in your brand fonts.</p>
                    <span className="mt-3 inline-block rounded-md px-3 py-1.5 text-sm" style={{ background: hexOk(b.colors.primary) ? b.colors.primary : undefined, color: hexOk(b.colors.background) ? b.colors.background : undefined }}>Shop now</span>
                    <span className="ml-2 text-sm font-medium" style={{ color: hexOk(b.colors.accent) ? b.colors.accent : undefined }}>Offer text</span>
                  </div>
                </SettingCard>

                <SettingCard title="Email header and footer" description="Saved as reusable blocks in the email designer. The unsubscribe link in the footer cannot be removed.">
                  <FieldRow label="Header text" htmlFor="eh"><Input id="eh" value={b.email_header} onChange={(e) => brand.set((d) => ({ ...d, email_header: e.target.value }))} /></FieldRow>
                  <FieldRow label="Footer text" htmlFor="ef"><Textarea id="ef" rows={2} value={b.email_footer} onChange={(e) => brand.set((d) => ({ ...d, email_footer: e.target.value }))} /></FieldRow>
                </SettingCard>
                <SaveBar form={brand} />
              </>
            )
          }}
        </GroupGate>
      </div>

      <div className="space-y-6">
        <GroupGate form={guide}>
          {(g) => {
            const pct = g.max_discount_percent
            return (
              <>
                <SettingCard title="AI brand guide" description="The AI assistant must follow this guide for every draft. It cannot invent discounts, prices or products.">
                  <div className="grid gap-4 md:grid-cols-2">
                    <FieldRow label="Tone of voice" htmlFor="ai-tone" hint="For example: warm, concise, a little playful."><Input id="ai-tone" value={g.tone} onChange={(e) => guide.set((d) => ({ ...d, tone: e.target.value }))} /></FieldRow>
                    <FieldRow label="Emoji policy" htmlFor="ai-emoji" hint="For example: max one per message."><Input id="ai-emoji" value={g.emoji_policy} onChange={(e) => guide.set((d) => ({ ...d, emoji_policy: e.target.value }))} /></FieldRow>
                  </div>
                  <ChipInput label="Words to use" values={g.use} onChange={(v) => guide.set((d) => ({ ...d, use: v }))} placeholder="Add a word or phrase and press Enter" />
                  <ChipInput label="Words to avoid" values={g.avoid} onChange={(v) => guide.set((d) => ({ ...d, avoid: v }))} placeholder="Add a word or phrase and press Enter" />
                  <FieldRow label="Discount limit for AI drafts (%)" htmlFor="ai-disc" hint="The AI will never propose a discount above this." error={!pct || pct > 90 ? 'Enter a value between 1 and 90' : undefined}>
                    <Input id="ai-disc" type="number" className="max-w-40" value={pct} onChange={(e) => guide.set((d) => ({ ...d, max_discount_percent: Number(e.target.value) }))} />
                  </FieldRow>
                  <FieldRow label="Extra guidance" htmlFor="guide"><Textarea id="guide" rows={4} value={g.guidance} onChange={(e) => guide.set((d) => ({ ...d, guidance: e.target.value }))} /></FieldRow>
                </SettingCard>
                <SaveBar form={guide} />
              </>
            )
          }}
        </GroupGate>
      </div>
    </div>
  )
}

interface ConsentValue { sources: Record<'checkout' | 'popup' | 'whatsapp' | 'outlet' | 'csv', boolean>; unsubscribe: { heading: string; message: string; stop_line: string } }
const sourceLabels: Record<keyof ConsentValue['sources'], string> = {
  checkout: 'Checkout checkbox', popup: 'Pop-up sign-up form', whatsapp: 'WhatsApp reply (YES / START)', outlet: 'Outlet sign-up (GTECH)', csv: 'CSV upload (with declared source)',
}

interface Suppressed { id: string; value: string; type: 'phone' | 'email'; reason: string; at: string }
const reasonLabel: Record<string, string> = { manual: 'Manual', hard_bounce: 'Hard bounce', complaint: 'Spam complaint', invalid_number: 'Invalid number', legal: 'Legal', upload: 'CSV upload', opt_out: 'Opted out' }
const showValue = (x: Suppressed) => (x.type === 'phone' ? x.value.replace(/^\+92(\d{3})(\d{7})$/, '+92 $1 $2') : x.value)

export function ConsentSection() {
  const form = useSettingsGroup<ConsentValue>('consent', { label: 'Consent settings', validate: (c) => (c.unsubscribe.heading.trim() && c.unsubscribe.message.trim() && c.unsubscribe.stop_line.trim() ? null : 'Heading, message and opt-out line should not be empty') })

  return (
    <div className="space-y-6">
      <GroupGate form={form}>
        {(c) => (
          <>
            <SettingCard title="Opt-in sources" description="Where customers can give consent. The source is stored with each opt-in, with date and time.">
              {(Object.keys(sourceLabels) as (keyof ConsentValue['sources'])[]).map((id) => (
                <div key={id} className="flex items-center gap-2">
                  <Checkbox id={`src-${id}`} checked={c.sources[id]} onCheckedChange={(on) => form.set((d) => ({ ...d, sources: { ...d.sources, [id]: !!on } }))} />
                  <Label htmlFor={`src-${id}`}>{sourceLabels[id]}</Label>
                </div>
              ))}
              <p className="text-xs text-muted-foreground">Marketing goes only to opted-in customers. Order updates go to every customer with an order.</p>
            </SettingCard>

            <SettingCard title="Unsubscribe wording" description="Shown on the unsubscribe page and added to marketing messages.">
              <FieldRow label="Page heading" htmlFor="un-head" error={!c.unsubscribe.heading.trim() ? 'Heading should not be empty' : undefined}><Input id="un-head" value={c.unsubscribe.heading} onChange={(e) => form.set((d) => ({ ...d, unsubscribe: { ...d.unsubscribe, heading: e.target.value } }))} /></FieldRow>
              <FieldRow label="Confirmation message" htmlFor="un-body"><Textarea id="un-body" rows={3} value={c.unsubscribe.message} onChange={(e) => form.set((d) => ({ ...d, unsubscribe: { ...d.unsubscribe, message: e.target.value } }))} /></FieldRow>
              <FieldRow label="SMS / WhatsApp opt-out line" htmlFor="un-sms" hint="Added automatically to marketing messages."><Input id="un-sms" value={c.unsubscribe.stop_line} onChange={(e) => form.set((d) => ({ ...d, unsubscribe: { ...d.unsubscribe, stop_line: e.target.value } }))} /></FieldRow>
              <div className="rounded-md border p-4">
                <p className="text-xs text-muted-foreground">Preview</p>
                <p className="mt-1 font-medium">{c.unsubscribe.heading}</p>
                <p className="mt-1 text-sm text-muted-foreground">{c.unsubscribe.message}</p>
              </div>
            </SettingCard>
            <SaveBar form={form} />
          </>
        )}
      </GroupGate>

      <SuppressionCard />
    </div>
  )
}

function SuppressionCard() {
  const [q, setQ] = useState('')
  const [entry, setEntry] = useState('')
  const [entryError, setEntryError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const list = useApiQuery<{ items: Suppressed[]; total: number }>(withQuery('/api/admin/settings/suppression', { q: q.trim() }))
  const items = list.data?.items ?? []

  async function addEntry() {
    const v = entry.trim()
    if (!v) { setEntryError('Enter a phone number or email'); return }
    setBusy(true)
    const r = await api.post('/api/admin/settings/suppression', { value: v })
    setBusy(false)
    if (!r.ok) { setEntryError(r.error); return }
    setEntry(''); setEntryError(undefined); list.reload()
    toast.success('Added to suppression list. Takes effect immediately.')
  }

  async function remove(x: Suppressed) {
    const r = await api.del(`/api/admin/settings/suppression/${x.id}`)
    if (!r.ok) { toast.error(r.error); return }
    list.reload(); toast('Removed from suppression list (logged)')
  }

  return (
    <SettingCard
      title="Suppression list"
      description="Numbers and emails that must never be messaged. Hard bounces and STOP replies are added automatically."
      action={<Button size="sm" variant="outline" nativeButton={false} render={<a href="/api/admin/settings/suppression/export" download />} onClick={() => toast.info('Export started. The export is logged.')}><Download /> Export CSV</Button>}
    >
      <div className="flex flex-wrap items-start gap-2">
        <div className="flex-1 space-y-1.5">
          <Input aria-label="Phone number or email to suppress" placeholder="03xx xxxxxxx or an email address" value={entry} onChange={(e) => { setEntry(e.target.value); setEntryError(undefined) }} onKeyDown={(e) => e.key === 'Enter' && void addEntry()} aria-invalid={!!entryError} />
          {entryError && <p role="alert" className="text-xs text-destructive">{entryError}</p>}
        </div>
        <Button disabled={busy} onClick={() => void addEntry()}><Plus /> Add to list</Button>
        <Input aria-label="Search suppression list" className="w-56 sm:ml-auto" placeholder="Search list" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {list.loading && !list.data ? (
        <div className="space-y-2" aria-busy="true"><Skeleton className="h-9 w-full" /><Skeleton className="h-9 w-full" /><Skeleton className="h-9 w-full" /></div>
      ) : list.error && !list.data ? (
        <ErrorState title="Could not load the suppression list" description={list.error} onRetry={list.reload} />
      ) : (
        <>
          <Table>
            <TableHeader><TableRow><TableHead>Contact</TableHead><TableHead>Type</TableHead><TableHead>Reason</TableHead><TableHead>Added</TableHead><TableHead className="w-10"><span className="sr-only">Actions</span></TableHead></TableRow></TableHeader>
            <TableBody>
              {items.map((x) => (
                <TableRow key={x.id}>
                  <TableCell className="font-medium">{showValue(x)}</TableCell>
                  <TableCell><Badge variant="outline" className="capitalize">{x.type}</Badge></TableCell>
                  <TableCell>{reasonLabel[x.reason] ?? x.reason}</TableCell>
                  <TableCell className="tabular-nums">{x.at.slice(0, 10)}</TableCell>
                  <TableCell><Button variant="ghost" size="icon-sm" aria-label={`Remove ${showValue(x)} from suppression list`} onClick={() => void remove(x)}><Trash2 /></Button></TableCell>
                </TableRow>
              ))}
              {items.length === 0 && <TableRow className="hover:bg-transparent"><TableCell colSpan={5}><EmptyState title={q ? 'No matching entries' : 'The suppression list is empty'} description={q ? 'Check the spelling or clear the search.' : 'Add a phone number or email above to stop all messages to it.'} action={q ? <Button variant="outline" onClick={() => setQ('')}>Clear search</Button> : undefined} /></TableCell></TableRow>}
            </TableBody>
          </Table>
          <p className="text-xs text-muted-foreground">{fmtNum(list.data?.total ?? 0)} contacts are suppressed in total. Customer data export and deletion requests are logged.</p>
        </>
      )}
    </SettingCard>
  )
}
