"use client"

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { ReactFlowProvider } from '@xyflow/react'
import { endOfDay, format, startOfDay } from 'date-fns'
import type { DateRange } from 'react-day-picker'
import { Download, Pause, Pencil, Play, Workflow } from 'lucide-react'
import { toast } from 'sonner'
import { AnimatedAreaChart, AnimatedLineChart } from '@/components/app/charts'
import { EmptyState } from '@/components/app/empty-state'
import { ErrorState } from '@/components/app/error-state'
import { SectionCard } from '@/components/app/section-card'
import { PageHeader } from '@/components/app/page-header'
import { StatCard } from '@/components/app/stat-card'
import { StatusBadge } from '@/components/app/status-badge'
import { Badge } from '@/components/ui/badge'
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from '@/components/ui/breadcrumb'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { fmtNum, fmtPct, fmtRs } from '@/lib/format'
import { CodOmsTable } from './CodOms'
import { FlowCanvas } from './FlowCanvas'
import { depths, mergeCounts, nodeTitle, pct } from './graph'
import { downloadCsv } from '@/lib/csv'
import { entryLine, entryTypeLabel, reentryLine, fmtDate, fmtTime } from './format'
import { journeyApi, useJourneyOptions, useJourneyRecord, useJourneyReport } from './store'
import { blockMeta, ENTRY_LABEL, TIMEZONES } from './types'
import type { NodeCounts } from './types'
import { DateRangeFilter } from './ui-bits'
import { channelMeta } from '@/components/app/channel'
import type { Channel } from '@/data/types'

