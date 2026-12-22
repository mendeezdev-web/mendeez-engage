"use client"

import { Fragment, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { ChevronRight, Copy, Search } from 'lucide-react'
import { DataBar } from '@/components/app/data-bar'
import { EmptyState } from '@/components/app/empty-state'
import { ErrorState } from '@/components/app/error-state'
import { FilterBar } from '@/components/app/filter-bar'
import { PageHeader } from '@/components/app/page-header'
import { SectionCard } from '@/components/app/section-card'
import { StatCard } from '@/components/app/stat-card'
import { TableSkeleton } from '@/components/app/table-skeleton'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Skeleton } from '@/components/ui/skeleton'
import { useApiQuery, withQuery } from '@/lib/api-client'
import { fmtNum } from '@/lib/format'

interface CatalogueEvent { name: string; properties: string[]; source: string; sourceLabel: string; builtin: boolean; count30d: number; customers30d: number; lastAt: string | null }
interface Catalogue { events: CatalogueEvent[]; totals: { eventTypes: number; events30d: number; mostFrequent: { name: string; count30d: number } | null; lastEventAt: string | null } }
interface Examples { examples: Array<{ at: string; source: string; url: string | null; properties: Record<string, unknown> }> }

/** "23 Dec 2026, 3:05 pm" in Pakistan time. */
function fmtAt(iso: string) {
  const t = new Date(new Date(iso).getTime() + 5 * 3_600_000)
  const h = t.getUTCHours()
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][t.getUTCMonth()]
  return `${t.getUTCDate()} ${mon} ${t.getUTCFullYear()}, ${h % 12 || 12}:${String(t.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`
}

const usedIn = ['Segments', 'Goals', 'Journey triggers', 'Reports']

