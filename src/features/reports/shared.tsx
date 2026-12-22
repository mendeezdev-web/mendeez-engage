"use client"

import { Component, useState, type ErrorInfo, type ReactNode } from 'react'
import type { DateRange } from 'react-day-picker'
import { CalendarIcon, Download } from 'lucide-react'
import { toast } from 'sonner'
import { EmptyState } from '@/components/app/empty-state'
import { ErrorState } from '@/components/app/error-state'
import { PageHeader } from '@/components/app/page-header'
import { SectionCard } from '@/components/app/section-card'
import type { ChartRow } from '@/components/app/charts'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Card, CardContent } from '@/components/ui/card'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Skeleton } from '@/components/ui/skeleton'
import { downloadCsv } from '@/lib/csv'
import { SimpleSelect } from '@/components/app/simple-select'
import { TODAY } from '@/lib/dates'
import type { QueryState } from '@/lib/api-client'
import { fmtDay } from './data'

export function compact(n: number) {
  if (!Number.isFinite(n)) return '\u2013'
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`
  return Number.isFinite(n) ? String(Math.round(n)) : '\u2013'
}
export const pct = (n: number, d = 1) => (Number.isFinite(n) ? `${n.toFixed(d)}%` : '\u2013')
/** Compact rupee amount for chart ticks and tooltips, e.g. "Rs 4.8M". Tables carry the exact figure. */
export const rsCompact = (n: number) => `Rs ${compact(n)}`

/** Chart rows are plain records; this narrows typed mock rows (interfaces) to that shape without copying. */
export const toRows = <T extends object>(rows: T[]) => rows as unknown as ChartRow[]

export function ExportButton({ filename, rows, label = 'Export CSV', variant = 'outline', size = 'default' }: { filename: string; rows: () => (string | number)[][]; label?: string; variant?: 'outline' | 'ghost' | 'default'; size?: 'sm' | 'xs' | 'default' }) {
  return (
    <Button variant={variant} size={size} onClick={() => { downloadCsv(filename, rows()); toast.success(`Exported ${filename}`) }}>
      <Download /> {label}
    </Button>
  )
}

export interface Option {
  value: string
  label: string
}

// ---------- Date range ----------
export interface Range {
  key: string
  days: number
  endAgo: number // days between today and the last day of the range
  label: string
  /** Custom ranges carry exact calendar days (YYYY-MM-DD) so the server does not depend on the browser's clock. */
  from?: string
  to?: string
}

/** Query-string parameters for a report route. */
export const rangeParams = (r: Range): Record<string, string | number> => (r.from && r.to ? { from: r.from, to: r.to } : { days: r.days, endAgo: r.endAgo })

const presets: Option[] = [
  { value: '7d', label: 'Last 7 days' },
  { value: '14d', label: 'Last 14 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: '90d', label: 'Last 90 days' },
  { value: 'custom', label: 'Custom range' },
]
const presetDays: Record<string, number> = { '7d': 7, '14d': 14, '30d': 30, '90d': 90 }

export const defaultRange: Range = { key: '30d', days: 30, endAgo: 0, label: 'Last 30 days' }

/** The one date-range control for every report: presets plus a two-month custom range picker. */
export function DateRangeFilter({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  const [open, setOpen] = useState(false)
  const [sel, setSel] = useState<DateRange | undefined>()

  const apply = (r: DateRange | undefined) => {
    setSel(r)
    if (r?.from && r?.to) {
      const days = Math.max(1, Math.round((r.to.getTime() - r.from.getTime()) / 86_400_000) + 1)
      const f = Date.UTC(r.from.getFullYear(), r.from.getMonth(), r.from.getDate())
      const t = Date.UTC(r.to.getFullYear(), r.to.getMonth(), r.to.getDate())
      const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10)
      onChange({ key: 'custom', days: Math.min(days, 366), endAgo: Math.max(0, Math.round((TODAY - t) / 86_400_000)), label: `${fmtDay(f)} - ${fmtDay(t)}`, from: iso(f), to: iso(t) })
      setOpen(false)
    }
  }

  return (
    <div className="flex items-center gap-2">
      <SimpleSelect
        aria-label="Date range"
        className="w-40"
        value={value.key}
        options={presets}
        onChange={(k) => {
          if (k === 'custom') setOpen(true)
          else onChange({ key: k, days: presetDays[k], endAgo: 0, label: presets.find((p) => p.value === k)!.label })
        }}
      />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger render={<Button variant="outline" aria-label="Pick custom dates" />}>
          <CalendarIcon /> <span className="tabular-nums">{value.key === 'custom' ? value.label : 'Pick dates'}</span>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-auto p-0">
          <Calendar mode="range" selected={sel} onSelect={apply} numberOfMonths={2} defaultMonth={new Date(TODAY - 30 * 86_400_000)} disabled={{ after: new Date(TODAY) }} />
        </PopoverContent>
      </Popover>
    </div>
  )
}

// ---------- Card shell ----------
/** Report panel: SectionCard with its actions grouped on the right. Do not nest another card inside. */
export function ChartCard({ title, description, actions, children, className, flush }: { title: string; description?: string; actions?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) {
  return (
    <SectionCard title={title} description={description} action={actions ? <div className="flex items-center gap-2">{actions}</div> : undefined} className={className} flush={flush}>
      {children}
    </SectionCard>
  )
}

/** Standalone chart sub-heading used when one card holds two charts that share a time axis. */
export function ChartLabel({ children }: { children: ReactNode }) {
  return <h3 className="mb-1 text-xs font-medium text-muted-foreground">{children}</h3>
}

/** Empty state for a chart or table with no rows in the selected range. */
export function NoData({ title = 'No data yet', description = 'Results appear here once campaigns have been sent or events received in this date range.', action }: { title?: string; description?: string; action?: ReactNode }) {
  return <EmptyState title={title} description={description} action={action} />
}

// ---------- Loading and error states ----------
/** Skeleton shaped like a report: a row of KPI tiles and `panels` chart panels. */
export function ReportSkeleton({ kpis = 4, panels = 2, className = 'xl:grid-cols-2' }: { kpis?: number; panels?: number; className?: string }) {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading report">
      {kpis > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: kpis }, (_, i) => (
            <Card key={i} size="sm">
              <CardContent className="space-y-2">
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-7 w-28" />
                <Skeleton className="h-3 w-32" />
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      <div className={`grid gap-6 ${className}`}>
        {Array.from({ length: panels }, (_, i) => (
          <Card key={i}>
            <CardContent className="space-y-4">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-60 w-full" />
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  )
}

/**
 * Shows a skeleton on the first load, an error state with "Try again" when the request failed, and otherwise the data.
 * While a new range is loading, the previous result stays visible and dimmed.
 */
export function QueryView<T>({ query, skeleton, title, children }: { query: QueryState<T>; skeleton: ReactNode; title: string; children: (data: T) => ReactNode }) {
  if (query.data === undefined) {
    if (query.error) return <ErrorState title={`Could not load ${title}`} description={query.error} onRetry={query.reload} />
    return <>{skeleton}</>
  }
  return (
    <div aria-busy={query.loading} className={query.loading ? 'opacity-60 transition-opacity' : undefined}>
      {query.error && <ErrorState className="py-4" title={`Could not refresh ${title}`} description={query.error} onRetry={query.reload} />}
      {children(query.data)}
    </div>
  )
}

/** Shown when a read hit its row limit: the figures cover the most recent rows only. */
export function TruncationNote({ show }: { show: boolean }) {
  if (!show) return null
  return <p role="status" className="mb-4 rounded-md border bg-muted px-3 py-2 text-sm text-muted-foreground">This range has more rows than one report reads. The figures cover the earliest part of the range: choose a shorter range for exact totals.</p>
}

interface BoundaryProps { title: string; description?: string; children: ReactNode }

/**
 * Catches a failed render of a report and shows the page header with an error state and "Try again".
 * A failed load never renders as an empty report.
 */
export class ReportBoundary extends Component<BoundaryProps, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Report failed to render', error, info.componentStack)
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="space-y-6">
        <PageHeader title={this.props.title} description={this.props.description} />
        <ErrorState
          title={`Could not load ${this.props.title.toLowerCase()}`}
          description="The report data could not be prepared, most likely because of a temporary problem in this session."
          onRetry={() => this.setState({ failed: false })}
        />
      </div>
    )
  }
}

/** Section-level boundary: contains a failure to one panel and offers "Try again" in place. */
export class PanelBoundary extends Component<{ title: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Panel failed to render', error, info.componentStack)
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <SectionCard title={this.props.title}>
        <ErrorState title={`Could not load ${this.props.title.toLowerCase()}`} description="This section failed to load, most likely because of a temporary problem in this session." onRetry={() => this.setState({ failed: false })} />
      </SectionCard>
    )
  }
}
