"use client"

import { useState } from 'react'
import Link from 'next/link'
import { X } from 'lucide-react'
import { AnimatedAreaChart, AnimatedBarChart } from '@/components/app/charts'
import { DataBar } from '@/components/app/data-bar'
import { EmptyState } from '@/components/app/empty-state'
import { ErrorState } from '@/components/app/error-state'
import { Field } from '@/components/app/field'
import { FilterBar } from '@/components/app/filter-bar'
import { PageHeader } from '@/components/app/page-header'
import { SimpleSelect } from '@/components/app/simple-select'
import { StatCard } from '@/components/app/stat-card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useApiQuery, withQuery } from '@/lib/api-client'
import { fmtNum } from '@/lib/format'
import { dayLabel, hasValues, toPoints, type EventAnalyticsData, type ReportOptions } from './data'
import { ChartCard, DateRangeFilter, defaultRange, ExportButton, pct, QueryView, rangeParams, ReportBoundary, ReportSkeleton, toRows, TruncationNote, type Range } from './shared'

export default function EventAnalyticsPage() {
  return (
    <ReportBoundary title="Event analytics" description="Counts and trends for any tracked event">
      <Loader />
    </ReportBoundary>
  )
}

function Loader() {
  const options = useApiQuery<ReportOptions>('/api/admin/reports/options')
  if (options.data) return <EventAnalytics options={options.data} />
  return (
    <div className="space-y-6">
      <PageHeader title="Event analytics" description="Counts and trends for any tracked event" />
      {options.error ? <ErrorState title="Could not load the event list" description={options.error} onRetry={options.reload} /> : <ReportSkeleton kpis={4} panels={1} className="" />}
    </div>
  )
}

