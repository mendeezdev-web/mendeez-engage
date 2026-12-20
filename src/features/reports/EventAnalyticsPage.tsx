"use client"

import { useMemo, useState } from 'react'
import { X } from 'lucide-react'
import { AnimatedAreaChart, AnimatedBarChart } from '@/components/app/charts'
import { DataBar } from '@/components/app/data-bar'
import { EmptyState } from '@/components/app/empty-state'
import { Field } from '@/components/app/field'
import { FilterBar } from '@/components/app/filter-bar'
import { PageHeader } from '@/components/app/page-header'
import { StatCard } from '@/components/app/stat-card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { events, fmtNum } from '@/data/mock'
import { eventSeries, hashStr, propertyValues, segmentFactors } from './data'
import { ChartCard, DateRangeFilter, defaultRange, ExportButton, pct, ReportBoundary, ReportSkeleton, SampleDataNote, toRows, useReportReady, type Range } from './shared'
import { SimpleSelect } from '@/components/app/simple-select'

const USERS_PER_EVENT = 0.31

export default function EventAnalyticsPage() {
  return (
    <ReportBoundary title="Event analytics" description="Counts and trends for any tracked event">
      <EventAnalytics />
    </ReportBoundary>
  )
}

function EventAnalytics() {
  const ready = useReportReady()
  const [range, setRange] = useState<Range>(defaultRange)
  const [eventName, setEventName] = useState(events[1].name)
  const [measure, setMeasure] = useState<'total' | 'unique'>('total')
  const [segment, setSegment] = useState('all')
  const [propKey, setPropKey] = useState('none')
  const [propVal, setPropVal] = useState('any')
  const [breakdown, setBreakdown] = useState('none')
  const [chartType, setChartType] = useState<'area' | 'bar'>('area')

  const ev = events.find((e) => e.name === eventName) ?? events[0]
  const seg = segmentFactors.find((s) => s.id === segment) ?? segmentFactors[0]
  const values = propKey !== 'none' ? propertyValues[propKey] ?? [] : []
  const valShare = propKey !== 'none' && propVal !== 'any' ? (values.find(([v]) => v === propVal)?.[1] ?? 100) / 100 : 1
  const factor = seg.factor * valShare * (measure === 'unique' ? USERS_PER_EVENT : 1)
  const seed = hashStr(ev.name) % 7

  const series = useMemo(() => eventSeries(ev.count30d, range.days, factor, seed, range.endAgo), [ev.count30d, range.days, range.endAgo, factor, seed])
  const prevSeries = useMemo(() => eventSeries(ev.count30d, range.days, factor * 0.92, seed + 1, range.endAgo), [ev.count30d, range.days, range.endAgo, factor, seed])

  const total = series.reduce((s, p) => s + p.count, 0)
  const prevTotal = prevSeries.reduce((s, p) => s + p.count, 0)
  const delta = prevTotal > 0 ? ((total - prevTotal) / prevTotal) * 100 : 0
  const avg = total / range.days
  const peak = series.reduce((m, p) => (p.count > m.count ? p : m), series[0])

  const bdValues = breakdown !== 'none' ? propertyValues[breakdown] ?? [] : []
  const bdRows = bdValues.map(([v, share]) => ({ value: v, count: Math.round((total * share) / 100), share }))

  const onPropKey = (k: string) => {
    setPropKey(k)
    setPropVal('any')
  }
  const filtersActive = segment !== 'all' || propKey !== 'none'
  const reset = () => {
    setSegment('all')
    setPropKey('none')
    setPropVal('any')
    setBreakdown('none')
  }

  const allEvents = events.map((e) => ({ ...e, scaled: Math.round(e.count30d * (range.days / 30) * seg.factor * (measure === 'unique' ? USERS_PER_EVENT : 1)) }))

  return (
    <div className="space-y-6">
      <PageHeader
        title="Event analytics"
        description={`Counts and trends for any tracked event · ${range.label}`}
        actions={<ExportButton filename={`event-${ev.name.toLowerCase().replace(/\s+/g, '-')}.csv`} rows={() => [['Date', measure === 'total' ? 'Event count' : 'Unique users'], ...series.map((p) => [p.label, p.count])]} />}
      />
      <FilterBar actions={<SampleDataNote />}>
        <DateRangeFilter value={range} onChange={setRange} />
      </FilterBar>

      <ChartCard title="Event and filters" description="Pick an event, then narrow it down by segment and property">
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
          <Field label="Event">
            <SimpleSelect aria-label="Event" className="w-full" value={eventName} onChange={(v) => { setEventName(v); setPropKey('none'); setPropVal('any'); setBreakdown('none') }} options={events.map((e) => ({ value: e.name, label: e.name }))} />
          </Field>
          <Field label="Segment">
            <SimpleSelect aria-label="Segment" className="w-full" value={segment} onChange={setSegment} options={segmentFactors.map((s) => ({ value: s.id, label: s.name }))} />
          </Field>
          <Field label="Property filter">
            <SimpleSelect aria-label="Property filter" className="w-full" value={propKey} onChange={onPropKey} options={[{ value: 'none', label: 'No property filter' }, ...ev.props.map((p) => ({ value: p, label: p }))]} />
          </Field>
          <Field label="Property value">
            {propKey === 'none' ? (
              <SimpleSelect aria-label="Property value" className="w-full" value="any" onChange={() => {}} options={[{ value: 'any', label: 'Any value' }]} />
            ) : (
              <SimpleSelect aria-label="Property value" className="w-full" value={propVal} onChange={setPropVal} options={[{ value: 'any', label: 'Any value' }, ...values.map(([v]) => ({ value: v, label: v }))]} />
            )}
          </Field>
          <Field label="Break down by">
            <SimpleSelect aria-label="Break down by" className="w-full" value={breakdown} onChange={setBreakdown} options={[{ value: 'none', label: 'No breakdown' }, ...ev.props.filter((p) => propertyValues[p]).map((p) => ({ value: p, label: p }))]} />
          </Field>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <ToggleGroup aria-label="Measure" value={[measure]} onValueChange={(v) => v[0] && setMeasure(v[0] as 'total' | 'unique')} variant="outline">
              <ToggleGroupItem value="total">Total events</ToggleGroupItem>
              <ToggleGroupItem value="unique">Unique users</ToggleGroupItem>
            </ToggleGroup>
            {segment !== 'all' && <Badge variant="secondary">Segment: {seg.name}</Badge>}
            {propKey !== 'none' && <Badge variant="secondary">{propKey} = {propVal === 'any' ? 'any' : propVal}</Badge>}
            {filtersActive && (
              <Button variant="ghost" size="sm" onClick={reset}><X /> Clear filters</Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">Source: {ev.source} · Properties: {ev.props.join(', ')}</p>
        </div>
      </ChartCard>

      {!ready ? <ReportSkeleton kpis={4} panels={1} className="" /> : <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label={measure === 'total' ? 'Total events' : 'Unique users'}
          value={fmtNum(total)}
          delta={pct(Math.abs(delta))}
          trend={delta === 0 ? 'flat' : delta > 0 ? 'up' : 'down'}
          hint="vs previous period"
          sparkline={series.map((p) => p.count)}
        />
        <StatCard label="Average per day" value={fmtNum(Math.round(avg))} hint={ev.name} />
        <StatCard label="Peak" value={fmtNum(peak.count)} hint={peak.label} />
        <StatCard label="Previous period" value={fmtNum(prevTotal)} hint="Same length, directly before" />
      </div>

      <ChartCard
        title={`${ev.name} over time`}
        description={measure === 'total' ? 'Number of times the event happened' : 'Customers who did the event'}
        actions={
          <ToggleGroup aria-label="Chart type" value={[chartType]} onValueChange={(v) => v[0] && setChartType(v[0] as 'area' | 'bar')} variant="outline">
            <ToggleGroupItem value="area">Line</ToggleGroupItem>
            <ToggleGroupItem value="bar">Bars</ToggleGroupItem>
          </ToggleGroup>
        }
      >
        {chartType === 'area' ? (
          <AnimatedAreaChart key={`area-${ev.name}`} ariaLabel={`${ev.name} ${measure === 'total' ? 'event count' : 'unique users'} over time`} data={toRows(series)} xKey="label" height={300} series={[{ key: 'count', label: ev.name, color: 'var(--chart-1)' }]} />
        ) : (
          <AnimatedBarChart key={`bar-${ev.name}`} ariaLabel={`${ev.name} ${measure === 'total' ? 'event count' : 'unique users'} over time, as bars`} data={toRows(series)} xKey="label" height={300} series={[{ key: 'count', label: ev.name, color: 'var(--chart-1)' }]} />
        )}
      </ChartCard>

      <div className="grid gap-6 xl:grid-cols-2">
        <ChartCard
          title={breakdown === 'none' ? 'Breakdown by property' : `By ${breakdown}`}
          description="Choose a property above to see how the event splits"
          actions={bdRows.length > 0 && <ExportButton size="sm" filename={`event-by-${breakdown}.csv`} rows={() => [[breakdown, 'Count', 'Share %'], ...bdRows.map((r) => [r.value, r.count, r.share])]} />}
        >
          {bdRows.length === 0 ? (
            <EmptyState
              title="No breakdown selected"
              description="Break the event down by a property to see how it splits."
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  {ev.props.filter((p) => propertyValues[p]).slice(0, 3).map((p) => (
                    <Button key={p} variant="outline" onClick={() => setBreakdown(p)}>Break down by {p}</Button>
                  ))}
                </div>
              }
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{breakdown}</TableHead>
                  <TableHead className="w-1/3">Share</TableHead>
                  <TableHead className="text-right">Count</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {bdRows.map((r) => (
                  <TableRow key={r.value}>
                    <TableCell>{r.value}</TableCell>
                    <TableCell><div className="flex items-center gap-2"><DataBar className="flex-1" value={r.share} label={`${r.value} share of ${breakdown}`} /><span className="w-10 text-right text-xs tabular-nums">{r.share}%</span></div></TableCell>
                    <TableCell className="text-right tabular-nums">{fmtNum(r.count)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </ChartCard>

        <ChartCard
          title="All tracked events"
          description="Select an event name to analyse it"
          actions={<ExportButton size="sm" filename="all-events.csv" rows={() => [['Event', 'Source', measure === 'total' ? 'Count' : 'Unique users'], ...allEvents.map((e) => [e.name, e.source, e.scaled])]} />}
        >
          <Table stickyHeader maxHeightClassName="max-h-96">
            <TableHeader>
              <TableRow>
                <TableHead>Event</TableHead>
                <TableHead>Source</TableHead>
                <TableHead className="text-right">{measure === 'total' ? 'Count' : 'Users'}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {allEvents.map((e) => (
                <TableRow key={e.name} data-state={e.name === eventName ? 'selected' : undefined}>
                  <TableCell>
                    <Button variant="link" size="sm" className="h-auto p-0 font-medium" aria-pressed={e.name === eventName} onClick={() => { setEventName(e.name); setPropKey('none'); setPropVal('any'); setBreakdown('none') }}>{e.name}</Button>
                  </TableCell>
                  <TableCell><Badge variant="outline">{e.source}</Badge></TableCell>
                  <TableCell className="text-right tabular-nums">{fmtNum(e.scaled)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </ChartCard>
      </div>
      </>}
    </div>
  )
}
