"use client"

import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Download, FileSpreadsheet, Upload, X } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/app/page-header'
import { EmptyState } from '@/components/app/empty-state'
import { ErrorState } from '@/components/app/error-state'
import { Field } from '@/components/app/field'
import { SectionCard } from '@/components/app/section-card'
import { Stepper } from '@/components/app/stepper'
import { channelMeta } from '@/components/app/channel'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { fmtNum } from '@/lib/format'
import type { Channel } from '@/data/types'
import { downloadCsv } from '@/lib/csv'
import { api, useApiQuery } from '@/lib/api-client'
import type { ImportSummary, UploadPreview, UploadRecord } from '@/server/admin/audience-types'
import { fmtDateTime, readTable } from './lib'
import { SimpleSelect } from '@/components/app/simple-select'

const TARGETS = [
  { value: 'skip', label: "Don't import" },
  { value: 'name', label: 'Name' },
  { value: 'phone', label: 'Phone (required)' },
  { value: 'email', label: 'Email' },
  { value: 'city', label: 'City' },
  { value: 'gender', label: 'Gender' },
  { value: 'language', label: 'Preferred language' },
  { value: 'birthday', label: 'Birthday' },
  { value: 'signupDate', label: 'Signup date' },
  { value: 'custom:Preferred size', label: 'Custom: Preferred size' },
  { value: 'custom:Referral source', label: 'Custom: Referral source' },
  { value: 'new', label: 'Create new custom field' },
]
const GUESS: [RegExp, string][] = [
  [/phone|mobile|whatsapp|cell|contact|number/i, 'phone'], [/e-?mail/i, 'email'], [/name/i, 'name'], [/city|town/i, 'city'],
  [/gender|sex/i, 'gender'], [/lang/i, 'language'], [/birth|dob/i, 'birthday'], [/sign.?up|joined|created/i, 'signupDate'], [/size/i, 'custom:Preferred size'],
]
const CHANNELS: Channel[] = ['whatsapp', 'sms', 'email', 'push']

// Header-only template: shows the column names the importer recognises. Contains no customer rows.
const TEMPLATE = [['Full Name', 'Mobile', 'Email Address', 'City', 'Preferred Size', 'Birthday']]

const CHUNK = 25
const MAX_ROWS = 20_000

/** The browser's column choice -> the server's profile field name. */
function targetOf(value: string, newName: string): string {
  if (value === 'skip') return 'ignore'
  if (value === 'signupDate') return 'signup_at'
  if (value === 'new') return `custom.${newName.trim().replace(/\./g, ' ')}`
  if (value.startsWith('custom:')) return `custom.${value.slice(7)}`
  return value
}

interface ProblemRow { row: string[]; line: number; status: 'duplicate' | 'error'; error?: string }