function EventAnalytics({ options }: { options: ReportOptions }) {
  const [range, setRange] = useState<Range>(defaultRange)
  // start on the busiest event, so the page opens on something with data when there is any
  const [eventName, setEventName] = useState(options.events[0]?.name ?? '')
  const [measure, setMeasure] = useState<'total' | 'unique'>('total')
  const [segment, setSegment] = useState('all')
  const [propKey, setPropKey] = useState('none')
  const [propVal, setPropVal] = useState('any')
  const [breakdown, setBreakdown] = useState('none')
  const [chartType, setChartType] = useState<'area' | 'bar'>('area')

  const ev = options.events.find((e) => e.name === eventName)
  const url = eventName
    ? withQuery('/api/admin/reports/events', {
        ...rangeParams(range),
        name: eventName,
        segmentId: segment !== 'all' ? segment : undefined,
        propKey: propKey !== 'none' && propVal !== 'any' ? propKey : undefined,
        propVal: propKey !== 'none' && propVal !== 'any' ? propVal : undefined,
        breakdown: breakdown !== 'none' ? breakdown : undefined,
      })
    : null
  const query = useApiQuery<EventAnalyticsData>(url)

  const pick = (name: string) => { setEventName(name); setPropKey('none'); setPropVal('any'); setBreakdown('none') }
  const filtersActive = segment !== 'all' || propKey !== 'none'
  const seg = options.segments.find((s) => s.id === segment)
  // properties of the event: the catalogue list plus any seen in the data
  const props = [...new Set([...(ev?.properties ?? []), ...Object.keys(query.data?.propertyValues ?? {})])]
  const values = query.data?.propertyValues[propKey] ?? []

  if (options.events.length === 0) {
    return (
      <div className="space-y-6">
        <PageHeader title="Event analytics" description="Counts and trends for any tracked event" />
        <EmptyState title="No events defined yet" description="Events appear here once your website, Shopify or messaging provider starts sending them." action={<Button variant="outline" nativeButton={false} render={<Link href="/settings/store" />}>Connect Shopify</Button>} />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Event analytics"
        description={`Counts and trends for any tracked event · ${range.label}`}
        actions={<ExportButton filename={`event-${eventName.toLowerCase().replace(/\s+/g, '-')}.csv`} rows={() => [['Date', 'Total events', 'Unique users'], ...(query.data?.series ?? []).map((p) => [p.day, p.total, p.unique])]} />}
      />
      <FilterBar>
        <DateRangeFilter value={range} onChange={setRange} />
      </FilterBar>

      <ChartCard title="Event and filters" description="Pick an event, then narrow it down by segment and property">
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
          <Field label="Event">
            <SimpleSelect aria-label="Event" className="w-full" value={eventName} onChange={pick} options={options.events.map((e) => ({ value: e.name, label: e.name }))} />
          </Field>
          <Field label="Segment">
            <SimpleSelect aria-label="Segment" className="w-full" value={segment} onChange={setSegment} options={[{ value: 'all', label: 'All customers' }, ...options.segments.map((s) => ({ value: s.id, label: s.name }))]} />
          </Field>
          <Field label="Property filter">
            <SimpleSelect aria-label="Property filter" className="w-full" value={propKey} onChange={(k) => { setPropKey(k); setPropVal('any') }} options={[{ value: 'none', label: 'No property filter' }, ...props.map((p) => ({ value: p, label: p }))]} />
          </Field>
          <Field label="Property value">
            {propKey === 'none' ? (
              <SimpleSelect aria-label="Property value" className="w-full" value="any" onChange={() => {}} options={[{ value: 'any', label: 'Any value' }]} />
            ) : (
              <SimpleSelect aria-label="Property value" className="w-full" value={propVal} onChange={setPropVal} options={[{ value: 'any', label: 'Any value' }, ...values.map((v) => ({ value: v.value, label: v.value }))]} />
            )}
          </Field>
          <Field label="Break down by">
            <SimpleSelect aria-label="Break down by" className="w-full" value={breakdown} onChange={setBreakdown} options={[{ value: 'none', label: 'No breakdown' }, ...props.map((p) => ({ value: p, label: p }))]} />
          </Field>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <ToggleGroup aria-label="Measure" value={[measure]} onValueChange={(v) => v[0] && setMeasure(v[0] as 'total' | 'unique')} variant="outline">
              <ToggleGroupItem value="total">Total events</ToggleGroupItem>
              <ToggleGroupItem value="unique">Unique users</ToggleGroupItem>
            </ToggleGroup>
            {seg && <Badge variant="secondary">Segment: {seg.name}</Badge>}
            {propKey !== 'none' && <Badge variant="secondary">{propKey} = {propVal === 'any' ? 'any' : propVal}</Badge>}
            {filtersActive && <Button variant="ghost" size="sm" onClick={() => { setSegment('all'); setPropKey('none'); setPropVal('any'); setBreakdown('none') }}><X /> Clear filters</Button>}
          </div>
          {ev && <p className="text-xs text-muted-foreground">Source: {ev.sourceLabel}{ev.properties.length > 0 && ` · Properties: ${ev.properties.join(', ')}`}</p>}
        </div>
      </ChartCard>

      <QueryView query={query} title="event analytics" skeleton={<ReportSkeleton kpis={4} panels={1} className="" />}>
        {(d) => <Body d={d} options={options} measure={measure} chartType={chartType} setChartType={setChartType} breakdown={breakdown} onPick={pick} />}
      </QueryView>
    </div>
  )
}

function Body({ d, options, measure, chartType, setChartType, breakdown, onPick }: { d: EventAnalyticsData; options: ReportOptions; measure: 'total' | 'unique'; chartType: 'area' | 'bar'; setChartType: (t: 'area' | 'bar') => void; breakdown: string; onPick: (name: string) => void }) {
  const value = measure === 'total' ? d.total : d.unique
  const prevValue = measure === 'total' ? d.previous.total : d.previous.unique
  const delta = prevValue > 0 ? ((value - prevValue) / prevValue) * 100 : NaN
  const days = d.series.length
  const peak = d.series.reduce((m, p) => ((measure === 'total' ? p.total : p.unique) > (measure === 'total' ? m.total : m.unique) ? p : m), d.series[0] ?? { day: '', total: 0, unique: 0 })
  const points = toPoints(d.series.map((s) => ({ day: s.day, count: measure === 'total' ? s.total : s.unique })), ['count'])
  const hasSeries = hasValues(points)
  const noun = measure === 'total' ? 'event count' : 'unique users'

  return (
    <div className="space-y-6">
      <TruncationNote show={d.truncated} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label={measure === 'total' ? 'Total events' : 'Unique users'}
          value={fmtNum(value)}
          {...(Number.isFinite(delta) ? { delta: pct(Math.abs(delta)), trend: delta === 0 ? ('flat' as const) : delta > 0 ? ('up' as const) : ('down' as const) } : {})}
          hint="vs previous period"
          sparkline={hasSeries ? d.series.map((p) => (measure === 'total' ? p.total : p.unique)) : undefined}
        />
        <StatCard label="Average per day" value={fmtNum(Math.round(days > 0 ? value / days : 0))} hint={d.name} />
        <StatCard label="Peak" value={fmtNum(measure === 'total' ? peak.total : peak.unique)} hint={peak.day ? dayLabel(peak.day) : undefined} />
        <StatCard label="Previous period" value={fmtNum(prevValue)} hint="Same length, directly before" />
      </div>

      <ChartCard
        title={`${d.name} over time`}
        description={measure === 'total' ? 'Number of times the event happened' : 'Customers (or visitors) who did the event'}
        actions={
          <ToggleGroup aria-label="Chart type" value={[chartType]} onValueChange={(v) => v[0] && setChartType(v[0] as 'area' | 'bar')} variant="outline">
            <ToggleGroupItem value="area">Line</ToggleGroupItem>
            <ToggleGroupItem value="bar">Bars</ToggleGroupItem>
          </ToggleGroup>
        }
      >
        {!hasSeries ? (
          <EmptyState title="No events received in this range" description={`${d.name} events appear here once your website, Shopify or messaging provider sends them. Try a longer range or remove the filters.`} action={<Button variant="outline" nativeButton={false} render={<Link href="/settings/store" />}>Connect Shopify</Button>} />
        ) : chartType === 'area' ? (
          <AnimatedAreaChart key={`area-${d.name}-${measure}`} ariaLabel={`${d.name} ${noun} over time`} data={toRows(points)} xKey="label" height={300} series={[{ key: 'count', label: d.name, color: 'var(--chart-1)' }]} />
        ) : (
          <AnimatedBarChart key={`bar-${d.name}-${measure}`} ariaLabel={`${d.name} ${noun} over time, as bars`} data={toRows(points)} xKey="label" height={300} series={[{ key: 'count', label: d.name, color: 'var(--chart-1)' }]} />
        )}
      </ChartCard>

      <div className="grid gap-6 xl:grid-cols-2">
        <ChartCard
          title={breakdown === 'none' ? 'Breakdown by property' : `By ${breakdown}`}
          description="Choose a property above to see how the event splits"
          actions={d.breakdown.length > 0 && <ExportButton size="sm" filename={`event-by-${breakdown}.csv`} rows={() => [[breakdown, 'Count', 'Share %'], ...d.breakdown.map((r) => [r.value, r.count, r.share])]} />}
        >
          {d.breakdown.length === 0 ? (
            <EmptyState
              title={breakdown === 'none' ? 'No breakdown selected' : 'No values in this range'}
              description={breakdown === 'none' ? 'Choose a property in Break down by to see how the event splits.' : `There are no ${d.name} events with a ${breakdown} value in this range.`}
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
                {d.breakdown.map((r) => (
                  <TableRow key={r.value}>
                    <TableCell>{r.value}</TableCell>
                    <TableCell><div className="flex items-center gap-2"><DataBar className="flex-1" value={r.share} label={`${r.value} share of ${breakdown}`} /><span className="w-10 text-right text-xs tabular-nums">{pct(r.share)}</span></div></TableCell>
                    <TableCell className="text-right tabular-nums">{fmtNum(r.count)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </ChartCard>

        <ChartCard
          title="All tracked events"
          description="Counts for the last 30 days, whatever range is selected. Select an event name to analyse it."
          actions={<ExportButton size="sm" filename="all-events.csv" rows={() => [['Event', 'Source', 'Count (30 days)', 'Customers (30 days)'], ...options.events.map((e) => [e.name, e.sourceLabel, e.count30d, e.customers30d])]} />}
        >
          <Table stickyHeader maxHeightClassName="max-h-96">
            <TableHeader>
              <TableRow>
                <TableHead>Event</TableHead>
                <TableHead>Source</TableHead>
                <TableHead className="text-right">Count</TableHead>
                <TableHead className="text-right">Customers</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {options.events.map((e) => (
                <TableRow key={e.name} data-state={e.name === d.name ? 'selected' : undefined}>
                  <TableCell>
                    <Button variant="link" size="sm" className="h-auto p-0 font-medium" aria-pressed={e.name === d.name} onClick={() => onPick(e.name)}>{e.name}</Button>
                  </TableCell>
                  <TableCell><Badge variant="outline">{e.sourceLabel}</Badge></TableCell>
                  <TableCell className="text-right tabular-nums">{fmtNum(e.count30d)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtNum(e.customers30d)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </ChartCard>
      </div>
    </div>
  )
}