export default function JourneyReportPage() {
  const { id } = useParams<{ id: string }>()
  const recQ = useJourneyRecord(id)
  const rec = recQ.data
  const [range, setRange] = useState<DateRange>()
  const [selectedNode, setSelectedNode] = useState<string>()
  const apiRange = useMemo(() => (range?.from ? { from: startOfDay(range.from).toISOString(), to: endOfDay(range.to ?? range.from).toISOString() } : undefined), [range])
  const repQ = useJourneyReport(id, apiRange)
  const { data: opts } = useJourneyOptions()
  const report = repQ.data

  const flow = rec?.flow
  const counts: Record<string, NodeCounts> = useMemo(() => (flow ? mergeCounts(flow, report?.nodes) : {}), [flow, report])

  if (!rec || !flow) {
    return (
      <div>
        <PageHeader title="Journey report" />
        <SectionCard>
          {recQ.loading ? <Skeleton className="h-72 w-full" />
            : recQ.error && !/not found/i.test(recQ.error) ? <ErrorState title="Could not load this journey" description={recQ.error} onRetry={recQ.reload} />
            : <EmptyState icon={Workflow} title="Journey not found" description="It may have been deleted, or the link is wrong." action={<Button nativeButton={false} render={<Link href="/journeys" />}>Back to journeys</Button>} />}
        </SectionCard>
      </div>
    )
  }

  const t = report?.totals
  const filtered = report?.daily ?? []
  const chartRows = filtered
  const totals = { entered: t?.entered ?? 0, exited: (t?.completed ?? 0) + (t?.exited ?? 0), converted: t?.converted ?? 0 }
  const revenue = t?.revenue ?? 0
  const cvr = fmtPct(totals.converted, totals.entered)
  const noData = rec.status === 'draft' || (!!report && totals.entered === 0 && !range)
  const order = [...flow.nodes].sort((a, b) => (depths(flow).get(a.id) ?? 0) - (depths(flow).get(b.id) ?? 0))
  const channelRows = Object.values(
    flow.nodes.filter((n) => n.type === 'send').reduce<Record<string, { channel: string; blocks: number; sent: number; delivered: number; clicked: number; closed: number; converted: number }>>((acc, n) => {
      const c = counts[n.id]
      const key = n.config.channel as string
      const row = (acc[key] ??= { channel: key, blocks: 0, sent: 0, delivered: 0, clicked: 0, closed: 0, converted: 0 })
      row.blocks += 1
      row.sent += c?.sent ?? 0
      row.delivered += c?.delivered ?? 0
      row.clicked += c?.clicked ?? 0
      row.closed += Math.max(0, (c?.delivered ?? 0) - (c?.clicked ?? 0))
      row.converted += c?.converted ?? 0
      return acc
    }, {}),
  )

  const seg = opts?.segments.find((x) => x.id === rec.settings.segmentId)
  const s = rec.settings
  const rangeLabel = range?.from ? `${format(range.from, 'd MMM')} – ${format(range.to ?? range.from, 'd MMM yyyy')}` : 'Last 30 days'

  const download = () => {
    const rows: (string | number)[][] = [
      [`Journey report: ${rec.name}`], ['Date range', rangeLabel], [],
      ['Entered', totals.entered], ['Exited', fmtNum(totals.exited)], ['Click-through rate', t?.ctr == null ? '–' : `${t.ctr}%`], ['Conversions', totals.converted], ['Conversion rate', cvr], ['Revenue (Rs)', revenue], [],
      ['Day', 'Entered', 'Exited', 'Converted', 'Conversion rate %'],
      ...filtered.map((d) => [d.day, d.entered, d.exited, d.converted, d.rate]), [],
      ['Block', 'Type', 'Reached', 'Sent', 'Clicked', 'Converted', 'Dropped off'],
      ...order.map((n) => [nodeTitle(n), blockMeta(n.type).label, counts[n.id]?.reached ?? 0, counts[n.id]?.sent ?? 0, counts[n.id]?.clicked ?? 0, counts[n.id]?.converted ?? 0, counts[n.id]?.dropped ?? 0]),
    ]
    downloadCsv(`${rec.name.toLowerCase().replace(/\s+/g, '-')}-report.csv`, rows)
    toast.success('Report downloaded')
  }
  const togglePause = async () => {
    const wasPaused = rec.status === 'paused'
    const r = await (wasPaused ? journeyApi.resume(rec.id) : journeyApi.pause(rec.id))
    if (!r.ok) { toast.error(r.error); return }
    toast.success(wasPaused ? 'Journey resumed' : 'Journey paused')
    recQ.reload()
  }

  return (
    <div>
      <Breadcrumb className="mb-3">
        <BreadcrumbList>
          <BreadcrumbItem><BreadcrumbLink render={<Link href="/journeys" />}>Journeys</BreadcrumbLink></BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem><BreadcrumbPage>{rec.name}</BreadcrumbPage></BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
      <PageHeader
        title={rec.name}
        description={`${entryTypeLabel(rec.type)} journey · started ${fmtDate(rec.start)} · created by ${rec.createdBy}`}
        actions={
          <>
            <DateRangeFilter value={range} onChange={setRange} placeholder="Last 30 days" />
            <Button variant="outline" onClick={download} disabled={noData}><Download className="size-4" /> Download report</Button>
            {(rec.status === 'active' || rec.status === 'paused') && <Button variant="outline" onClick={togglePause}>{rec.status === 'paused' ? <><Play className="size-4" /> Resume</> : <><Pause className="size-4" /> Pause</>}</Button>}
            <Button nativeButton={false} render={<Link href={`/journeys/${rec.id}/edit`} />}><Pencil className="size-4" /> Edit journey</Button>
          </>
        }
      />
      <div className="-mt-3 mb-6 flex flex-wrap items-center gap-2">
        <StatusBadge status={rec.status} />
        <Badge variant="outline">{ENTRY_LABEL[rec.type]}</Badge>
        {rec.unpublishedChanges && <Badge variant="secondary">Unpublished changes</Badge>}
      </div>

      {repQ.loading && !report ? <Skeleton className="h-72 w-full" /> : repQ.error && !report ? (
        <SectionCard><ErrorState title="Could not load the results" description={repQ.error} onRetry={repQ.reload} /></SectionCard>
      ) : noData ? (
        <SectionCard>
          <EmptyState icon={Workflow} title="No results yet" description={rec.status === 'draft' ? 'This journey is still a draft. Publish it and results appear here as customers enter.' : rec.type === 'event' ? 'Nobody has entered this journey yet. Customers enter when they do the trigger event.' : 'Nobody has entered this journey yet. It enters its segment at the next scheduled run.'} action={<Button nativeButton={false} render={<Link href={`/journeys/${rec.id}/edit`} />}>Open builder</Button>} />
        </SectionCard>
      ) : (
        <Tabs defaultValue="performance">
          <TabsList>
            <TabsTrigger value="performance">Journey performance</TabsTrigger>
            <TabsTrigger value="nodes">Block analytics</TabsTrigger>
          </TabsList>

          <TabsContent value="performance" className="mt-4 space-y-6">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <StatCard label="Entered" value={fmtNum(totals.entered)} hint={rangeLabel} />
              <StatCard label="Exited" value={fmtNum(totals.exited)} hint={`${fmtPct(totals.exited, totals.entered)} of entered · ${fmtNum(t?.active ?? 0)} still inside`} />
              <StatCard label="Click-through rate" value={t?.ctr == null ? '–' : `${t.ctr}%`} hint={t?.sent ? `${fmtNum(t.clicked)} clicks on ${fmtNum(t.sent)} messages` : 'No messages sent yet'} />
              <StatCard label="Conversions" value={fmtNum(totals.converted)} hint={`${cvr} conversion rate`} />
              <StatCard label="Revenue" value={fmtRs(revenue)} hint={totals.converted ? `${fmtRs(Math.round(revenue / totals.converted))} per conversion` : undefined} />
            </div>

            <div className="grid gap-6 lg:grid-cols-2">
              <SectionCard title="Entered, exited and converted per day" description="Hover a day to see the numbers. Click a legend item to hide a series.">
                {filtered.length === 0
                  ? <EmptyState title="No data yet" description="Daily figures appear here once customers move through this journey." />
                  : <AnimatedAreaChart
                      data={chartRows}
                      xKey="day"
                      height={288}
                      ariaLabel="Area chart of customers entered, exited and converted per day"
                      series={[{ key: 'entered', label: 'Entered' }, { key: 'exited', label: 'Exited' }, { key: 'converted', label: 'Converted', color: 'var(--chart-3)' }]}
                      valueFormatter={(v) => fmtNum(v)}
                    />}
              </SectionCard>
              <SectionCard title="Conversion rate over time" description="Converted as a share of entered, per day.">
                {filtered.length === 0
                  ? <EmptyState title="No data yet" description="Daily figures appear here once customers move through this journey." />
                  : <AnimatedLineChart
                      data={chartRows}
                      xKey="day"
                      height={288}
                      ariaLabel="Line chart of daily conversion rate in percent"
                      series={[{ key: 'rate', label: 'Conversion rate', color: 'var(--chart-3)' }]}
                      valueFormatter={(v) => `${v}%`}
                    />}
              </SectionCard>
            </div>

            <div className="grid gap-6 lg:grid-cols-2">
              <SectionCard title="Journey setup summary">
                  <dl className="space-y-3 text-sm">
                    <div><dt className="text-xs text-muted-foreground">Entry criteria</dt><dd>{entryLine(s)}</dd></div>
                    <div><dt className="text-xs text-muted-foreground">Re-entry</dt><dd>{reentryLine(s)}</dd></div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Segment</dt>
                      <dd className="mt-1 flex flex-wrap gap-1">
                        {s.segmentMode === 'everyone' && <Badge variant="outline">Everyone</Badge>}
                        {s.segmentMode === 'saved' && <Badge variant="secondary">{seg?.name ?? 'Saved segment'}</Badge>}
                        {s.segmentMode === 'rules' && <Badge variant="secondary">Custom rules ({s.ruleGroups.reduce((a, g) => a + g.rows.length, 0)})</Badge>}
                      </dd>
                    </div>
                    <div><dt className="text-xs text-muted-foreground">Goal</dt><dd>{s.goalEvent} within {s.goalWindowAmount} {s.goalWindowUnit}</dd></div>
                    <div><dt className="text-xs text-muted-foreground">Exit criteria</dt><dd>{s.exitEvents.length ? s.exitEvents.join(', ') : 'None'}{s.exitOnGoal ? ', or when the goal is reached' : ''}</dd></div>
                    <div><dt className="text-xs text-muted-foreground">Schedule</dt><dd>{fmtDate(s.startDate)} to {s.endDate ? fmtDate(s.endDate) : 'no end date'} · {TIMEZONES.find((t) => t.value === s.timezone)?.label}{s.quietHoursOn ? ` · quiet hours ${fmtTime(s.quietStart)} to ${fmtTime(s.quietEnd)}` : ''}</dd></div>
                  </dl>
              </SectionCard>
              <SectionCard title="Channel breakdown" flush>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Channel</TableHead>
                      <TableHead className="text-right">Blocks</TableHead>
                      <TableHead className="text-right">Sent</TableHead>
                      <TableHead className="text-right">Delivered</TableHead>
                      <TableHead className="text-right">Clicked</TableHead>
                      <TableHead className="text-right">Closed</TableHead>
                      <TableHead className="text-right">Converted</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {channelRows.map((c) => (
                      <TableRow key={c.channel}>
                        <TableCell className="font-medium">{channelMeta[c.channel as Channel]?.label ?? c.channel}</TableCell>
                        <TableCell className="text-right tabular-nums">{c.blocks}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmtNum(c.sent)}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmtNum(c.delivered)}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmtNum(c.clicked)}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmtNum(c.closed)}</TableCell>
                        <TableCell className="text-right tabular-nums">{fmtNum(c.converted)}</TableCell>
                      </TableRow>
                    ))}
                    {channelRows.length === 0 && <TableRow><TableCell colSpan={7}><EmptyState title="No Send blocks" description="Add a Send block in the builder to see channel results here." action={<Button variant="outline" nativeButton={false} render={<Link href={`/journeys/${rec.id}/edit`} />}>Open builder</Button>} /></TableCell></TableRow>}
                  </TableBody>
                </Table>
              </SectionCard>
            </div>

            {rec.templateId === 'cod' && <CodSection counts={counts} />}
          </TabsContent>

          <TabsContent value="nodes" className="mt-4 space-y-6">
            <div className="h-[460px] overflow-hidden rounded-lg border">
              <ReactFlowProvider>
                <FlowCanvas graph={flow} readOnly counts={counts} selectedId={selectedNode} onSelect={setSelectedNode} className="h-full w-full" />
              </ReactFlowProvider>
            </div>
            <SectionCard flush>
              <Table stickyHeader maxHeightClassName="max-h-[480px]">
                <TableHeader>
                  <TableRow>
                    <TableHead>Block</TableHead>
                    <TableHead className="text-right">Reached</TableHead>
                    <TableHead className="text-right">Messages sent</TableHead>
                    <TableHead className="text-right">Clicked</TableHead>
                    <TableHead className="text-right">Converted</TableHead>
                    <TableHead className="w-56">Dropped off</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {order.map((n) => {
                    const c = counts[n.id]
                    if (!c) return null
                    const meta = blockMeta(n.type)
                    const dropN = c.dropped + c.waiting
                    const drop = c.reached ? pct(dropN, c.reached) : 0
                    return (
                      <TableRow key={n.id} data-state={selectedNode === n.id ? 'selected' : undefined}>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <meta.icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                            <div>
                              <button type="button" aria-pressed={selectedNode === n.id} onClick={() => setSelectedNode(selectedNode === n.id ? undefined : n.id)} className="rounded-sm text-left font-medium outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">{nodeTitle(n)}</button>
                              <p className="text-xs text-muted-foreground">{meta.label}</p>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{fmtNum(c.reached)}</TableCell>
                        <TableCell className="text-right tabular-nums">{n.type === 'send' ? fmtNum(c.sent) : '—'}</TableCell>
                        <TableCell className="text-right tabular-nums">{n.type === 'send' ? fmtNum(c.clicked) : '—'}</TableCell>
                        <TableCell className="text-right tabular-nums">{n.type === 'send' ? fmtNum(c.converted) : '—'}</TableCell>
                        <TableCell>
                          {n.type === 'exit' ? <span className="text-xs text-muted-foreground">Journey ends here</span> : (
                            <div className="flex items-center gap-2">
                              <Progress value={drop} className="w-24" aria-label={`${drop}% dropped off`} />
                              <span className="text-xs tabular-nums text-muted-foreground">{c.reached ? `${fmtNum(dropN)} (${drop}%)` : '–'}</span>
                            </div>
                          )}
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </SectionCard>
          </TabsContent>
        </Tabs>
      )}
    </div>
  )
}

