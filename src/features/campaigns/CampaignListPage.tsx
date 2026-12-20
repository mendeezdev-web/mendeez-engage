"use client"

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Check, X, Copy, MoreVertical, Pause, Pencil, Play, Plus, Search, Trash2, Eye, Megaphone } from 'lucide-react'
import { toast } from 'sonner'
import { DataBar } from '@/components/app/data-bar'
import { EmptyState } from '@/components/app/empty-state'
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
import { fmtNum, fmtRs } from '@/data/mock'
import type { Campaign } from '@/data/types'
import { campaignActions, fmtPct, fmtSendAt, pct, typeMeta, useCampaigns } from './data'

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

export default function CampaignListPage() {
  const router = useRouter()
  const all = useCampaigns()
  const [ready, setReady] = useState(false)
  const [tab, setTab] = useState<Tab>('all')
  const [query, setQuery] = useState('')
  const [toDelete, setToDelete] = useState<Campaign | null>(null)
  const [toReject, setToReject] = useState<Campaign | null>(null)

  useEffect(() => { setReady(true) }, [])

  const counts = useMemo(() => {
    const c: Record<Tab, number> = { all: all.length, active: 0, scheduled: 0, draft: 0, paused: 0, completed: 0 }
    for (const x of all) {
      if (x.status === 'active') c.active++
      else if (x.status === 'scheduled' || x.status === 'pending-approval') c.scheduled++
      else if (x.status === 'draft') c.draft++
      else if (x.status === 'paused') c.paused++
      else if (x.status === 'completed') c.completed++
    }
    return c
  }, [all])

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return all.filter((c) => {
      const inTab =
        tab === 'all' ||
        (tab === 'scheduled' ? c.status === 'scheduled' || c.status === 'pending-approval' : c.status === tab)
      return inTab && (!q || c.name.toLowerCase().includes(q) || c.channel.includes(q) || c.createdBy.toLowerCase().includes(q))
    })
  }, [all, tab, query])

  const maxRevenue = Math.max(1, ...all.map((c) => c.revenue))

  function duplicate(c: Campaign) {
    const copy = campaignActions.duplicate(c.id)
    toast.success(`Duplicated as "${copy?.name ?? 'copy'}" (draft)`)
  }
  function togglePause(c: Campaign) {
    if (c.status === 'paused') {
      campaignActions.resume(c.id)
      toast.success(`"${c.name}" resumed`)
    } else {
      campaignActions.setStatus(c.id, 'paused')
      toast.success(`"${c.name}" paused. Messages still queued will wait until you resume.`)
    }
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
            <InputGroupInput placeholder="Search by name, channel or creator" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search campaigns" />
          </InputGroup>
        }
      >
        <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
          <TabsList aria-label="Campaign status">
            {TABS.map((t) => (
              <TabsTrigger key={t.value} value={t.value} className="px-3">
                {t.label}
                <span className="ml-1 text-xs text-muted-foreground tabular-nums">{counts[t.value]}</span>
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </FilterBar>

      <SectionCard flush>
        {!ready ? (
          <TableSkeleton rows={5} columns={9} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Megaphone}
            title={query ? 'No campaigns match your search' : all.length === 0 ? 'No campaigns yet' : 'No campaigns in this tab'}
            description={query ? `Nothing matches "${query}". Check the spelling or search by channel or creator.` : all.length === 0 ? 'Campaigns you create appear here with their delivery and revenue results.' : 'Campaigns with this status appear here.'}
            action={query ? <Button variant="outline" onClick={() => setQuery('')}>Clear search</Button> : <ChannelPicker trigger={<Button><Plus /> Create campaign</Button>} />}
          />
        ) : (
          <Table stickyHeader maxHeightClassName="max-h-[calc(100vh-17rem)]" className="min-w-[1080px]">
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
                        <span className="text-xs text-muted-foreground">{c.createdBy} · <span className="tabular-nums">{c.createdAt}</span></span>
                      </div>
                    </TableCell>
                    <TableCell className="text-sm">{typeMeta[c.type].short}</TableCell>
                    <TableCell>
                      <StatusBadge status={c.status} />
                      <div className="mt-1 max-w-52 text-xs text-muted-foreground">{c.status === 'pending-approval' ? 'Waiting for manager approval' : c.rejectionReason ? `Rejected: ${c.rejectionReason}` : c.sendAt ? fmtSendAt(c.sendAt) : c.type === 'event' ? 'On trigger' : 'Not scheduled'}</div>
                    </TableCell>
                    <TableCell>
                      {started && hasOpen ? <Metric label={c.channel === 'whatsapp' ? 'Read' : c.channel === 'popup' ? 'Impressions' : 'Opened'} value={fmtNum(c.opened)} percent={pct(c.opened, base)} /> : hasOpen ? NONE : <span className="text-sm text-muted-foreground">Not tracked</span>}
                    </TableCell>
                    <TableCell>{started ? <Metric label="Clicked" value={fmtNum(c.clicked)} percent={pct(c.clicked, base)} /> : NONE}</TableCell>
                    <TableCell>{started ? <Metric label="Conversions" value={fmtNum(c.conversions)} percent={pct(c.conversions, base)} /> : NONE}</TableCell>
                    <TableCell>{started ? <Metric label="Revenue" value={fmtRs(c.revenue)} percent={pct(c.revenue, maxRevenue)} /> : NONE}</TableCell>
                    <TableCell className="text-right tabular-nums">{started ? fmtPct(pct(c.clicked, base)) : '—'}</TableCell>
                    <TableCell className="text-right tabular-nums">{started ? fmtPct(pct(c.conversions, base)) : '—'}</TableCell>
                    <TableCell className="pr-4">
                      <DropdownMenu>
                        <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label={`Actions for ${c.name}`} />}>
                          <MoreVertical />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => router.push(`/campaigns/${c.id}`)}><Eye /> View</DropdownMenuItem>
                          <DropdownMenuItem onClick={() => router.push(`/campaigns/new/${c.channel}?edit=${c.id}`)}><Pencil /> Edit</DropdownMenuItem>
                          <DropdownMenuItem onClick={() => duplicate(c)}><Copy /> Duplicate</DropdownMenuItem>
                          {c.status === 'pending-approval' && (
                            <>
                              <DropdownMenuItem onClick={() => approveCampaign(c)}><Check /> Approve</DropdownMenuItem>
                              <DropdownMenuItem onClick={() => setToReject(c)}><X /> Reject</DropdownMenuItem>
                            </>
                          )}
                          {(c.status === 'active' || c.status === 'paused' || c.status === 'scheduled') && (
                            <DropdownMenuItem onClick={() => togglePause(c)}>
                              {c.status === 'paused' ? <><Play /> Resume</> : <><Pause /> Pause</>}
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuSeparator />
                          <DropdownMenuItem variant="destructive" onClick={() => setToDelete(c)}><Trash2 /> Delete</DropdownMenuItem>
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

      <RejectCampaignDialog campaign={toReject} onClose={() => setToReject(null)} />

      <Dialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete campaign?</DialogTitle>
            <DialogDescription>
              "{toDelete?.name}" and its report will be removed. Messages already sent are not recalled. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setToDelete(null)}>Cancel</Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (toDelete) { campaignActions.remove(toDelete.id); toast.success(`"${toDelete.name}" deleted`) }
                setToDelete(null)
              }}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