export default function EventsPage() {
  const [query, setQuery] = useState('')
  const [source, setSource] = useState('All')
  const [open, setOpen] = useState<string | null>(null)
  const cat = useApiQuery<Catalogue>('/api/admin/events')
  const loading = cat.loading && !cat.data
  const events = useMemo(() => cat.data?.events ?? [], [cat.data])
  const sourceOrder = useMemo(() => ['All', ...[...new Set(events.map((e) => e.sourceLabel))].sort()], [events])

  const filtered = useMemo(
    () => events.filter((e) => (source === 'All' || e.sourceLabel === source) && (e.name.toLowerCase().includes(query.toLowerCase()) || e.properties.some((p) => p.toLowerCase().includes(query.toLowerCase())))),
    [events, query, source],
  )
  const totals = cat.data?.totals
  const top = totals?.mostFrequent ?? null
  const max = Math.max(1, ...events.map((e) => e.count30d))

  return (
    <div>
      <PageHeader
        title="Events"
        description="Every tracked event with its properties, how often it fired in the last 30 days, and the latest examples. Use this to check tracking works."
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Event types" value={totals?.eventTypes ?? 0} hint="Standard and custom" loading={loading} />
        <StatCard label="Events in 30 days" value={fmtNum(totals?.events30d ?? 0)} hint="All sources" loading={loading} />
        <StatCard label="Most frequent" value={top ? top.name : '–'} hint={top ? `${fmtNum(top.count30d)} in 30 days` : 'No events received yet'} loading={loading} />
        <StatCard label="Last event received" value={totals?.lastEventAt ? fmtAt(totals.lastEventAt) : '–'} hint={totals?.lastEventAt ? 'In the last 30 days' : 'No events in the last 30 days'} loading={loading} />
      </div>

      <FilterBar>
        <Tabs value={source} onValueChange={(v) => setSource(String(v))} aria-label="Event source">
          <TabsList>
            {sourceOrder.map((s) => (
              <TabsTrigger key={s} value={s}>{s}{s !== 'All' && <span className="ml-1 text-muted-foreground tabular-nums">{events.filter((e) => e.sourceLabel === s).length}</span>}</TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="relative w-72">
          <Search aria-hidden className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" />
          <Input type="search" aria-label="Search events" className="pl-8" placeholder="Search events or properties" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </FilterBar>

      <SectionCard flush>
        {loading ? (
          <TableSkeleton rows={8} columns={4} />
        ) : cat.error && !cat.data ? (
          <ErrorState title="Could not load events" description={cat.error} onRetry={cat.reload} />
        ) : events.length === 0 ? (
          <EmptyState icon={Search} title="No events defined yet" description="Events appear here once your website, Shopify or messaging provider starts sending them." />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={Search}
            title="No events match"
            description="No event or property fits this search and source."
            action={<Button variant="outline" onClick={() => { setQuery(''); setSource('All') }}>Clear search and source</Button>}
          />
        ) : (
          <Table stickyHeader maxHeightClassName="max-h-[calc(100vh-22rem)]">
            <TableHeader>
              <TableRow>
                <TableHead>Event</TableHead>
                <TableHead>Properties</TableHead>
                <TableHead>Source</TableHead>
                <TableHead className="w-56 text-right">Last 30 days</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((e) => {
                const isOpen = open === e.name
                return (
                  <Fragment key={e.name}>
                    <TableRow>
                      <TableCell>
                        <Button variant="ghost" className="-ml-2 font-medium" aria-expanded={isOpen} aria-label={`${e.name}: ${isOpen ? 'hide' : 'show'} latest examples`} onClick={() => setOpen(isOpen ? null : e.name)}>
                          <ChevronRight aria-hidden className={isOpen ? 'rotate-90' : ''} />
                          {e.name}
                        </Button>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {e.properties.slice(0, 4).map((p) => <Badge key={p} variant="outline">{p}</Badge>)}
                          {e.properties.length > 4 && <Badge variant="secondary">+{e.properties.length - 4}</Badge>}
                        </div>
                      </TableCell>
                      <TableCell><Badge variant="secondary">{e.sourceLabel}</Badge></TableCell>
                      <TableCell>
                        <div className="flex items-center justify-end gap-3">
                          <DataBar value={e.count30d > 0 ? Math.max(3, (e.count30d / max) * 100) : 0} label={`${e.name}: share of the most frequent event`} className="w-20" />
                          <span className="w-20 text-right tabular-nums">{fmtNum(e.count30d)}</span>
                        </div>
                      </TableCell>
                    </TableRow>
                    {isOpen && (
                      <TableRow className="bg-muted/30 hover:bg-muted/30">
                        <TableCell colSpan={4} className="max-w-0 py-4 whitespace-normal">
                          <div className="space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                                <span>Can be used in:</span>
                                {usedIn.map((u) => <Badge key={u} variant="outline">{u}</Badge>)}
                              </div>
                              <Button variant="outline" onClick={() => { void navigator.clipboard?.writeText(JSON.stringify({ event: e.name, properties: Object.fromEntries(e.properties.map((p) => [p, ''])) }, null, 2)); toast.success('Example API payload copied') }}><Copy /> Copy API payload</Button>
                            </div>
                            <h3>Latest examples</h3>
                            <LatestExamples name={e.name} />
                          </div>
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                )
              })}
            </TableBody>
          </Table>
        )}
      </SectionCard>
    </div>
  )
}

function LatestExamples({ name }: { name: string }) {
  const q = useApiQuery<Examples>(withQuery('/api/admin/events/examples', { name }))
  if (q.loading && !q.data) return <div className="space-y-2" aria-busy="true" aria-label="Loading examples"><Skeleton className="h-4 w-1/2" /><Skeleton className="h-4 w-2/3" /></div>
  if (q.error && !q.data) return <ErrorState className="py-6" title="Could not load examples" description={q.error} onRetry={q.reload} />
  if (!q.data || q.data.examples.length === 0) return <EmptyState className="py-6" title="No events received yet" description="Examples of this event appear here once your store or website sends it." />
  return (
    <ul className="space-y-2">
      {q.data.examples.map((x, i) => (
        <li key={i} className="rounded-md border bg-background p-2 text-xs">
          <p className="text-muted-foreground tabular-nums">{fmtAt(x.at)} · {x.source}{x.url ? ` · ${x.url}` : ''}</p>
          <pre className="mt-1 overflow-x-auto whitespace-pre-wrap break-words font-mono">{JSON.stringify(x.properties, null, 2)}</pre>
        </li>
      ))}
    </ul>
  )
}
