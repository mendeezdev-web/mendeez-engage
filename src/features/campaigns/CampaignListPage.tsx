"use client"

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Check, X, Ban, Copy, MoreVertical, Pause, Pencil, Play, Plus, Search, Trash2, Eye, Megaphone } from 'lucide-react'
import { toast } from 'sonner'
import { DataBar } from '@/components/app/data-bar'
import { EmptyState } from '@/components/app/empty-state'
import { ErrorState } from '@/components/app/error-state'
import { FilterBar } from '@/components/app/filter-bar'
import { PageHeader } from '@/components/app/page-header'
import { ChannelBadge } from '@/components/app/channel'
import { ChannelPicker } from '@/components/app/channel-picker'
import { SectionCard } from '@/components/app/section-card'
import { StatusBadge } from '@/components/app/status-badge'
import { TableSkeleton } from '@/components/app/table-skeleton'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { approveCampaign, RejectCampaignDialog } from './approval'
import { fmtNum, fmtRs } from '@/lib/format'
import { api, useApiQuery, withQuery } from '@/lib/api-client'
import { campaignAction, fmtCreated, scheduleText, type CampaignList, type CampaignSummary } from './api'
import { fmtRate, pct, typeMeta } from './data'

type Tab = 'all' | 'active' | 'scheduled' | 'draft' | 'paused' | 'completed'

const TABS: { value: Tab; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'scheduled', label: 'Scheduled' },
  { value: 'draft', label: 'Draft' },
  { value: 'paused', label: 'Paused' },
  { value: 'completed', label: 'Completed' },
]

function Metric({ label, value, percent }: { label: string; value: string; percent: number | null }) {
  return (
    <div className="w-28">
      <div className="flex items-baseline justify-between gap-1 text-xs">
        <span className="font-medium tabular-nums">{value}</span>
        {percent !== null && <span className="text-muted-foreground tabular-nums">{percent.toFixed(0)}%</span>}
      </div>
      <DataBar className="mt-1 w-full" label={label} value={percent === null ? 0 : Math.min(100, percent)} />
    </div>
  )
}

const NONE = <span className="text-sm text-muted-foreground">—</span>

const PAGE_SIZE = 25
const EDITABLE = ['draft', 'pending-approval', 'scheduled']

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value)
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t) }, [value, ms])
  return v
}

