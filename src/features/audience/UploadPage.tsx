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
import { fmtNum } from '@/data/mock'
import type { Channel } from '@/data/types'
import { downloadCsv } from '@/lib/csv'
import { isEmail, normalizePhone, readTable } from './lib'
import { getPool, phoneDigits } from './pool'
import { uploadStore, useUploads } from './store'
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

const SAMPLE = [
  ['Full Name', 'Mobile', 'Email Address', 'City', 'Shirt Size', 'Birthday'],
  ['Ayesha Khan', '0300 1234567', 'ayesha@example.com', 'Lahore', 'M', '1993-01-08'],
  ['Hamid Raza', '0312-5550101', 'hamid.raza@example.com', 'Karachi', 'L', '1990-06-21'],
  ['Mehwish Ali', '+92 333 4445566', '', 'Islamabad', 'S', '1998-11-02'],
  ['Hamid Raza', '03125550101', 'hamid.raza@example.com', 'Karachi', 'L', '1990-06-21'],
  ['Tariq Mahmood', '0300123', 'tariq@example.com', 'Multan', 'XL', ''],
  ['Noreen Akhtar', '92 345 7778899', 'noreen.akhtar@example', 'Faisalabad', 'M', '1995-03-14'],
  ['Sidra Waheed', '0321 9998877', 'sidra.w@example.com', 'Lahore', 'M', 'not a date'],
  ['Bilal Ahmed', '+92 321 7654321', 'bilal.a@example.com', 'Karachi', 'L', ''],
  ['Rabia Saleem', '', 'rabia.s@example.com', 'Peshawar', 'S', '1999-09-09'],
  ['Kashif Nadeem', '0346 1112233', 'kashif.n@example.com', 'Sialkot', 'XL', '1988-12-30'],
]

interface RowResult { row: string[]; line: number; status: 'new' | 'updated' | 'skipped' | 'duplicate' | 'error'; error?: string }