function CodSection({ counts }: { counts: Record<string, NodeCounts> }) {
  const entered = counts['t']?.reached || counts[Object.keys(counts)[0]]?.reached || 0
  const cod = entered
  const outcomes = [
    { label: 'Confirmed', n: counts['x_conf']?.reached ?? 0 },
    { label: 'Cancelled', n: counts['x_canc']?.reached ?? 0 },
    { label: 'Address change requested', n: counts['x_addr']?.reached ?? 0 },
    { label: 'Unconfirmed', n: counts['x_unc']?.reached ?? 0 },
  ]
  const total = outcomes.reduce((a, o) => a + o.n, 0)
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <SectionCard title="COD confirmation outcomes" description={`Share of COD orders by customer answer (${fmtNum(cod)} COD orders entered).`} contentClassName="space-y-3">
        {outcomes.map((o) => (
          <div key={o.label} className="space-y-1">
            <div className="flex justify-between text-sm"><span>{o.label}</span><span className="tabular-nums text-muted-foreground">{fmtNum(o.n)} ({fmtPct(o.n, total)})</span></div>
            <Progress value={pct(o.n, total)} aria-label={`${o.label}: ${pct(o.n, total)}%`} />
          </div>
        ))}
      </SectionCard>
      <SectionCard title="What each answer does in the OMS" description="Tag and time-stamped note written to the order, so the team can filter Pending Orders.">
        <CodOmsTable />
      </SectionCard>
    </div>
  )
}
