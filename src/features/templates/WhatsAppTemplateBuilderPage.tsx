"use client"

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { AlertTriangle, ArrowLeft, Check, CheckCircle2, ExternalLink, FileText, Phone, Play, Plus, Reply, Save, Send, ShieldCheck, Trash2, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/app/page-header'
import { PhoneMockup } from '@/components/app/phone-mockup'
import { SectionCard } from '@/components/app/section-card'
import { StatusBadge } from '@/components/app/status-badge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Textarea } from '@/components/ui/textarea'
import { fmtNum, fmtRs, templates } from '@/data/mock'
import { customers, customerVars, defaultTestNumbers, extraTemplates, WA_REJECTION } from './data'
import { EditorContext, type Upload } from './email/context'
import { ImagePicker } from './email/ImagePicker'
import { useDraft, useHistory } from './history'
import { uid } from './merge'
import { DraftWarning, SaveStatus, hasUrdu } from './chrome'
import { Field, SegField, SelectField, clockNow, readDataUrl } from './ui'
import { checkWa, estCost, fillWa, VAR_FIELDS, varsOf, waForTemplate, type HeaderType, type WaButton, type WaTemplate } from './whatsapp/model'

export default function WhatsAppTemplateBuilderPage() {
  const { id } = useParams<{ id: string }>()
  return <Builder key={id} id={id} />
}

const RISK_STYLE = { high: 'destructive', medium: 'outline', low: 'secondary' } as const

function Builder({ id }: { id: string }) {
  const h = useHistory<WaTemplate>(() => waForTemplate(id))
  const t = h.state
  const [loaded, setLoaded] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [uploads, setUploads] = useState<Upload[]>([])
  const [profile, setProfile] = useState('c1')
  const [submitOpen, setSubmitOpen] = useState(false)
  const [testOpen, setTestOpen] = useState(false)
  const [numbers, setNumbers] = useState<string[]>(defaultTestNumbers)
  const [picked, setPicked] = useState<string[]>([defaultTestNumbers[0]])
  const [newNum, setNewNum] = useState('')
  const [reviewing, setReviewing] = useState(false)
  const bodyRef = useRef<HTMLTextAreaElement>(null)

  const set = (patch: Partial<WaTemplate>, key?: string) => h.set((d) => ({ ...d, ...patch }), key)
  const setHeader = (patch: Partial<WaTemplate['header']>) => set({ header: { ...t.header, ...patch } }, 'header:' + Object.keys(patch)[0])

  useEffect(() => {
    try {
      const raw = localStorage.getItem(`engage:wa:${id}`)
      if (raw) h.reset(JSON.parse(raw) as WaTemplate)
      else if (WA_REJECTION[id]) h.reset({ ...waForTemplate(id), rejectionReason: WA_REJECTION[id] })
      const n = localStorage.getItem('engage:wa-test-numbers')
      if (n) setNumbers(JSON.parse(n))
    } catch { setLoadFailed(true) }
    setLoaded(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])
  const lastSaved = useDraft(loaded, `engage:wa:${id}`, () => ({
    value: t,
    tpl: id.startsWith('new') ? { id, name: t.name, channel: 'whatsapp', folder: 'Campaigns', language: t.language, preview: t.body, updatedAt: '2026-12-20' } : undefined,
  }), [t])

  const vars = useMemo(() => varsOf(t), [t])
  const check = useMemo(() => checkWa(t), [t])
  const values = useMemo(() => customerVars(customers.find((c) => c.id === profile) ?? null), [profile])
  const locked = t.status === 'pending' || t.status === 'approved'
  const baseName = [...templates, ...extraTemplates].find((x) => x.id === id)?.name ?? 'New WhatsApp template'
  const rtl = t.language === 'Urdu' || hasUrdu(t.body)
  const editable = t.status !== 'pending'

  const insertVar = () => {
    const n = (vars.length ? Math.max(...vars.map(Number)) : 0) + 1
    const el = bodyRef.current
    const pos = el?.selectionStart ?? t.body.length
    const end = el?.selectionEnd ?? pos
    set({ body: `${t.body.slice(0, pos)}{{${n}}}${t.body.slice(end)}`, vars: { ...t.vars, [n]: t.vars[n] ?? { field: n === 1 ? 'first_name' : 'discount_code', fallback: '' } } }, 'body')
    toast(`Added variable {{${n}}}. Map it below.`)
  }
  const ensureMap = (body: string) => {
    const next = { ...t.vars }
    for (const m of body.matchAll(/\{\{(\d+)\}\}/g)) if (!next[m[1]]) next[m[1]] = { field: '', fallback: '' }
    return next
  }
  const setMap = (n: string, patch: Partial<{ field: string; fallback: string }>) => set({ vars: { ...t.vars, [n]: { ...(t.vars[n] ?? { field: '', fallback: '' }), ...patch } } }, `map:${n}`)
  const updateBtn = (bid: string, patch: Partial<WaButton>) => set({ buttons: t.buttons.map((b) => (b.id === bid ? { ...b, ...patch } : b)) }, `btn:${bid}`)
  const addBtn = (type: WaButton['type']) => {
    if (t.buttons.length >= 3) { toast.error('A template can have up to 3 buttons'); return }
    set({ buttons: [...t.buttons, { id: uid('b'), type, label: type === 'quick' ? 'Yes' : type === 'link' ? 'Visit website' : 'Call us', value: type === 'link' ? 'https://mendeez.com' : type === 'call' ? '+923001234567' : '' }] })
  }
  const addUpload = (file: File) => {
    readDataUrl(file, (url) => { setUploads((u) => [{ id: uid('u'), name: file.name, url }, ...u]); setHeader({ url, filename: file.name }) })
  }

  const submit = () => {
    const errors = check.findings.filter((f) => f.level === 'high')
    if (errors.length) { toast.error(`Fix ${errors.length} problem${errors.length > 1 ? 's' : ''} before submitting`, { description: errors[0].title }); setSubmitOpen(false); return }
    set({ status: 'pending', rejectionReason: undefined, submittedAt: '2026-12-20 ' + clockNow().slice(0, 5) })
    setSubmitOpen(false)
    toast.success('Submitted to Meta for approval', { description: 'Reviews usually take a few minutes up to 24 hours. The status updates here.' })
  }
  const simulateReview = () => {
    setReviewing(true)
    setTimeout(() => {
      setReviewing(false)
      if (check.risk === 'high') {
        set({ status: 'rejected', rejectionReason: `Rejected by Meta: ${check.findings.find((f) => f.level === 'high')?.detail ?? 'the content does not meet the WhatsApp template policy.'}` })
        toast.error('Meta rejected this template')
      } else { set({ status: 'approved', rejectionReason: undefined }); toast.success('Meta approved this template') }
    }, 1200)
  }
  const sendTest = () => {
    if (!picked.length) { toast.error('Pick at least one number'); return }
    toast.success(`Test sent to ${picked.length} WhatsApp number${picked.length > 1 ? 's' : ''}`, { description: 'Variables are filled from the selected profile. Test messages are not counted in reports.' })
    setTestOpen(false)
  }
  const addNumber = () => {
    const n = newNum.trim()
    if (!/^\+?\d[\d\s]{8,}$/.test(n)) { toast.error('Enter a valid phone number with country code'); return }
    const next = Array.from(new Set([...numbers, n]))
    setNumbers(next); setPicked([...picked, n]); setNewNum('')
    try { localStorage.setItem('engage:wa-test-numbers', JSON.stringify(next)) } catch { /* ignore */ }
  }

  const cost = estCost(t.category, 9700)
  const headerPreview = (() => {
    const hd = t.header
    if (hd.type === 'text') return <div className="px-2.5 pt-2 text-sm font-semibold">{fillWa(hd.text, t, values)}</div>
    if (hd.type === 'image') return hd.url ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={hd.url} alt="" className="aspect-video w-full rounded-t-lg object-cover" /> : <div className="aspect-video w-full rounded-t-lg bg-muted" />
    if (hd.type === 'video') return <div className="relative flex aspect-video w-full items-center justify-center rounded-t-lg bg-muted"><Play className="size-8 text-muted-foreground" aria-label="Video" /></div>
    if (hd.type === 'document') return <div className="m-1.5 flex items-center gap-2 rounded-md bg-muted p-2 text-xs"><FileText className="size-5" /> {hd.filename || 'document.pdf'}</div>
    return null
  })()

  return (
    <EditorContext.Provider value={{ uploads, addUpload, savedTimers: [], saveTimer: () => {} }}>
      <PageHeader
        title={id.startsWith('new') ? 'New WhatsApp template' : baseName}
        description="Build a Meta-approved WhatsApp message template with variables, media and buttons."
        actions={
          <>
            <StatusBadge status={t.status} />
            <SaveStatus at={lastSaved} />
            <Link href="/templates" className={buttonVariants({ variant: 'outline' })}><ArrowLeft /> Templates</Link>
            <Button variant="outline" onClick={() => setTestOpen(true)}><Send /> Test send</Button>
            <Button disabled={t.status === 'pending' || t.status === 'approved'} onClick={() => { setSubmitOpen(true) }}><ShieldCheck /> Submit for approval</Button>
          </>
        }
      />
      {loadFailed && <DraftWarning what="WhatsApp template" />}
      {locked && <Alert className="mb-4"><Check /><AlertTitle>{t.status === 'pending' ? 'Waiting for Meta review' : 'Approved by Meta'}</AlertTitle><AlertDescription>{t.status === 'pending' ? 'This template is locked while Meta reviews it.' : 'Approved templates can be used in campaigns. Editing and re-submitting creates a new review.'}{t.status === 'approved' && <Button size="xs" variant="outline" className="ml-3" onClick={() => set({ status: 'draft' })}>Edit and re-submit</Button>}</AlertDescription></Alert>}
      {t.status === 'rejected' && <Alert variant="destructive" className="mb-4"><XCircle /><AlertTitle>Rejected by Meta</AlertTitle><AlertDescription>{t.rejectionReason ?? 'No reason was given.'} Fix the issues below and submit again.</AlertDescription></Alert>}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
        <fieldset disabled={!editable || t.status === 'approved'} className="min-w-0 space-y-4 disabled:opacity-90">
          <SectionCard title="Basics" description="Name, category and language cannot be changed after approval." contentClassName="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Template name" hint="Lowercase letters, numbers and underscores only."><Input value={t.name} onChange={(e) => set({ name: e.target.value.toLowerCase().replace(/\s+/g, '_') }, 'name')} /></Field>
                <Field label="Language"><SelectField value={t.language} onChange={(v) => set({ language: v as WaTemplate['language'] })} options={[{ value: 'English', label: 'English' }, { value: 'Urdu', label: 'Urdu' }]} /></Field>
              </div>
              <Field label="Category">
                <RadioGroup value={t.category} onValueChange={(v) => v && set({ category: v as WaTemplate['category'] })} className="grid-cols-2">
                  {([['marketing', 'Marketing', 'Promotions, offers, launches, reminders to buy'], ['utility', 'Utility', 'Order confirmations, shipping and account updates']] as const).map(([v, l, d]) => (
                    <label key={v} className="flex cursor-pointer items-start gap-2 rounded-lg border p-3 has-[[data-checked]]:border-primary">
                      <RadioGroupItem value={v} />
                      <span><span className="block text-sm font-medium">{l}</span><span className="text-xs text-muted-foreground">{d}</span></span>
                    </label>
                  ))}
                </RadioGroup>
              </Field>
          </SectionCard>

          <SectionCard title="Header" description="Optional. Text, image, video or document." contentClassName="space-y-3">
              <SegField aria-label="Header type" value={t.header.type} onChange={(v) => setHeader({ type: v as HeaderType })} options={[{ value: 'none', label: 'None' }, { value: 'text', label: 'Text' }, { value: 'image', label: 'Image' }, { value: 'video', label: 'Video' }, { value: 'document', label: 'Document' }]} />
              {t.header.type === 'text' && <Field label="Header text" hint={`${t.header.text.length}/60. One variable is allowed.`}><Input maxLength={80} value={t.header.text} onChange={(e) => { setHeader({ text: e.target.value }); set({ vars: ensureMap(`${e.target.value} ${t.body}`) }) }} /></Field>}
              {t.header.type === 'image' && <Field label="Sample image"><ImagePicker value={t.header.url} onChange={(u) => setHeader({ url: u })} /></Field>}
              {(t.header.type === 'video' || t.header.type === 'document') && (
                <Field label={t.header.type === 'video' ? 'Sample video (MP4)' : 'Sample document (PDF)'} hint="Meta needs a sample to review.">
                  <Input type="file" accept={t.header.type === 'video' ? 'video/mp4' : 'application/pdf'} onChange={(e) => { const f = e.target.files?.[0]; if (f) setHeader({ filename: f.name, url: '' }) }} />
                  {t.header.filename && <Badge variant="secondary" className="mt-1">{t.header.filename}</Badge>}
                </Field>
              )}
          </SectionCard>

          <SectionCard title="Body" description={<>Use *bold*, _italic_ and variables like {'{{1}}'}.</>} contentClassName="space-y-2">
              <Textarea ref={bodyRef} aria-label="Message body" rows={6} dir={rtl ? 'rtl' : 'ltr'} lang={rtl ? 'ur' : undefined} className={rtl ? 'urdu' : undefined} value={t.body} onChange={(e) => set({ body: e.target.value, vars: ensureMap(`${t.header.text} ${e.target.value}`) }, 'body')} />
              <div className="flex items-center justify-between">
                <Button type="button" variant="outline" size="sm" onClick={insertVar}><Plus /> Add variable</Button>
                <span className={`text-xs tabular-nums ${t.body.length > 1024 ? 'text-destructive' : 'text-muted-foreground'}`}>{t.body.length}/1024</span>
              </div>
          </SectionCard>

          <SectionCard title="Footer" description="Optional short line, for example an opt-out note.">
            <Field label="Footer text" hint={<span className="tabular-nums">{`${t.footer.length}/60`}</span>}><Input maxLength={80} value={t.footer} onChange={(e) => set({ footer: e.target.value }, 'footer')} /></Field>
          </SectionCard>

          <SectionCard title="Buttons" description="Up to 3. Quick replies, a website link or a call button." contentClassName="space-y-3">
              {t.buttons.map((b) => (
                <div key={b.id} className="flex flex-wrap items-end gap-2 border-b pb-3">
                  <Field label="Type" className="w-36"><SelectField value={b.type} onChange={(v) => updateBtn(b.id, { type: v as WaButton['type'], value: v === 'link' ? 'https://' : v === 'call' ? '+92' : '' })} options={[{ value: 'quick', label: 'Quick reply' }, { value: 'link', label: 'Website link' }, { value: 'call', label: 'Call' }]} /></Field>
                  <Field label="Label" className="min-w-32 flex-1"><Input maxLength={25} value={b.label} onChange={(e) => updateBtn(b.id, { label: e.target.value })} /></Field>
                  {b.type !== 'quick' && <Field label={b.type === 'link' ? 'URL' : 'Phone number'} className="min-w-44 flex-[2]"><Input value={b.value} onChange={(e) => updateBtn(b.id, { value: e.target.value })} /></Field>}
                  <Button type="button" variant="ghost" size="icon" aria-label={`Remove button ${b.label}`} onClick={() => set({ buttons: t.buttons.filter((x) => x.id !== b.id) })}><Trash2 /></Button>
                </div>
              ))}
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => addBtn('quick')}><Reply /> Quick reply</Button>
                <Button type="button" variant="outline" size="sm" onClick={() => addBtn('link')}><ExternalLink /> Website link</Button>
                <Button type="button" variant="outline" size="sm" onClick={() => addBtn('call')}><Phone /> Call</Button>
              </div>
          </SectionCard>

          <SectionCard title="Variable mapping" description="Map each variable to a profile or order field, with a fallback used when the field is empty." contentClassName="space-y-3">
              {vars.length === 0 && <p className="text-sm text-muted-foreground">No variables yet. Choose Add variable in the body.</p>}
              {vars.map((n) => (
                <div key={n} className="grid items-end gap-2 sm:grid-cols-[60px_1fr_1fr]">
                  <Badge variant="outline" className="h-9 justify-center font-mono tabular-nums">{`{{${n}}}`}</Badge>
                  <Field label="Maps to"><SelectField placeholder="Choose a field" value={t.vars[n]?.field ?? ''} onChange={(v) => setMap(n, { field: v })} options={VAR_FIELDS} /></Field>
                  <Field label="Fallback value"><Input placeholder="e.g. there" value={t.vars[n]?.fallback ?? ''} onChange={(e) => setMap(n, { fallback: e.target.value })} /></Field>
                </div>
              ))}
          </SectionCard>
        </fieldset>

        <div className="space-y-4 xl:sticky xl:top-4 xl:self-start">
          <SectionCard title="Phone preview" description="Variables are filled from a customer profile." contentClassName="space-y-3">
              <SelectField aria-label="Preview as customer" size="sm" value={profile} onChange={setProfile} options={customers.map((c) => ({ value: c.id, label: c.name }))} />
              <PhoneMockup channel="whatsapp" title="Mendeez" bubble={false} className="h-[28rem] w-72">
                <div className="max-w-[92%] overflow-hidden rounded-lg rounded-tl-sm border bg-card" dir={rtl ? 'rtl' : 'ltr'} lang={rtl ? 'ur' : undefined}>
                  {headerPreview}
                  <div className={`px-2.5 py-2 text-sm whitespace-pre-wrap ${rtl ? 'urdu' : ''}`}>{fillWa(t.body, t, values) || <span className="text-muted-foreground">Your message appears here</span>}</div>
                  {t.footer && <div className="px-2.5 pb-1 text-xs text-muted-foreground">{fillWa(t.footer, t, values)}</div>}
                  <div className="px-2.5 pb-1.5 text-right text-xs text-muted-foreground tabular-nums">10:42</div>
                  {t.buttons.map((b) => (
                    <div key={b.id} className="flex items-center justify-center gap-1.5 border-t py-2 text-sm font-medium text-primary">
                      {b.type === 'link' ? <ExternalLink className="size-3.5" aria-hidden /> : b.type === 'call' ? <Phone className="size-3.5" aria-hidden /> : <Reply className="size-3.5" aria-hidden />}{b.label || 'Button'}
                    </div>
                  ))}
                </div>
              </PhoneMockup>
              <p className="border-t pt-3 text-xs text-muted-foreground tabular-nums">
                Estimated cost for {fmtNum(9700)} recipients: <span className="font-medium text-foreground">{fmtRs(cost.total)}</span> ({fmtRs(cost.per)} per {t.category} message, {fmtNum(9700)} reachable customers).
              </p>
          </SectionCard>

          <SectionCard title="Rejection check" description="Warns when a draft is likely to be rejected by Meta, before you submit." contentClassName="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm">Rejection risk</span>
                <Badge variant={RISK_STYLE[check.risk]} className="capitalize">{check.risk}</Badge>
              </div>
              {check.findings.length === 0 ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground"><CheckCircle2 className="size-4" /> Looks good. Nothing likely to be rejected.</div>
              ) : (
                <ul className="divide-y">
                  {check.findings.map((f) => (
                    <li key={f.id} className="flex gap-2 py-2 text-xs first:pt-0">
                      {f.level === 'high' ? <XCircle className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-label="High risk" /> : <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" aria-label="Warning" />}
                      <span><span className="block font-medium">{f.title}</span><span className="text-muted-foreground">{f.detail}</span></span>
                    </li>
                  ))}
                </ul>
              )}
              {check.findings.some((f) => f.id === 'promo') && <Button size="sm" variant="outline" onClick={() => set({ category: 'marketing' })}>Switch to Marketing</Button>}
          </SectionCard>

          <SectionCard title="Approval status" contentClassName="space-y-3 text-sm">
              <div className="flex items-center justify-between"><span className="text-muted-foreground">Status</span><StatusBadge status={t.status} /></div>
              {t.submittedAt && <div className="flex items-center justify-between"><span className="text-muted-foreground">Submitted</span><span className="tabular-nums">{t.submittedAt}</span></div>}
              {t.status === 'rejected' && t.rejectionReason && <p className="rounded-md bg-muted p-2 text-xs">{t.rejectionReason}</p>}
              {t.status === 'pending' && <Button size="sm" variant="outline" disabled={reviewing} onClick={simulateReview}>{reviewing ? 'Meta is reviewing...' : 'Simulate Meta decision (demo)'}</Button>}
              {t.status === 'draft' && <p className="text-xs text-muted-foreground">Draft. Submit it to Meta from the button above. Only approved templates can be used in campaigns.</p>}
              <Button size="sm" variant="ghost" onClick={() => { try { localStorage.setItem(`engage:wa:${id}`, JSON.stringify(t)); toast.success('Draft saved') } catch { /* ignore */ } }}><Save /> Save draft</Button>
          </SectionCard>
        </div>
      </div>

      <Dialog open={submitOpen} onOpenChange={setSubmitOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Submit to Meta for approval</DialogTitle><DialogDescription>{check.findings.filter((f) => f.level === 'high').length ? 'There are problems that Meta is likely to reject. You can still go back and fix them.' : 'Your template passed the pre-check. Meta usually replies within minutes to 24 hours.'}</DialogDescription></DialogHeader>
          <div className="space-y-1 text-sm">
            <div className="flex justify-between"><span className="text-muted-foreground">Name</span><span className="font-mono">{t.name}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Category</span><span className="capitalize">{t.category}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Language</span><span>{t.language}</span></div>
            <div className="flex justify-between"><span className="text-muted-foreground">Rejection risk</span><span className="capitalize">{check.risk}</span></div>
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setSubmitOpen(false)}>Cancel</Button><Button onClick={submit}>Submit</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={testOpen} onOpenChange={setTestOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Send a test on WhatsApp</DialogTitle><DialogDescription>Sent to your own numbers with variables filled from {customers.find((c) => c.id === profile)?.name}.</DialogDescription></DialogHeader>
          {t.status !== 'approved' && <Alert><AlertTriangle /><AlertTitle>Not approved yet</AlertTitle><AlertDescription>Meta only delivers approved templates. This test is simulated until the template is approved.</AlertDescription></Alert>}
          <div className="space-y-1.5">
            {numbers.map((n) => (
              <label key={n} className="flex items-center gap-2 text-sm"><Checkbox checked={picked.includes(n)} onCheckedChange={(c) => setPicked(c ? [...picked, n] : picked.filter((x) => x !== n))} /> <span className="tabular-nums">{n}</span></label>
            ))}
          </div>
          <div className="flex gap-2"><Input aria-label="Add a phone number" placeholder="+92 3xx xxxxxxx" value={newNum} onChange={(e) => setNewNum(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addNumber() } }} /><Button variant="outline" onClick={addNumber}><Plus /> Add</Button></div>
          <DialogFooter><Button onClick={sendTest}><Send /> Send test to {picked.length}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </EditorContext.Provider>
  )
}

