"use client"

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { ArrowDown, ArrowUp, BookmarkPlus, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { AnimatedBarChart, FunnelBars } from '@/components/app/charts'
import { EmptyState } from '@/components/app/empty-state'
import { Field } from '@/components/app/field'
import { FilterBar } from '@/components/app/filter-bar'
import { PageHeader } from '@/components/app/page-header'
import { StatCard } from '@/components/app/stat-card'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { events } from '@/data/collections'
import { fmtNum } from '@/lib/format'
import { buckets, computeFunnel, formatDuration, rangeWindow, segmentOptions } from './data'
import { ChartCard, DateRangeFilter, defaultRange, ExportButton, NoData, pct, ReportBoundary, ReportSkeleton, useReportReady, type Range } from './shared'
import { SimpleSelect } from '@/components/app/simple-select'

const eventOptions = events.map((e) => ({ value: e.name, label: e.name }))

interface Saved {
  id: string
  name: string
  steps: string[]
}
/** Ready-made funnel definitions. They are starting points, not results. */
const initialSaved: Saved[] = [
  { id: 'f1', name: 'Browse to purchase', steps: ['Product Viewed', 'Added to Cart', 'Checkout Started', 'Complete Order'] },
  { id: 'f2', name: 'Sign-up to first order', steps: ['Signed Up', 'Product Viewed', 'Complete Order'] },
  { id: 'f3', name: 'Search to cart', steps: ['Searched', 'Product Viewed', 'Added to Cart'] },
]

export default function FunnelAnalyticsPage() {
  return (
    <ReportBoundary title="Funnel analytics" description="Build a funnel from any events and see the drop-off between each step">
      <FunnelAnalytics />
    </ReportBoundary>
  )
}

function FunnelAnalytics() {
  const ready = useReportReady()
  const [range, setRange] = useState<Range>(defaultRange)
  const [steps, setSteps] = useState<string[]>(initialSaved[0].steps)
  const [segment, setSegment] = useState('all')
  const [windowDays, setWindowDays] = useState('7')
  const [breakdown, setBreakdown] = useState<'none' | 'segment' | 'date'>('none')
  const [saved, setSaved] = useState<Saved[]>(initialSaved)
  const [activeId, setActiveId] = useState<string | null>('f1')

  const seg = segmentOptions.find((s) => s.id === segment) ?? segmentOptions[0]
  const win = Number(windowDays)
  const w = useMemo(() => rangeWindow(range.days, range.endAgo), [range.days, range.endAgo])
  const funnel = useMemo(() => computeFunnel(steps, seg.id, w.from, w.to, win), [steps, seg.id, w, win])

  const first = funnel[0]
  const last = funnel[funnel.length - 1]
  const hasFunnel = !!first && first.count > 0
  const overall = hasFunnel ? (last.count / first.count) * 100 : NaN
  const worst = hasFunnel ? funnel.slice(1).reduce<(typeof funnel)[number] | null>((m, s) => (!m || s.dropPct > m.dropPct ? s : m), null) : null
  const rateOf = (f: { count: number }[]) => (f.length > 0 && f[0].count > 0 ? (f[f.length - 1].count / f[0].count) * 100 : 0)

  const bySegment = useMemo(
    () => segmentOptions.map((s) => ({ ...s, steps: computeFunnel(steps, s.id, w.from, w.to, win) })),
    [steps, w, win],
  )
  const byDate = useMemo(() => {
    const bs = buckets(Math.max(range.days, 28), range.endAgo).slice(-8)
    return bs.map((b) => {
      const f = computeFunnel(steps, seg.id, b.from, b.to, win)
      return { label: `Week of ${b.label}`, start: f[0]?.count ?? 0, end: f[f.length - 1]?.count ?? 0, rate: rateOf(f) }
    })
  }, [steps, seg.id, range.days, range.endAgo, win])

  const setStep = (i: number, v: string) => {
    setSteps((s) => s.map((x, idx) => (idx === i ? v : x)))
    setActiveId(null)
  }
  const move = (i: number, dir: -1 | 1) => {
    setSteps((s) => {
      const j = i + dir
      if (j < 0 || j >= s.length) return s
      const c = [...s]
      ;[c[i], c[j]] = [c[j], c[i]]
      return c
    })
    setActiveId(null)
  }
  const remove = (i: number) => {
    if (steps.length <= 2) return toast.error('A funnel needs at least 2 steps.')
    setSteps((s) => s.filter((_, idx) => idx !== i))
    setActiveId(null)
  }
  const add = () => {
    if (steps.length >= 8) return toast.error('A funnel can have up to 8 steps.')
    const next = events.find((e) => !steps.includes(e.name))?.name ?? events[0].name
    setSteps((s) => [...s, next])
    setActiveId(null)
  }
  const load = (f: Saved) => {
    setSteps(f.steps)
    setActiveId(f.id)
  }
  const dupes = steps.some((s, i) => steps.indexOf(s) !== i)

  const exportRows = () => [
    ['Step', 'Event', 'Users', '% of first step', '% of previous step', 'Dropped', 'Drop-off %'],
    ...funnel.map((s, i) => [i + 1, s.event, s.count, s.pctOfFirst.toFixed(1), s.pctOfPrev.toFixed(1), s.dropped, s.dropPct.toFixed(1)]),
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="Funnel analytics"
        description={`Build a funnel from any events and see the drop-off between each step · ${range.label}`}
        actions={<ExportButton filename="funnel.csv" rows={exportRows} />}
      />
      <FilterBar>
        <DateRangeFilter value={range} onChange={setRange} />
      </FilterBar>

      <div className="grid gap-6 xl:grid-cols-[380px_1fr]">
        <div className="space-y-6">
          <ChartCard title="Funnel builder" description="Order the events a customer should do, in sequence">
            <div className="space-y-3">
              {steps.map((s, i) => (
                <div key={i} className="flex items-center gap-2">
                  <span className="w-5 shrink-0 text-right text-sm text-muted-foreground tabular-nums" aria-hidden>{i + 1}</span>
                  <SimpleSelect aria-label={`Step ${i + 1} event`} className="min-w-0 flex-1" value={s} onChange={(v) => setStep(i, v)} options={eventOptions} />
                  <Button variant="ghost" size="icon" aria-label={`Move step ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp /></Button>
                  <Button variant="ghost" size="icon" aria-label={`Move step ${i + 1} down`} disabled={i === steps.length - 1} onClick={() => move(i, 1)}><ArrowDown /></Button>
                  <Button variant="ghost" size="icon" aria-label={`Remove step ${i + 1}`} onClick={() => remove(i)}><Trash2 /></Button>
                </div>
              ))}
              {dupes && <p className="text-xs text-muted-foreground">The same event appears more than once. It is counted again at each step.</p>}
              <Button variant="outline" className="w-full" onClick={add}><Plus /> Add step</Button>
            </div>
            <div className="mt-5 space-y-3 border-t pt-4">
              <Field label="Segment">
                <SimpleSelect aria-label="Segment" className="w-full" value={segment} onChange={setSegment} options={segmentOptions.map((s) => ({ value: s.id, label: s.name }))} />
              </Field>
              <Field label="Conversion window">
                <SimpleSelect aria-label="Conversion window" className="w-full" value={windowDays} onChange={setWindowDays} options={[{ value: '1', label: 'Within 1 day' }, { value: '7', label: 'Within 7 days' }, { value: '30', label: 'Within 30 days' }]} />
              </Field>
              <SaveFunnelDialog
                onSave={(name) => {
                  const f = { id: `f-${crypto.randomUUID()}`, name, steps }
                  setSaved((s) => [...s, f])
                  setActiveId(f.id)
                  toast.success(`Saved funnel "${name}"`)
                }}
              />
            </div>
          </ChartCard>

          <ChartCard flush title="Ready-made and saved funnels">
            {saved.length === 0 ? (
              <EmptyState title="No saved funnels yet" description="Build a funnel above, then use Save funnel to open it again later." />
            ) : (
              <ul className="divide-y">
                {saved.map((f) => (
                  <li key={f.id} className={`flex items-center justify-between gap-2 px-4 py-2 ${activeId === f.id ? 'bg-accent' : ''}`}>
                    <button type="button" aria-current={activeId === f.id ? 'true' : undefined} className="min-h-9 min-w-0 flex-1 rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50" onClick={() => load(f)}>
                      <span className="block truncate text-sm font-medium">{f.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">{f.steps.join(' → ')}</span>
                    </button>
                    <Button variant="ghost" size="icon" aria-label={`Delete saved funnel ${f.name}`} onClick={() => { setSaved((x) => x.filter((y) => y.id !== f.id)); toast.success('Funnel deleted') }}><Trash2 /></Button>
                  </li>
                ))}
              </ul>
            )}
          </ChartCard>
        </div>

        {!ready ? <ReportSkeleton kpis={3} panels={2} className="" /> : <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-3">
            <StatCard label="Entered funnel" value={fmtNum(first?.count ?? 0)} hint={first?.event} />
            <StatCard label="Completed" value={fmtNum(last?.count ?? 0)} hint={`${pct(overall)} overall conversion`} />
            <StatCard label="Biggest drop-off" value={worst ? pct(worst.dropPct) : '\u2013'} hint={worst ? `Before ${worst.event}` : undefined} />
          </div>

          <ChartCard title="Funnel" description={`${seg.name} · converted within ${windowDays === '1' ? '1 day' : `${windowDays} days`}`}>
            {!hasFunnel ? <NoData title="No events received yet" description="Customers who do these events in order will appear here once events are flowing in." action={<Button variant="outline" nativeButton={false} render={<Link href="/settings/store" />}>Connect Shopify</Button>} /> : <FunnelBars key={`${steps.join('|')}-${seg.id}-${windowDays}`} ariaLabel={`Funnel from ${first?.event ?? 'first step'} to ${last?.event ?? 'last step'}: ${pct(overall)} overall conversion`} steps={funnel.map((s, i) => ({ label: `${i + 1}. ${s.event}`, value: s.count }))} />}
            {hasFunnel && <p className="mt-3 text-xs text-muted-foreground">Percentages show each step as a share of the first step. Drop-off between steps is in the table below.</p>}
          </ChartCard>

          <ChartCard
            flush
            title="Step details"
            actions={<ExportButton size="sm" filename="funnel-steps.csv" rows={exportRows} />}
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Step</TableHead>
                  <TableHead className="text-right">Users</TableHead>
                  <TableHead className="text-right">% of first</TableHead>
                  <TableHead className="text-right">% of previous</TableHead>
                  <TableHead className="text-right">Dropped</TableHead>
                  <TableHead className="text-right">Drop-off</TableHead>
                  <TableHead className="text-right">Median time</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {funnel.map((s, i) => (
                  <TableRow key={i}>
                    <TableCell>{i + 1}. {s.event}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtNum(s.count)}</TableCell>
                    <TableCell className="text-right tabular-nums">{pct(s.pctOfFirst)}</TableCell>
                    <TableCell className="text-right tabular-nums">{i === 0 ? '\u2013' : pct(s.pctOfPrev)}</TableCell>
                    <TableCell className="text-right tabular-nums">{i === 0 ? '\u2013' : fmtNum(s.dropped)}</TableCell>
                    <TableCell className="text-right tabular-nums">{i === 0 ? '\u2013' : pct(s.dropPct)}</TableCell>
                    <TableCell className="text-right tabular-nums">{i === 0 ? '\u2013' : formatDuration(s.medianMins)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ChartCard>

          <ChartCard
            title="Compare"
            description="See how the same funnel performs across segments or weeks"
            actions={
              <Tabs value={breakdown} onValueChange={(v) => setBreakdown(v as 'none' | 'segment' | 'date')}>
                <TabsList aria-label="Compare by">
                  <TabsTrigger value="none">Off</TabsTrigger>
                  <TabsTrigger value="segment">By segment</TabsTrigger>
                  <TabsTrigger value="date">By date</TabsTrigger>
                </TabsList>
              </Tabs>
            }
          >
            {breakdown === 'none' && <EmptyState title="Comparison is off" description="Choose By segment or By date to compare conversion for this funnel." action={<Button variant="outline" onClick={() => setBreakdown('segment')}>Compare by segment</Button>} />}

            {breakdown !== 'none' && !hasFunnel && <NoData title="No events received yet" description="Comparisons appear once customers have completed the first step." />}

            {breakdown === 'segment' && hasFunnel && (
              <div className="space-y-4">
                <AnimatedBarChart
                  horizontal
                  ariaLabel="Overall funnel conversion by segment"
                  data={bySegment.map((x) => ({ name: x.name, rate: Number(rateOf(x.steps).toFixed(2)) }))}
                  xKey="name"
                  height={Math.max(220, bySegment.length * 32 + 24)}
                  valueFormatter={(v) => `${v}%`}
                  series={[{ key: 'rate', label: 'Overall conversion', color: 'var(--chart-1)' }]}
                />
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Segment</TableHead>
                      {steps.map((s, i) => <TableHead key={i} className="text-right">{i + 1}. {s}</TableHead>)}
                      <TableHead className="text-right">Overall</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {bySegment.map((s) => (
                      <TableRow key={s.id}>
                        <TableCell className="font-medium">{s.name}</TableCell>
                        {s.steps.map((st, i) => <TableCell key={i} className="text-right tabular-nums">{fmtNum(st.count)}</TableCell>)}
                        <TableCell className="text-right tabular-nums">{pct(rateOf(s.steps))}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <ExportButton size="sm" filename="funnel-by-segment.csv" rows={() => [['Segment', ...steps, 'Overall %'], ...bySegment.map((s) => [s.name, ...s.steps.map((x) => x.count), rateOf(s.steps).toFixed(2)])]} />
              </div>
            )}

            {breakdown === 'date' && hasFunnel && (
              <div className="space-y-4">
                <AnimatedBarChart
                  ariaLabel="Overall funnel conversion by week"
                  data={byDate.map((x) => ({ label: x.label.replace('Week of ', ''), rate: Number(x.rate.toFixed(2)) }))}
                  xKey="label"
                  height={240}
                  valueFormatter={(v) => `${v}%`}
                  series={[{ key: 'rate', label: 'Overall conversion', color: 'var(--chart-1)' }]}
                />
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Week</TableHead>
                      <TableHead className="text-right">Entered</TableHead>
                      <TableHead className="text-right">Completed</TableHead>
                      <TableHead className="text-right">Conversion</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {byDate.map((b) => (
                      <TableRow key={b.label}>
                        <TableCell>{b.label}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmtNum(b.start)}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmtNum(b.end)}</TableCell>
                        <TableCell className="text-right tabular-nums">{pct(b.rate)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                <ExportButton size="sm" filename="funnel-by-date.csv" rows={() => [['Week', 'Entered', 'Completed', 'Conversion %'], ...byDate.map((b) => [b.label, b.start, b.end, b.rate.toFixed(2)])]} />
              </div>
            )}
          </ChartCard>
        </div>}
      </div>
    </div>
  )
}

function SaveFunnelDialog({ onSave }: { onSave: (name: string) => void }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const submit = () => {
    if (!name.trim()) return setError('Give the funnel a name.')
    onSave(name.trim())
    setName('')
    setError('')
    setOpen(false)
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" className="w-full" />}><BookmarkPlus /> Save funnel</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Save funnel</DialogTitle>
          <DialogDescription>Keep this funnel to open it again later.</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="funnel-name">Name</Label>
          <Input id="funnel-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Cart to order" aria-invalid={!!error} />
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button onClick={submit}>Save funnel</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