export default function UploadPage() {
  const history = useApiQuery<{ uploads: UploadRecord[] }>('/api/admin/profiles/uploads')
  const inputRef = useRef<HTMLInputElement>(null)
  const [file, setFile] = useState<{ name: string; rows: string[][] } | null>(null)
  const [loading, setLoading] = useState(false)
  const [drag, setDrag] = useState(false)
  const [mapping, setMapping] = useState<Record<number, string>>({})
  const [newNames, setNewNames] = useState<Record<number, string>>({})
  const [existingMode, setExistingMode] = useState<'update' | 'skip'>('update')
  const [consent, setConsent] = useState<Record<Channel, boolean>>({ whatsapp: false, sms: false, email: false, push: false, popup: false })
  const [source, setSource] = useState('')
  const [importing, setImporting] = useState<number | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [prev, setPrev] = useState<{ state: 'idle' | 'loading' | 'ok' | 'error'; data?: UploadPreview; error?: string }>({ state: 'idle' })
  const [prevTick, setPrevTick] = useState(0)
  const [importIssues, setImportIssues] = useState<Array<{ line: number; error: string }>>([])

  const headers = file?.rows[0] ?? []
  const data = useMemo(() => file?.rows.slice(1) ?? [], [file])

  const load = async (f: File) => {
    setLoading(true)
    setLoadError(null)
    try {
      const rows = await readTable(f)
      if (rows.length < 2) throw new Error('The file has no data rows. It needs a header row and at least one customer.')
      applyFile(f.name, rows)
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'The file could not be read. It may be damaged or in an unsupported format.')
    } finally { setLoading(false) }
  }
  const applyFile = (name: string, rows: string[][]) => {
    setFile({ name, rows })
    const used = new Set<string>()
    const m: Record<number, string> = {}
    const nn: Record<number, string> = {}
    rows[0].forEach((h, i) => {
      const g = GUESS.find(([re]) => re.test(h))?.[1]
      if (g && !used.has(g)) { m[i] = g; used.add(g) }
      else { m[i] = 'new'; nn[i] = h.trim() }
    })
    setMapping(m)
    setNewNames(nn)
    setSource(`CSV upload: ${name}`)
    toast.success(`Loaded ${name}`, { description: `${fmtNum(rows.length - 1)} rows, ${rows[0].length} columns` })
  }
  const reset = () => { setFile(null); setMapping({}); setNewNames({}); if (inputRef.current) inputRef.current.value = '' }

  const phoneCol = Object.entries(mapping).find(([, v]) => v === 'phone')?.[0]
  
  const mappingIssues = useMemo(() => {
    const issues: string[] = []
    if (!file) return issues
    const seen = new Map<string, number>()
    Object.entries(mapping).forEach(([, v]) => { if (v !== 'skip' && v !== 'new') seen.set(v, (seen.get(v) ?? 0) + 1) })
    for (const [k, n] of seen) if (n > 1) issues.push(`“${TARGETS.find((t) => t.value === k)?.label ?? k}” is mapped to ${n} columns. Map each field once.`)
    if (phoneCol === undefined) issues.push('Map one column to Phone. Customers are matched by phone number first.')
    const customNames = Object.entries(mapping).filter(([, v]) => v === 'new').map(([i]) => (newNames[Number(i)] ?? '').trim())
    if (customNames.some((n) => !n)) issues.push('Give every new custom field a name, or choose “Don’t import”.')
    if (new Set(customNames.map((n) => n.toLowerCase())).size !== customNames.length) issues.push('New custom field names must be unique.')
    return issues
  }, [file, mapping, newNames, phoneCol])

  // rows as objects keyed by (unique) column heading, and the mapping in the server's terms
  const payload = useMemo(() => {
    if (!file || mappingIssues.length > 0 || phoneCol === undefined) return null
    const seen = new Map<string, number>()
    const keys = headers.map((h, i) => {
      const base = (h || `Column ${i + 1}`).slice(0, 190)
      const n = (seen.get(base) ?? 0) + 1
      seen.set(base, n)
      return n === 1 ? base : `${base} (${n})`
    })
    const rows = data.map((r) => Object.fromEntries(keys.map((k, i) => [k, String(r[i] ?? '').slice(0, 500)])))
    const serverMapping = Object.fromEntries(keys.map((k, i) => [k, targetOf(mapping[i] ?? 'skip', newNames[i] ?? '')]))
    return { rows, mapping: serverMapping }
  }, [file, headers, data, mappingIssues, phoneCol, mapping, newNames])

  // the server classifies every row (new / updated / skipped / duplicate / error) without writing anything
  useEffect(() => {
    if (!payload) { setPrev({ state: 'idle' }); return }
    if (payload.rows.length > MAX_ROWS) { setPrev({ state: 'error', error: `This file has ${fmtNum(payload.rows.length)} rows. Split it into files of up to ${fmtNum(MAX_ROWS)} rows.` }); return }
    let live = true
    setPrev({ state: 'loading' })
    const t = setTimeout(() => {
      void api.post<UploadPreview>('/api/admin/profiles/import/preview', { rows: payload.rows, mapping: payload.mapping, existing: existingMode }).then((r) => {
        if (live) setPrev(r.ok ? { state: 'ok', data: r.data } : { state: 'error', error: r.error })
      })
    }, 500)
    return () => { live = false; clearTimeout(t) }
  }, [payload, existingMode, prevTick])

  const summary: ImportSummary = prev.data?.summary ?? { new: 0, updated: 0, skipped: 0, duplicates: 0, errors: 0 }
  const sum = { total: data.length, created: summary.new, updated: summary.updated, skipped: summary.skipped, duplicates: summary.duplicates, errors: summary.errors }
  const problemRows: ProblemRow[] = (prev.data?.lines ?? []).filter((l) => l.status === 'error' || l.status === 'duplicate').map((l) => ({ row: data[l.line - 2] ?? [], line: l.line, status: l.status as 'error' | 'duplicate', error: l.error }))

  const downloadErrors = () => {
    downloadCsv(`error_rows_${(file?.name ?? 'upload').replace(/\.\w+$/, '')}.csv`, [[...headers, 'line', 'problem'], ...problemRows.map((r) => [...r.row, r.line, r.error ?? ''])])
    toast.success(`Downloaded ${problemRows.length} error rows`)
  }
  const downloadSample = () => downloadCsv('mendeez_customer_upload_template.csv', TEMPLATE)

  const previewOk = prev.state === 'ok'
  const canImport = !!file && previewOk && mappingIssues.length === 0 && sum.created + sum.updated > 0 && importing === null && source.trim() !== ''

  // the file goes up in small chunks: each request imports CHUNK rows, so none of them runs for long
  const doImport = async () => {
    if (!file || !payload || !prev.data) return
    const todo = prev.data.lines.filter((l) => l.status === 'new' || l.status === 'updated')
    const cons = { whatsapp: consent.whatsapp, sms: consent.sms, email: consent.email, push: consent.push, popup: consent.popup }
    let uploadId: string | undefined
    const totals = { new: 0, updated: 0, skipped: 0, errors: 0 }
    const issues: Array<{ line: number; error: string }> = []
    setImportIssues([])
    setImporting(0)
    for (let i = 0; i < todo.length; i += CHUNK) {
      const part = todo.slice(i, i + CHUNK)
      const last = i + CHUNK >= todo.length
      const r = await api.post<{ uploadId: string; summary: ImportSummary; errors: Array<{ line: number; error: string }> }>('/api/admin/profiles/import', {
        rows: part.map((l) => payload.rows[l.line - 2]), lines: part.map((l) => l.line), mapping: payload.mapping, existing: existingMode,
        fileName: file.name, source: source.trim(), consent: cons, last, ...(uploadId ? { uploadId } : { initial: { total: data.length, skipped: sum.skipped, duplicates: sum.duplicates, errors: sum.errors } }),
      })
      if (!r.ok) {
        toast.error(`Import stopped after ${fmtNum(totals.new + totals.updated)} customers: ${r.error}`)
        setImporting(null)
        history.reload()
        return
      }
      uploadId = r.data.uploadId
      totals.new += r.data.summary.new; totals.updated += r.data.summary.updated; totals.skipped += r.data.summary.skipped; totals.errors += r.data.summary.errors
      issues.push(...r.data.errors)
      setImporting(Math.round(Math.min(i + CHUNK, todo.length) / todo.length * 100))
    }
    setImporting(null)
    toast.success(`Imported ${fmtNum(totals.new + totals.updated)} customers`, { description: `${fmtNum(totals.new)} new, ${fmtNum(totals.updated)} updated${sum.errors + sum.duplicates + totals.errors ? `, ${fmtNum(sum.errors + sum.duplicates + totals.errors)} rows were not imported` : ''}.` })
    history.reload()
    reset()
    setImportIssues(issues)
  }

  const optedChannels = CHANNELS.filter((c) => consent[c])

  const mappingOk = !!file && mappingIssues.length === 0
  const consentOk = mappingOk && source.trim() !== ''
  const step = !file ? 0 : !mappingOk ? 1 : !consentOk ? 2 : 3
  const jump = (i: number) => document.getElementById(['step-file', 'step-map', 'step-existing', 'step-review'][i])?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })

  return (
    <div>
      <PageHeader
        title="Upload customer data"
        description="Import lists from events, outlets or old systems. Customers are matched by phone number first, then email."
        actions={<Button variant="outline" onClick={downloadSample}><Download />Download CSV template</Button>}
      />

      <Stepper
        label="Import steps"
        current={step}
        onSelect={jump}
        steps={[
          { label: 'Choose file', done: !!file },
          { label: 'Map columns', done: mappingOk, disabled: !file },
          { label: 'Existing customers and consent', done: consentOk, disabled: !file },
          { label: 'Review and import', disabled: !file },
        ]}
      />

      {importIssues.length > 0 && (
        <Alert variant="destructive" className="mb-6">
          <AlertTriangle />
          <AlertTitle>{fmtNum(importIssues.length)} row{importIssues.length === 1 ? '' : 's'} could not be imported</AlertTitle>
          <AlertDescription>
            <ul className="list-inside list-disc">{importIssues.slice(0, 5).map((e) => <li key={e.line}>Line {e.line}: {e.error}</li>)}</ul>
            {importIssues.length > 5 && <p>and {fmtNum(importIssues.length - 5)} more.</p>}
            <Button variant="outline" size="sm" className="mt-2" onClick={() => downloadCsv('import_errors.csv', [['line', 'problem'], ...importIssues.map((e) => [e.line, e.error])])}><Download />Download list</Button>
          </AlertDescription>
        </Alert>
      )}

      <div className="space-y-6">
        <div id="step-file" className="scroll-mt-4"><SectionCard title="1. Choose a file" description="CSV or Excel (.xlsx). The first row must be the column headings.">
          {loading ? (
            <div className="space-y-2" aria-busy="true"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-24 w-full" /></div>
          ) : loadError ? (
            <ErrorState title="Could not read this file" description={loadError} onRetry={() => { setLoadError(null); inputRef.current?.click() }} retryLabel="Try again" />
          ) : file ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-4">
              <div className="flex items-center gap-3">
                <FileSpreadsheet className="size-6 text-muted-foreground" aria-hidden />
                <div>
                  <p className="font-medium">{file.name}</p>
                  <p className="text-sm text-muted-foreground tabular-nums">{fmtNum(data.length)} rows · {headers.length} columns</p>
                </div>
              </div>
              <Button variant="outline" onClick={reset}><X />Remove file</Button>
            </div>
          ) : (
            <div
              onDragOver={(e) => { e.preventDefault(); setDrag(true) }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) void load(f) }}
              className={`flex flex-col items-center justify-center gap-3 rounded-md border border-dashed p-10 text-center transition-colors ${drag ? 'border-primary bg-accent' : ''}`}
            >
              <Upload className="size-6 text-muted-foreground" aria-hidden />
              <div>
                <p className="font-medium">Drag a file here, or choose one</p>
                <p className="text-sm text-muted-foreground">.csv or .xlsx, any size your browser can open</p>
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                <Button onClick={() => inputRef.current?.click()}>Choose file</Button>
              </div>
            </div>
          )}
          <Input ref={inputRef} type="file" accept=".csv,.xlsx,.xls,text/csv" className="sr-only" tabIndex={-1} aria-label="Customer file (CSV or Excel)" onChange={(e) => { const f = e.target.files?.[0]; if (f) void load(f); e.target.value = '' }} />
        </SectionCard></div>

        {file && (
          <>
            <div id="step-map" className="scroll-mt-4"><SectionCard title="2. Map columns to profile fields" description="Map each column to a profile field, or create a new custom field from it. We guessed from the headings.">
              <div className="space-y-4">
                <Table>
                  <TableHeader><TableRow><TableHead>Column in file</TableHead><TableHead>Sample values</TableHead><TableHead className="w-80">Maps to</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {headers.map((h, i) => (
                      <TableRow key={i}>
                        <TableCell className="font-medium">{h || `Column ${i + 1}`}</TableCell>
                        <TableCell className="max-w-64 truncate text-muted-foreground">{data.slice(0, 3).map((r) => r[i]).filter(Boolean).join(' · ') || '—'}</TableCell>
                        <TableCell>
                          <div className="space-y-2">
                            <SimpleSelect aria-label={`Maps to, for column ${h || i + 1}`} value={mapping[i] ?? 'skip'} onChange={(v) => { setMapping((m) => ({ ...m, [i]: v })); if (v === 'new') setNewNames((n) => ({ ...n, [i]: n[i] ?? h.trim() })) }} options={TARGETS} />
                            {mapping[i] === 'new' && <Input aria-label={`New custom field name for column ${h || i + 1}`} placeholder="New custom field name" value={newNames[i] ?? ''} onChange={(e) => setNewNames((n) => ({ ...n, [i]: e.target.value }))} />}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                {mappingIssues.length > 0 && (
                  <Alert variant="destructive">
                    <AlertTriangle />
                    <AlertTitle>Fix the mapping to continue</AlertTitle>
                    <AlertDescription><ul className="list-inside list-disc">{mappingIssues.map((m) => <li key={m}>{m}</li>)}</ul></AlertDescription>
                  </Alert>
                )}
              </div>
            </SectionCard></div>

            <div id="step-existing" className="scroll-mt-4"><SectionCard title="3. Existing customers and consent" description="Choose what happens to customers who are already in the platform, and record their consent.">
              <div className="grid gap-6 lg:grid-cols-2 lg:gap-0 lg:divide-x">
                <section className="space-y-3 lg:pr-6" aria-labelledby="existing-h">
                  <h3 id="existing-h">Customers who already exist</h3>
                  <p className="text-xs text-muted-foreground">Matched by phone number, then email.</p>
                  <RadioGroup value={existingMode} onValueChange={(v) => setExistingMode(v as 'update' | 'skip')}>
                    <label className="flex cursor-pointer items-start gap-3 rounded-md border p-3 text-sm transition-colors hover:bg-muted has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50 has-[[data-checked]]:border-primary">
                      <RadioGroupItem value="update" className="mt-0.5" />
                      <span><span className="font-medium">Update them</span><span className="block text-muted-foreground">Fill in blank fields from this file. Values a customer already has are kept, and an earlier opt-out is never reversed.</span></span>
                    </label>
                    <label className="flex cursor-pointer items-start gap-3 rounded-md border p-3 text-sm transition-colors hover:bg-muted has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50 has-[[data-checked]]:border-primary">
                      <RadioGroupItem value="skip" className="mt-0.5" />
                      <span><span className="font-medium">Skip them</span><span className="block text-muted-foreground">Only add customers who are not in the platform yet.</span></span>
                    </label>
                  </RadioGroup>
                </section>

                <section className="space-y-3 lg:pl-6" aria-labelledby="consent-h">
                  <h3 id="consent-h">Consent for these contacts</h3>
                  <p className="text-xs text-muted-foreground">Set the opt-in status per channel and record where it came from.</p>
                  <div className="divide-y rounded-md border">
                    {CHANNELS.map((c) => {
                      const Icon = channelMeta[c].icon
                      return (
                        <div key={c} className="flex min-h-11 items-center justify-between px-3 text-sm">
                          <span className="flex items-center gap-2"><Icon className="size-4 text-muted-foreground" aria-hidden />{channelMeta[c].label}</span>
                          <span className="flex items-center gap-2 text-muted-foreground">{consent[c] ? 'Opted in' : 'Not opted in'}<Switch checked={consent[c]} onCheckedChange={(v) => setConsent((s) => ({ ...s, [c]: v }))} aria-label={`${channelMeta[c].label} opt-in`} /></span>
                        </div>
                      )
                    })}
                  </div>
                  <Field label="Source" error={source.trim() === '' ? 'Record where these contacts opted in.' : undefined}>
                    <Input value={source} onChange={(e) => setSource(e.target.value)} placeholder="e.g. Eid outlet sign-up sheet" aria-invalid={source.trim() === ''} />
                  </Field>
                </section>
              </div>
            </SectionCard></div>

            <div id="step-review" className="scroll-mt-4"><SectionCard title="4. Review before importing" description={phoneCol === undefined ? 'Map the Phone column to see the summary.' : prev.state === 'ok' ? `${fmtNum(sum.total)} rows checked.` : 'Checking the rows…'}>
              <div className="space-y-4">
                {phoneCol !== undefined && prev.state === 'error' && <ErrorState title="Could not check the file" description={prev.error} onRetry={() => setPrevTick((t) => t + 1)} />}
                {phoneCol !== undefined && (prev.state === 'loading' || prev.state === 'idle') && <div className="space-y-2" aria-busy="true"><p className="text-sm text-muted-foreground">Checking {fmtNum(data.length)} rows against your customers…</p><Skeleton className="h-16 w-full" /></div>}
                {phoneCol !== undefined && prev.state === 'ok' && (
                  <>
                    <dl className="grid grid-cols-2 gap-y-4 sm:grid-cols-3 xl:grid-cols-5 xl:divide-x">
                      {([
                        ['New customers', sum.created, 'Will be created', false],
                        ['Updated', sum.updated, 'Existing customers', false],
                        ['Skipped', sum.skipped, 'Existing, left as they are', false],
                        ['Duplicates in file', sum.duplicates, 'Same phone twice', sum.duplicates > 0],
                        ['Rows with errors', sum.errors, 'Not imported', sum.errors > 0],
                      ] as const).map(([label, n, hint, bad]) => (
                        <div key={label} className="xl:px-4 xl:first:pl-0">
                          <dt className="text-xs text-muted-foreground">{label}</dt>
                          <dd className={`mt-1 text-2xl leading-tight font-semibold tabular-nums ${bad ? 'text-destructive' : ''}`}>{fmtNum(n)}</dd>
                          <dd className="mt-1 text-xs text-muted-foreground">{hint}</dd>
                        </div>
                      ))}
                    </dl>

                    {problemRows.length > 0 && (
                      <div className="space-y-2 border-t pt-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3>Rows that will not be imported</h3>
                          <Button variant="outline" size="sm" onClick={downloadErrors}><Download />Download error rows</Button>
                        </div>
                        <Table>
                          <TableHeader><TableRow><TableHead className="w-16">Line</TableHead><TableHead>Row</TableHead><TableHead>Problem</TableHead></TableRow></TableHeader>
                          <TableBody>
                            {problemRows.slice(0, 6).map((r) => (
                              <TableRow key={r.line}>
                                <TableCell className="tabular-nums">{r.line}</TableCell>
                                <TableCell className="max-w-64 truncate text-muted-foreground">{r.row.join(', ')}</TableCell>
                                <TableCell><Badge variant={r.status === 'error' ? 'destructive' : 'warning'}>{r.error}</Badge></TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                        {problemRows.length > 6 && <p className="text-xs text-muted-foreground tabular-nums">Showing 6 of {fmtNum(problemRows.length)}. The download has all of them.</p>}
                      </div>
                    )}

                    <p className="max-w-prose text-sm text-muted-foreground">
                      {optedChannels.length ? `Imported contacts will be marked opted in on ${optedChannels.map((c) => channelMeta[c].label).join(', ')}` : 'Imported contacts will not be opted in on any channel, so they cannot be messaged'}
                      {source.trim() && ` (source: ${source.trim()}).`}
                    </p>
                  </>
                )}

                {importing !== null && (
                  <div className="space-y-1.5">
                    <p className="text-sm text-muted-foreground tabular-nums">Importing {fmtNum(sum.created + sum.updated)} customers…</p>
                    <Progress value={importing} aria-label="Import progress" />
                  </div>
                )}
                <div className="flex justify-end gap-2 border-t pt-4">
                  <Button variant="outline" onClick={reset} disabled={importing !== null}>Cancel</Button>
                  <Button onClick={() => void doImport()} disabled={!canImport}>Import {fmtNum(sum.created + sum.updated)} customers</Button>
                </div>
              </div>
            </SectionCard></div>
          </>
        )}

        <SectionCard flush title="Upload history" description="Every import, who ran it and what happened.">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>File</TableHead><TableHead>Uploaded by</TableHead><TableHead>When</TableHead>
                <TableHead className="text-right">Rows</TableHead><TableHead className="text-right">New</TableHead><TableHead className="text-right">Updated</TableHead>
                <TableHead className="text-right">Skipped</TableHead><TableHead className="text-right">Errors</TableHead><TableHead>Result</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {history.loading && !history.data && <TableRow><TableCell colSpan={9}><Skeleton className="h-8 w-full" /></TableCell></TableRow>}
              {history.error && !history.data && <TableRow><TableCell colSpan={9}><ErrorState title="Could not load the upload history" description={history.error} onRetry={history.reload} /></TableCell></TableRow>}
              {history.data && history.data.uploads.length === 0 && (
                <TableRow><TableCell colSpan={9}><EmptyState icon={FileSpreadsheet} title="No uploads yet" description="Imports you run appear here with their results." action={<Button variant="outline" onClick={() => inputRef.current?.click()}>Choose file</Button>} /></TableCell></TableRow>
              )}
              {history.data?.uploads.map((h) => (
                <TableRow key={h.id}>
                  <TableCell><p className="font-medium">{h.file}</p><p className="text-xs text-muted-foreground">{h.source}</p></TableCell>
                  <TableCell>{h.by}</TableCell>
                  <TableCell className="text-muted-foreground tabular-nums">{fmtDateTime(h.at)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtNum(h.rows)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtNum(h.created)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtNum(h.updated)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtNum(h.skipped)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtNum(h.errors)}</TableCell>
                  <TableCell><Badge variant={h.status === 'completed' ? 'success' : h.status === 'failed' ? 'destructive' : 'warning'}>{h.status === 'completed' ? 'Completed' : h.status === 'completed with errors' ? 'Completed with errors' : h.status === 'failed' ? 'Failed' : 'Importing'}</Badge></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </SectionCard>
      </div>
    </div>
  )
}
