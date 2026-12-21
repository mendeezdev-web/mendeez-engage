"use client"

import { Fragment, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { ChevronRight, Copy, Search } from 'lucide-react'
import { DataBar } from '@/components/app/data-bar'
import { EmptyState } from '@/components/app/empty-state'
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
import { events } from '@/data/collections'
import { fmtNum } from '@/lib/format'

const usedIn = ['Segments', 'Goals', 'Journey triggers', 'Reports']
const sourceOrder = ['All', 'Website', 'Shopify', 'OMS', 'Messaging']

export default function EventsPage() {
  const [query, setQuery] = useState('')
  const [source, setSource] = useState('All')
  const [open, setOpen] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => { const t = setTimeout(() => setLoading(false), 350); return () => clearTimeout(t) }, [])

  const filtered = useMemo(
    () => events.filter((e) => (source === 'All' || e.source === source) && (e.name.toLowerCase().includes(query.toLowerCase()) || e.props.some((p) => p.includes(query.toLowerCase())))),
    [query, source],
  )
  const total = events.reduce((s, e) => s + e.count30d, 0)
  const top = total > 0 ? [...events].sort((a, b) => b.count30d - a.count30d)[0] : undefined
  const max = Math.max(1, ...events.map((e) => e.count30d))

  return (
    <div>
      <PageHeader
        title="Events"
        description="Every tracked event with its properties, how often it fired in the last 30 days, and the latest examples. Use this to check tracking works."
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Event types" value={events.length} hint="Standard and custom" loading={loading} />
        <StatCard label="Events in 30 days" value={fmtNum(total)} hint="All sources" loading={loading} />
        <StatCard label="Most frequent" value={top ? top.name : '–'} hint={top ? `${fmtNum(top.count30d)} in 30 days` : 'No events received yet'} loading={loading} />
        <StatCard label="Last event received" value="–" hint="No events received yet" loading={loading} />
      </div>

      <FilterBar>
        <Tabs value={source} onValueChange={(v) => setSource(String(v))} aria-label="Event source">
          <TabsList>
            {sourceOrder.map((s) => (
              <TabsTrigger key={s} value={s}>{s}{s !== 'All' && <span className="ml-1 text-muted-foreground tabular-nums">{events.filter((e) => e.source === s).length}</span>}</TabsTrigger>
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
                          {e.props.slice(0, 4).map((p) => <Badge key={p} variant="outline">{p}</Badge>)}
                          {e.props.length > 4 && <Badge variant="secondary">+{e.props.length - 4}</Badge>}
                        </div>
                      </TableCell>
                      <TableCell><Badge variant="secondary">{e.source}</Badge></TableCell>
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
                              <Button variant="outline" onClick={() => { void navigator.clipboard?.writeText(JSON.stringify({ event: e.name, properties: Object.fromEntries(e.props.map((p) => [p, ''])) }, null, 2)); toast.success('Example API payload copied') }}><Copy /> Copy API payload</Button>
                            </div>
                            <h3>Latest examples</h3>
                            <EmptyState className="py-6" title="No events received yet" description="Examples of this event appear here once your store or website sends it." />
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