export default function CampaignListPage() {
  const router = useRouter()
  const [tab, setTab] = useState<Tab>('all')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const [toDelete, setToDelete] = useState<CampaignSummary | null>(null)
  const [toCancel, setToCancel] = useState<CampaignSummary | null>(null)
  const [toReject, setToReject] = useState<CampaignSummary | null>(null)
  const [busy, setBusy] = useState(false)
  const search = useDebounced(query.trim(), 300)

  const q = useApiQuery<CampaignList>(withQuery('/api/admin/campaigns', { status: tab === 'all' ? undefined : tab, q: search, limit: PAGE_SIZE, offset: page * PAGE_SIZE }))
  const rows = q.data?.campaigns ?? []
  const counts = q.data?.counts
  const total = q.data?.total ?? 0
  const maxRevenue = Math.max(1, ...rows.map((c) => c.revenue))
  const filtered = !!search || tab !== 'all'

  async function run(c: CampaignSummary, action: 'pause' | 'resume' | 'cancel' | 'duplicate', done: string) {
    setBusy(true)
    const r = await campaignAction<{ name?: string }>(c.id, action)
    setBusy(false)
    if (!r.ok) { toast.error(r.error); return }
    toast.success(action === 'duplicate' ? `Duplicated as "${r.data.name ?? 'copy'}" (draft)` : done)
    q.reload()
  }
  async function remove(c: CampaignSummary) {
    setBusy(true)
    const r = await api.del(`/api/admin/campaigns/${c.id}`)
    setBusy(false)
    setToDelete(null)
    if (!r.ok) { toast.error(r.error); return }
    toast.success(`"${c.name}" deleted`)
    q.reload()
  }

  return (
    <>
      <PageHeader
        title="Campaigns"
        description="One-off, event-triggered and periodic sends to a segment, on any channel."
        actions={
          <ChannelPicker trigger={<Button><Plus /> Create campaign</Button>} />
        }
      />

      <FilterBar
        sticky={false}
        actions={
          <InputGroup className="w-72">
            <InputGroupAddon><Search /></InputGroupAddon>
            <InputGroupInput placeholder="Search by name" value={query} onChange={(e) => { setQuery(e.target.value); setPage(0) }} aria-label="Search campaigns" />
          </InputGroup>
        }
      >
        <Tabs value={tab} onValueChange={(v) => { setTab(v as Tab); setPage(0) }}>
          <TabsList aria-label="Campaign status">
            {TABS.map((t) => (
              <TabsTrigger key={t.value} value={t.value} className="px-3">
                {t.label}
                {counts && <span className="ml-1 text-xs text-muted-foreground tabular-nums">{counts[t.value]}</span>}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </FilterBar>

      <SectionCard flush>
        {q.loading && !q.data ? (
          <TableSkeleton rows={5} columns={9} />
        ) : q.error && !q.data ? (
          <ErrorState title="Could not load campaigns" description={q.error} onRetry={q.reload} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Megaphone}
            title={search ? 'No campaigns match your search' : !filtered ? 'No campaigns yet' : 'No campaigns in this tab'}
            description={search ? `Nothing matches "${search}". Check the spelling.` : !filtered ? 'Campaigns you create appear here with their delivery and revenue results.' : 'Campaigns with this status appear here.'}
            action={search ? <Button variant="outline" onClick={() => setQuery('')}>Clear search</Button> : <ChannelPicker trigger={<Button><Plus /> Create campaign</Button>} />}
          />
        ) : (
          <Table stickyHeader maxHeightClassName="max-h-[calc(100vh-17rem)]" className="min-w-[1080px]" aria-busy={q.loading || undefined}>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Campaign</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Opened / impressions</TableHead>
                <TableHead>Clicked</TableHead>
                <TableHead>Conversions</TableHead>
                <TableHead>Revenue</TableHead>
                <TableHead className="text-right">CTR</TableHead>
                <TableHead className="text-right">CVR</TableHead>
                <TableHead className="w-12 pr-4"><span className="sr-only">Actions</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((c) => {
                const base = c.delivered || c.sent
                const hasOpen = c.channel !== 'sms'
                const started = c.sent > 0
                return (
                  <TableRow key={c.id}>
                    <TableCell className="pl-4">
                      <Link href={`/campaigns/${c.id}`} className="font-medium hover:underline focus-visible:underline focus-visible:outline-none">{c.name}</Link>
                      <div className="mt-1 flex items-center gap-2">
                        <ChannelBadge channel={c.channel} />
                        <span className="text-xs text-muted-foreground">{c.createdBy} · <span className="tabular-nums">{fmtCreated(c.createdAt)}</span></span>
                      </div>
                    </TableCell>
                    <TableCell className="text-sm">{typeMeta[c.type].short}</TableCell>
                    <TableCell>
                      <StatusBadge status={c.status} />
                      <div className="mt-1 max-w-52 text-xs text-muted-foreground">{c.status === 'pending-approval' ? 'Waiting for manager approval' : c.status === 'failed' ? 'Sending failed. See notifications.' : c.rejectionReason && c.status === 'draft' ? `Rejected: ${c.rejectionReason}` : scheduleText(c)}</div>
                    </TableCell>
                    <TableCell>
                      {started && hasOpen ? <Metric label={c.channel === 'whatsapp' ? 'Read' : c.channel === 'popup' ? 'Impressions' : 'Opened'} value={fmtNum(c.opened)} percent={pct(c.opened, base)} /> : hasOpen ? NONE : <span className="text-sm text-muted-foreground">Not tracked</span>}
                    </TableCell>
                    <TableCell>{started ? <Metric label="Clicked" value={fmtNum(c.clicked)} percent={pct(c.clicked, base)} /> : NONE}</TableCell>
                    <TableCell>{started ? <Metric label="Conversions" value={fmtNum(c.conversions)} percent={pct(c.conversions, base)} /> : NONE}</TableCell>
                    <TableCell>{started ? <Metric label="Revenue" value={fmtRs(c.revenue)} percent={pct(c.revenue, maxRevenue)} /> : NONE}</TableCell>
                    <TableCell className="text-right tabular-nums">{started ? fmtRate(c.clicked, base) : '—'}</TableCell>
                    <TableCell className="text-right tabular-nums">{started ? fmtRate(c.conversions, base) : '—'}</TableCell>
                    <TableCell className="pr-4">
                      <DropdownMenu>
                        <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label={`Actions for ${c.name}`} />}>
                          <MoreVertical />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => router.push(`/campaigns/${c.id}`)}><Eye /> View</DropdownMenuItem>
                          {EDITABLE.includes(c.status) && <DropdownMenuItem onClick={() => router.push(`/campaigns/new/${c.channel}?edit=${c.id}`)}><Pencil /> Edit</DropdownMenuItem>}
                          <DropdownMenuItem disabled={busy} onClick={() => run(c, 'duplicate', '')}><Copy /> Duplicate</DropdownMenuItem>
                          {c.status === 'pending-approval' && (
                            <>
                              <DropdownMenuItem onClick={() => approveCampaign(c, q.reload)}><Check /> Approve</DropdownMenuItem>
                              <DropdownMenuItem onClick={() => setToReject(c)}><X /> Reject</DropdownMenuItem>
                            </>
                          )}
                          {c.status === 'paused' && <DropdownMenuItem disabled={busy} onClick={() => run(c, 'resume', `"${c.name}" resumed`)}><Play /> Resume</DropdownMenuItem>}
                          {(c.status === 'active' || c.status === 'sending' || c.status === 'scheduled') && (
                            <DropdownMenuItem disabled={busy} onClick={() => run(c, 'pause', `"${c.name}" paused. Messages still queued will wait until you resume.`)}><Pause /> Pause</DropdownMenuItem>
                          )}
                          {['active', 'sending', 'scheduled', 'paused', 'pending-approval'].includes(c.status) && <DropdownMenuItem onClick={() => setToCancel(c)}><Ban /> Cancel campaign</DropdownMenuItem>}
                          {c.status === 'draft' && (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem variant="destructive" onClick={() => setToDelete(c)}><Trash2 /> Delete</DropdownMenuItem>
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
        {total > PAGE_SIZE && (
          <div className="flex items-center justify-between border-t px-4 py-3 text-sm">
            <span className="text-muted-foreground tabular-nums">{page * PAGE_SIZE + 1}–{Math.min(total, (page + 1) * PAGE_SIZE)} of {total}</span>
            <div className="flex gap-2">
              <Button variant="outline" disabled={page === 0 || q.loading} onClick={() => setPage((p) => p - 1)}>Previous</Button>
              <Button variant="outline" disabled={(page + 1) * PAGE_SIZE >= total || q.loading} onClick={() => setPage((p) => p + 1)}>Next</Button>
            </div>
          </div>
        )}
      </SectionCard>

      <RejectCampaignDialog campaign={toReject} onClose={() => setToReject(null)} onDone={q.reload} />

      <Dialog open={!!toCancel} onOpenChange={(o) => !o && setToCancel(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel this campaign?</DialogTitle>
            <DialogDescription>
              Messages of "{toCancel?.name}" that have not been sent yet are dropped. Messages already sent are not recalled. A cancelled campaign cannot be restarted: duplicate it to send it again.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setToCancel(null)}>Keep it</Button>
            <Button variant="destructive" disabled={busy} onClick={() => { const c = toCancel; setToCancel(null); if (c) void run(c, 'cancel', `"${c.name}" cancelled`) }}>Cancel campaign</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete campaign?</DialogTitle>
            <DialogDescription>
              The draft "{toDelete?.name}" will be removed. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setToDelete(null)}>Cancel</Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => { if (toDelete) void remove(toDelete) }}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
