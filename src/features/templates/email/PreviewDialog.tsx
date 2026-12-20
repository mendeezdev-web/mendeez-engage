"use client"

import { useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, Monitor, Plus, Send, Smartphone, Trash2, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Bidi } from '../chrome'
import { customers, customerVars, sampleVars } from '../data'
import { FROM_DOMAIN } from './model'
import { fillTags, isValidEmail } from '../merge'
import { Field, SegField, SelectField } from '../ui'
import { auditDoc } from './audit'
import type { EmailDoc } from './model'
import { byteSize, renderEmailHtml } from './render'

export function PreviewDialog({ doc, open, onOpenChange, testList, setTestList }: { doc: EmailDoc; open: boolean; onOpenChange: (o: boolean) => void; testList: string[]; setTestList: (l: string[]) => void }) {
  const [device, setDevice] = useState('desktop')
  const [view, setView] = useState('email')
  const [profile, setProfile] = useState('sample')
  const [custom, setCustom] = useState<Record<string, string>>({ name: 'Zara Sheikh', city: 'Karachi', order_number: 'MD-20001', discount_code: 'ZARA15' })
  const [checked, setChecked] = useState<string[]>([testList[0]].filter(Boolean))
  const [extra, setExtra] = useState('')
  const [sent, setSent] = useState<{ to: string[]; subject: string }[]>([])

  const vars = useMemo(() => {
    if (profile === 'sample') return sampleVars
    if (profile === 'custom') return { ...sampleVars, ...custom, first_name: (custom.name ?? '').split(' ')[0] }
    return customerVars(customers.find((c) => c.id === profile) ?? null)
  }, [profile, custom])

  const subject = fillTags(doc.sender.subject, vars).text
  const preheader = fillTags(doc.sender.preheader, vars).text
  const html = useMemo(() => renderEmailHtml(doc, { vars, utm: true, subject }), [doc, vars, subject])
  const issues = useMemo(() => auditDoc(doc, vars), [doc, vars])
  const kb = (byteSize(html) / 1024).toFixed(1)
  const errors = issues.filter((i) => i.severity === 'error').length

  const addExtra = () => {
    const parts = extra.split(/[\s,;]+/).filter(Boolean)
    const bad = parts.filter((x) => !isValidEmail(x))
    if (!parts.length) return
    if (bad.length) { toast.error(`Not a valid email: ${bad.join(', ')}`); return }
    setChecked((c) => Array.from(new Set([...c, ...parts])))
    setExtra('')
  }
  const saveToList = (addr: string) => {
    if (testList.includes(addr)) return
    setTestList([...testList, addr])
    toast.success(`${addr} saved to your test list`)
  }
  const send = () => {
    if (!checked.length) { toast.error('Add at least one email address'); return }
    const tsubject = `[TEST] ${subject || '(no subject)'}`
    setSent((s) => [{ to: checked, subject: tsubject }, ...s])
    toast.success(`Test sent to ${checked.length} address${checked.length > 1 ? 'es' : ''}`, { description: `${tsubject}. Test sends are not counted in campaign reports.` })
  }
  const all = Array.from(new Set([...testList, ...checked]))

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="grid h-[88vh] max-w-[calc(100%-2rem)] grid-rows-[auto_1fr] gap-3 sm:max-w-6xl">
        <DialogHeader>
          <DialogTitle>Preview and test</DialogTitle>
          <DialogDescription>See the email as the customer will, check it, and send a test.</DialogDescription>
        </DialogHeader>
        <div className="grid min-h-0 gap-4 lg:grid-cols-[1fr_340px]">
          <div className="flex min-h-0 flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Tabs value={view} onValueChange={(v) => v && setView(v)}><TabsList><TabsTrigger value="email">Email</TabsTrigger><TabsTrigger value="inbox">Inbox</TabsTrigger></TabsList></Tabs>
              <SegField aria-label="Preview width" value={device} onChange={setDevice} options={[{ value: 'desktop', label: <><Monitor /> Desktop</> }, { value: 'mobile', label: <><Smartphone /> Mobile</> }]} />
              <div className="ml-auto w-56">
                <SelectField aria-label="Fill personalisation with" size="sm" value={profile} onChange={setProfile} options={[{ value: 'sample', label: 'Sample values' }, { value: 'custom', label: 'Enter my own values' }, ...customers.map((c) => ({ value: c.id, label: `Profile: ${c.name}` }))]} />
              </div>
            </div>
            {profile === 'custom' && (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {(['name', 'city', 'order_number', 'discount_code'] as const).map((k) => <Input key={k} aria-label={k} placeholder={k} value={custom[k] ?? ''} onChange={(e) => setCustom({ ...custom, [k]: e.target.value })} />)}
              </div>
            )}
            <div className="min-h-0 flex-1 overflow-auto rounded-lg bg-muted p-4">
              {view === 'email' ? (
                <div className="mx-auto flex h-full min-h-[480px] flex-col overflow-hidden rounded-md border bg-background" style={{ width: device === 'mobile' ? 375 : '100%', maxWidth: '100%' }}>
                  <dl className="shrink-0 space-y-0.5 border-b bg-card px-4 py-3 text-sm">
                    <div className="flex gap-2"><dt className="w-14 shrink-0 text-muted-foreground">From</dt><dd className="min-w-0 truncate"><Bidi>{doc.sender.fromName || 'Mendeez'}</Bidi> <span className="text-muted-foreground">&lt;{doc.sender.fromLocal || 'hello'}@{FROM_DOMAIN}&gt;</span></dd></div>
                    <div className="flex gap-2"><dt className="w-14 shrink-0 text-muted-foreground">Subject</dt><dd className="min-w-0 truncate font-medium"><Bidi>{subject || '(no subject)'}</Bidi></dd></div>
                  </dl>
                  <iframe title="Email preview" sandbox="" srcDoc={html} className="block min-h-0 w-full flex-1 border-0 bg-background" />
                </div>
              ) : (
                <div className="mx-auto space-y-3" style={{ maxWidth: device === 'mobile' ? 375 : 640 }}>
                  <p className="text-xs text-muted-foreground">How the subject line and pre-header appear in the inbox.</p>
                  <div className="overflow-hidden rounded-lg border bg-background">
                    {[{ from: 'Your bank', subj: 'Your statement is ready', pre: 'View your December statement online', dim: true }, { from: doc.sender.fromName || 'Mendeez', subj: subject || '(no subject)', pre: preheader || '(no pre-header: the first line of the email will show)', dim: false }, { from: 'Courier', subj: 'Out for delivery', pre: 'Your parcel arrives today', dim: true }].map((m, i) => (
                      <div key={i} className={`border-b px-4 py-3 last:border-0 ${m.dim ? 'text-muted-foreground' : 'bg-accent'}`}>
                        <div className="truncate text-sm font-semibold"><Bidi>{m.from}</Bidi></div><div className="truncate text-sm"><Bidi>{m.subj}</Bidi></div><div className="truncate text-xs text-muted-foreground"><Bidi>{m.pre}</Bidi></div>
                      </div>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground tabular-nums">Subject length {subject.length}, pre-header length {preheader.length}</p>
                </div>
              )}
            </div>
          </div>

          <ScrollArea className="min-h-0 rounded-lg border">
            <div className="space-y-4 p-3">
              <div>
                <div className="mb-2 flex items-center justify-between"><h3 className="text-sm font-medium">Before you send</h3><Badge variant={errors ? 'destructive' : 'secondary'} className="tabular-nums">{issues.length} issue{issues.length === 1 ? '' : 's'}</Badge></div>
                <div>
                  {issues.length === 0 && <div className="flex items-center gap-2 text-sm text-muted-foreground"><CheckCircle2 className="size-4" aria-hidden /> <span className="tabular-nums">No problems found. Size {kb} KB.</span></div>}
                  <ul className="divide-y">
                    {issues.map((i) => (
                      <li key={i.id} className="flex gap-2 py-2 text-xs">
                        {i.severity === 'error' ? <XCircle className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-label="Error" /> : <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" aria-label="Warning" />}
                        <span><span className="block font-medium">{i.title}</span><span className="text-muted-foreground">{i.detail}</span></span>
                      </li>
                    ))}
                  </ul>
                  {issues.length > 0 && <div className="pt-1 text-xs text-muted-foreground tabular-nums">Email size {kb} KB</div>}
                </div>
              </div>
              <Separator />
              <div className="space-y-3">
                <h3 className="text-sm font-medium">Send a test</h3>
                <p className="text-xs text-muted-foreground">Sent exactly as customers receive it. The subject starts with [TEST] and test sends are not counted in reports.</p>
                <Field label="Saved test addresses">
                  <div className="space-y-1">
                    {all.map((a) => (
                      <div key={a} className="flex items-center gap-2 text-sm">
                        <Checkbox aria-label={`Send to ${a}`} checked={checked.includes(a)} onCheckedChange={(on) => setChecked(on ? [...checked, a] : checked.filter((x) => x !== a))} />
                        <span className="flex-1 truncate">{a}</span>
                        {testList.includes(a) ? <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${a} from list`} onClick={() => { setTestList(testList.filter((x) => x !== a)); setChecked(checked.filter((x) => x !== a)) }}><Trash2 /></Button>
                          : <Button type="button" variant="ghost" size="xs" onClick={() => saveToList(a)}>Save</Button>}
                      </div>
                    ))}
                  </div>
                </Field>
                <Field label="Add addresses (separate with commas)">
                  <div className="flex gap-1.5"><Input aria-label="Email addresses to add" placeholder="name@example.com" value={extra} onChange={(e) => setExtra(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addExtra() } }} /><Button type="button" variant="outline" size="icon" aria-label="Add address" onClick={addExtra}><Plus /></Button></div>
                </Field>
                <div className="rounded-md bg-muted p-2 text-xs"><span className="text-muted-foreground">Subject: </span>[TEST] {subject || '(no subject)'}</div>
                <Button type="button" className="w-full" onClick={send} disabled={!checked.length}><Send /> Send test to <span className="tabular-nums">{checked.length || 0}</span></Button>
                {sent.length > 0 && (
                  <div className="space-y-1 text-xs text-muted-foreground">
                    {sent.map((s, i) => <div key={i}>Sent to {s.to.join(', ')}</div>)}
                  </div>
                )}
              </div>
            </div>
          </ScrollArea>
        </div>
      </DialogContent>
    </Dialog>
  )
}