export default function UploadPage() {
  const history = useUploads()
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
  const emailCol = Object.entries(mapping).find(([, v]) => v === 'email')?.[0]
  const birthdayCol = Object.entries(mapping).find(([, v]) => v === 'birthday')?.[0]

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

  const existing = useMemo(() => {
    const phones = new Set<string>(), emails = new Set<string>()
    for (const c of getPool()) { phones.add(phoneDigits(c.phone)); if (c.email) emails.add(c.email.toLowerCase()) }
    return { phones, emails }
  }, [])

  const results: RowResult[] = useMemo(() => {
    if (!file || phoneCol === undefined) return []
    const seen = new Set<string>()
    return data.map((row, i) => {
      const line = i + 2
      const raw = (row[Number(phoneCol)] ?? '').trim()
      const phone = normalizePhone(raw)
      const email = emailCol !== undefined ? (row[Number(emailCol)] ?? '').trim() : ''
      if (!raw) return { row, line, status: 'error', error: 'Phone number is missing' }
      if (!phone) return { row, line, status: 'error', error: `Invalid phone number “${raw}” (expected +92 3xx xxxxxxx)` }
      if (email && !isEmail(email)) return { row, line, status: 'error', error: `Invalid email “${email}”` }
      if (birthdayCol !== undefined) {
        const b = (row[Number(birthdayCol)] ?? '').trim()
        if (b && Number.isNaN(Date.parse(b))) return { row, line, status: 'error', error: `Invalid birthday “${b}”` }
      }
      const key = phoneDigits(phone)
      if (seen.has(key)) return { row, line, status: 'duplicate', error: 'Same phone number appears earlier in this file' }
      seen.add(key)
      const exists = existing.phones.has(key) || (email !== '' && existing.emails.has(email.toLowerCase()))
      return { row, line, status: exists ? (existingMode === 'update' ? 'updated' : 'skipped') : 'new' }
    })
  }, [file, data, phoneCol, emailCol, birthdayCol, existing, existingMode])

  const count = (s: RowResult['status']) => results.filter((r) => r.status === s).length
  const sum = { total: results.length, created: count('new'), updated: count('updated'), skipped: count('skipped'), duplicates: count('duplicate'), errors: count('error') }
  const problemRows = results.filter((r) => r.status === 'error' || r.status === 'duplicate')

  const downloadErrors = () => {
    downloadCsv(`error_rows_${(file?.name ?? 'upload').replace(/\.\w+$/, '')}.csv`, [[...headers, 'line', 'problem'], ...problemRows.map((r) => [...r.row, r.line, r.error ?? ''])])
    toast.success(`Downloaded ${problemRows.length} error rows`)
  }
  const downloadSample = () => downloadCsv('mendeez_customer_upload_sample.csv', SAMPLE)

  const canImport = !!file && mappingIssues.length === 0 && sum.created + sum.updated > 0 && importing === null && source.trim() !== ''
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)
  useEffect(() => () => { if (timer.current) clearInterval(timer.current) }, [])

  const doImport = () => {
    if (!file) return
    setImporting(0)
    let p = 0
    timer.current = setInterval(() => {
      p += 20
      setImporting(Math.min(p, 100))
      if (p >= 100) {
        if (timer.current) clearInterval(timer.current)
        uploadStore.set((l) => [{
          id: `u${l.length + 6}`, file: file.name, by: 'Sameer', at: `2026-12-20 ${new Date().toTimeString().slice(0, 5)}`, rows: sum.total,
          created: sum.created, updated: sum.updated, skipped: sum.skipped + sum.duplicates, errors: sum.errors, source: source.trim(),
          status: sum.errors || sum.duplicates ? 'completed with errors' : 'completed',
        }, ...l])
        toast.success(`Preview only: ${fmtNum(sum.created + sum.updated)} customers would be imported`, { description: `${fmtNum(sum.created)} new, ${fmtNum(sum.updated)} updated, ${fmtNum(sum.errors)} rows had errors. No profiles were changed.` })
        setImporting(null)
        reset()
      }
    }, 260)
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
        actions={<Button variant="outline" onClick={downloadSample}><Download />Download sample CSV</Button>}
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
                <Button variant="outline" onClick={() => applyFile('sample_customers.csv', SAMPLE)}>Try with sample data</Button>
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
                      <span><span className="font-medium">Update them</span><span className="block text-muted-foreground">Fill in the fields from this file. Existing values are overwritten when the file has a value.</span></span>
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

            <div id="step-review" className="scroll-mt-4"><SectionCard title="4. Review before importing" description={phoneCol === undefined ? 'Map the Phone column to see the summary.' : `${fmtNum(sum.total)} rows checked.`}>
              <div className="space-y-4">
                {phoneCol !== undefined && (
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
                  <Button onClick={doImport} disabled={!canImport}>Import {fmtNum(sum.created + sum.updated)} customers</Button>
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
              {history.length === 0 && (
                <TableRow><TableCell colSpan={9}><EmptyState icon={FileSpreadsheet} title="No uploads yet" description="Imports you run appear here with their results." action={<Button variant="outline" onClick={() => inputRef.current?.click()}>Choose file</Button>} /></TableCell></TableRow>
              )}
              {history.map((h) => (
                <TableRow key={h.id}>
                  <TableCell><p className="font-medium">{h.file}</p><p className="text-xs text-muted-foreground">{h.source}</p></TableCell>
                  <TableCell>{h.by}</TableCell>
                  <TableCell className="text-muted-foreground tabular-nums">{h.at}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtNum(h.rows)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtNum(h.created)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtNum(h.updated)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtNum(h.skipped)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtNum(h.errors)}</TableCell>
                  <TableCell><Badge variant={h.status === 'completed' ? 'success' : 'warning'}>{h.status === 'completed' ? 'Completed' : 'Completed with errors'}</Badge></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </SectionCard>
      </div>
    </div>
  )
}
