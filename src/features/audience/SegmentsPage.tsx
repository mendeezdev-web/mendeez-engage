"use client"

import { useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Download, MoreHorizontal, Pencil, Search, Send, Trash2, Users } from 'lucide-react'
import { toast } from 'sonner'
import { EmptyState } from '@/components/app/empty-state'
import { ErrorState } from '@/components/app/error-state'
import { FilterBar } from '@/components/app/filter-bar'
import { PageHeader } from '@/components/app/page-header'
import { SectionCard } from '@/components/app/section-card'
import { StatCard } from '@/components/app/stat-card'
import { channelMeta } from '@/components/app/channel'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { TableSkeleton } from '@/components/app/table-skeleton'
import { useApiQuery } from '@/lib/api-client'
import { fmtNum } from '@/lib/format'
import type { Channel } from '@/data/types'
import type { ProfileStats } from '@/server/admin/audience-types'
import { fmtDate } from './lib'
import { ruleText } from './rules'
import { deleteSegment, segmentStats, useSegments } from './store'
import type { SegmentDef } from './store'
import { exportSegmentCsv, Sparkline } from './parts'

const nameOf = (defs: SegmentDef[]) => (id: string) => defs.find((d) => d.id === id)?.name ?? id

export default function SegmentsPage() {
  const router = useRouter()
  const segs = useSegments()
  const profiles = useApiQuery<ProfileStats>('/api/admin/profiles/stats')
  const defs = segs.data ?? []
  const poolSize = profiles.data?.total
  const [q, setQ] = useState('')
  const [tab, setTab] = useState('all')
  const [toDelete, setToDelete] = useState<SegmentDef | null>(null)
  const [deleting, setDeleting] = useState(false)

  const rows = defs.map((d) => ({ def: d, stats: segmentStats(d) }))
  const filtered = rows.filter(({ def }) => {
    if (tab === 'prebuilt' && !def.prebuilt) return false
    if (tab === 'custom' && def.prebuilt) return false
    return !q || def.name.toLowerCase().includes(q.toLowerCase()) || def.description.toLowerCase().includes(q.toLowerCase())
  })
  const biggest = rows.length ? rows.reduce((m, r) => (r.stats.total > m.stats.total ? r : m), rows[0]) : null
  const custom = defs.filter((d) => !d.prebuilt).length
  const resolve = nameOf(defs)
  const usedBy = toDelete ? defs.filter((d) => d.id !== toDelete.id && d.rules?.some((r) => r.type === 'segment' && r.segmentId === toDelete.id)) : []

  const confirmDelete = async () => {
    if (!toDelete) return
    setDeleting(true)
    const r = await deleteSegment(toDelete.id)
    setDeleting(false)
    if (!r.ok) { toast.error(r.error); return }
    toast.success(`Deleted “${toDelete.name}”`)
    setToDelete(null)
    segs.reload()
  }

  return (
    <div>
      <PageHeader
        title="Segments"
        description="Rule-based customer groups that update automatically as customer data changes."
        actions={<Button nativeButton={false} render={<Link href="/audience/segments/new" />}>Create segment</Button>}
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Segments" value={segs.data ? defs.length : '–'} loading={segs.loading && !segs.data} hint={segs.data ? `${defs.length - custom} ready-made, ${custom} custom` : undefined} />
        <StatCard label="Customer profiles" value={poolSize !== undefined ? fmtNum(poolSize) : '–'} loading={profiles.loading && poolSize === undefined} hint="One profile per customer" />
        <StatCard label="Largest segment" value={biggest && biggest.stats.total > 0 ? fmtNum(biggest.stats.total) : '–'} loading={segs.loading && !segs.data} hint={biggest && biggest.stats.total > 0 ? biggest.def.name : 'No customers match yet'} />
        <StatCard label="Reachable on WhatsApp (largest)" value={biggest && biggest.stats.total > 0 ? fmtNum(biggest.stats.reach.whatsapp) : '–'} loading={segs.loading && !segs.data} hint="Opted-in customers only" />
      </div>

      {poolSize === 0 && (
        <p className="mb-4 text-sm text-muted-foreground">No customers yet, so every segment is empty. <Link className="underline" href="/audience/upload">Import a CSV</Link> or <Link className="underline" href="/settings/store">connect Shopify</Link>.</p>
      )}

      <SectionCard flush>
        <div className="px-4">
          <FilterBar sticky={false} className="mb-0 pb-3">
            <Tabs value={tab} onValueChange={(v) => setTab(String(v))}>
              <TabsList>
                <TabsTrigger value="all">All ({defs.length})</TabsTrigger>
                <TabsTrigger value="prebuilt">Ready-made ({defs.length - custom})</TabsTrigger>
                <TabsTrigger value="custom">Custom ({custom})</TabsTrigger>
              </TabsList>
            </Tabs>
            <InputGroup className="w-full sm:w-72">
              <InputGroupAddon><Search /></InputGroupAddon>
              <InputGroupInput aria-label="Search segments" placeholder="Search segments" value={q} onChange={(e) => setQ(e.target.value)} />
            </InputGroup>
          </FilterBar>
        </div>
        {segs.error && !segs.data ? (
          <ErrorState title="Could not load segments" description={segs.error} onRetry={segs.reload} />
        ) : segs.loading && !segs.data ? (
          <TableSkeleton rows={6} columns={6} />
        ) : (
          <Table stickyHeader maxHeightClassName="max-h-[calc(100vh-22rem)]">
            <TableHeader>
              <TableRow>
                <TableHead>Segment</TableHead>
                <TableHead className="text-right">Customers</TableHead>
                <TableHead>Reachable (opted in)</TableHead>
                <TableHead>Last 6 months</TableHead>
                <TableHead>Updated</TableHead>
                <TableHead className="w-10"><span className="sr-only">Actions</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 && (
                <TableRow><TableCell colSpan={6}>{defs.length === 0
                  ? <EmptyState icon={Users} title="No segments yet" description="A segment groups customers by rules, so you can send them a campaign." action={<Button nativeButton={false} render={<Link href="/audience/segments/new" />}>Create segment</Button>} />
                  : <EmptyState icon={Users} title="No segments match" description="No segment matches this search or tab." action={<Button variant="outline" onClick={() => { setQ(''); setTab('all') }}>Clear search</Button>} />}</TableCell></TableRow>
              )}
              {filtered.map(({ def, stats }) => {
                const hasTrend = stats.trend.length > 1 && stats.trend[0] > 0
                const change = hasTrend ? Math.round(((stats.total - stats.trend[0]) / stats.trend[0]) * 100) : 0
                return (
                  <TableRow key={def.id}>
                    <TableCell className="max-w-xs whitespace-normal">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link href={`/audience/segments/${def.id}`} className="font-medium hover:underline">{def.name}</Link>
                        {def.prebuilt && <Badge variant="secondary">Ready-made</Badge>}
                      </div>
                      <p className="mt-0.5 text-xs text-muted-foreground">{def.description || (def.rules ? def.rules.slice(0, 2).map((r) => ruleText(r, resolve)).join(' · ') : 'Ready-made rules')}</p>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="font-medium tabular-nums">{fmtNum(stats.total)}</div>
                      {hasTrend && (
                        <div className={`text-xs tabular-nums ${change >= 0 ? 'text-muted-foreground' : 'text-destructive'}`}>
                          <span aria-hidden>{change >= 0 ? '▲' : '▼'}</span> <span className="sr-only">{change >= 0 ? 'Up ' : 'Down '}</span>{Math.abs(change)}% in 6 months
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <dl className="grid grid-cols-[auto_auto] justify-start gap-x-3 gap-y-0.5 text-xs">
                        {([['Email', stats.reach.email], ['SMS', stats.reach.sms], ['WhatsApp', stats.reach.whatsapp], ['Push', stats.reach.push]] as const).map(([l, n]) => (
                          <div key={l} className="contents"><dt className="text-muted-foreground">{l}</dt><dd className="text-right tabular-nums">{fmtNum(n)}</dd></div>
                        ))}
                      </dl>
                    </TableCell>
                    <TableCell>{stats.trend.length > 1 ? <Sparkline data={stats.trend} ariaLabel={`${def.name} size over the last six months`} /> : <span className="text-muted-foreground">–</span>}</TableCell>
                    <TableCell className="text-muted-foreground tabular-nums">{fmtDate(def.updatedAt)}</TableCell>
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label={`Actions for ${def.name}`} />}><MoreHorizontal /></DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-52">
                          <DropdownMenuItem onClick={() => router.push(`/audience/segments/${def.id}`)}><Pencil />{def.prebuilt ? 'View rules' : 'Edit rules'}</DropdownMenuItem>
                          <DropdownMenuItem onClick={() => void exportSegmentCsv(def.id, def.name)}><Download />Export CSV</DropdownMenuItem>
                          <DropdownMenuSub>
                            <DropdownMenuSubTrigger><Send />Use in campaign</DropdownMenuSubTrigger>
                            <DropdownMenuSubContent>
                              {(Object.keys(channelMeta) as Channel[]).map((c) => {
                                const Icon = channelMeta[c].icon
                                return <DropdownMenuItem key={c} onClick={() => router.push(`/campaigns/new/${c}?segment=${def.id}`)}><Icon />{channelMeta[c].label}</DropdownMenuItem>
                              })}
                            </DropdownMenuSubContent>
                          </DropdownMenuSub>
                          {!def.prebuilt && (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem variant="destructive" onClick={() => setToDelete(def)}><Trash2 />Delete</DropdownMenuItem>
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        )}
      </SectionCard>

      <Dialog open={!!toDelete} onOpenChange={(o) => { if (!o) setToDelete(null) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete this segment?</DialogTitle>
            <DialogDescription>
              {usedBy.length
                ? `“${toDelete?.name}” is used in the rules of ${usedBy.map((d) => `“${d.name}”`).join(', ')}. Remove it from those segments first.`
                : `“${toDelete?.name}” will be removed. Campaigns and journeys that already used it keep running with their saved audience.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setToDelete(null)}>Cancel</Button>
            <Button variant="destructive" disabled={usedBy.length > 0 || deleting} onClick={() => void confirmDelete()}>{deleting ? 'Deleting…' : 'Delete'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
