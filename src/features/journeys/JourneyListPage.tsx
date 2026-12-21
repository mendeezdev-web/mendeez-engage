"use client"

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { isWithinInterval, parseISO, startOfDay, endOfDay } from 'date-fns'
import type { DateRange } from 'react-day-picker'
import { BarChart3, Copy, FilePlus2, MoreVertical, Pause, Pencil, Play, Plus, Rocket, Search, Trash2, Undo2, Workflow } from 'lucide-react'
import { toast } from 'sonner'
import { EmptyState } from '@/components/app/empty-state'
import { FilterBar } from '@/components/app/filter-bar'
import { SectionCard } from '@/components/app/section-card'
import { TableSkeleton } from '@/components/app/table-skeleton'
import { PageHeader } from '@/components/app/page-header'
import { StatusBadge } from '@/components/app/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { fmtNum, fmtPct, fmtRs } from '@/lib/format'
import { AiDialog, TemplateDialog } from './CreateDialogs'
import { entryTypeLabel, fmtDate, fmtDateTime, nextRunOf } from './format'
import { deleteJourney, discardDraftChanges, duplicateJourney, toggleJourneyPause, useJourneyRecords } from './store'
import type { JourneyRecord } from './types'
import { DateRangeFilter } from './ui-bits'

type Tab = 'all' | 'active' | 'paused' | 'draft'

export default function JourneyListPage() {
  const router = useRouter()
  const all = useJourneyRecords()
  const [ready, setReady] = useState(false)
  useEffect(() => { setReady(true) }, [])
  const [tab, setTab] = useState<Tab>('all')
  const [q, setQ] = useState('')
  const [range, setRange] = useState<DateRange>()
  const [templateOpen, setTemplateOpen] = useState(false)
  const [aiOpen, setAiOpen] = useState(false)
  const [toDelete, setToDelete] = useState<JourneyRecord>()
  const [toDiscard, setToDiscard] = useState<JourneyRecord>()

  const counts = useMemo(() => ({
    all: all.length,
    active: all.filter((j) => j.status === 'active').length,
    paused: all.filter((j) => j.status === 'paused').length,
    draft: all.filter((j) => j.status === 'draft').length,
  }), [all])

  const rows = useMemo(() => all.filter((j) => {
    if (tab !== 'all' && j.status !== tab) return false
    if (q && !`${j.name} ${j.trigger} ${j.createdBy}`.toLowerCase().includes(q.toLowerCase())) return false
    if (range?.from) {
      const start = parseISO(j.start)
      if (Number.isNaN(start.getTime())) return false
      if (!isWithinInterval(start, { start: startOfDay(range.from), end: endOfDay(range.to ?? range.from) })) return false
    }
    return true
  }), [all, tab, q, range])

  const togglePause = (j: JourneyRecord) => {
    toast.success(toggleJourneyPause(j.id) === 'paused' ? `"${j.name}" paused` : `"${j.name}" resumed`)
  }
  const duplicate = (j: JourneyRecord) => {
    const copy = duplicateJourney(j.id)
    if (copy) { toast.success('Journey duplicated as a draft'); router.push(`/journeys/${copy.id}/edit`) }
  }

  return (
    <div>
      <PageHeader
        title="Journeys"
        description="Automated flows that start when a customer does something and send messages over time."
        actions={
          <>
            <Button variant="outline" onClick={() => setAiOpen(true)}>Draft with assistant</Button>
            <Button variant="outline" onClick={() => setTemplateOpen(true)}><FilePlus2 className="size-4" /> Create from template</Button>
            <Button nativeButton={false} render={<Link href="/journeys/new" />}><Plus className="size-4" /> Create journey</Button>
          </>
        }
      />

      <FilterBar
        actions={
          <>
            <DateRangeFilter value={range} onChange={setRange} placeholder="Start date" />
            <InputGroup className="w-64">
              <InputGroupAddon><Search className="size-4" /></InputGroupAddon>
              <InputGroupInput aria-label="Search journeys" placeholder="Search journeys" value={q} onChange={(e) => setQ(e.target.value)} />
            </InputGroup>
          </>
        }
      >
        <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
          <TabsList aria-label="Filter by status">
            <TabsTrigger value="all">All <span className="tabular-nums">{counts.all}</span></TabsTrigger>
            <TabsTrigger value="active">Active <span className="tabular-nums">{counts.active}</span></TabsTrigger>
            <TabsTrigger value="paused">Paused <span className="tabular-nums">{counts.paused}</span></TabsTrigger>
            <TabsTrigger value="draft">Draft <span className="tabular-nums">{counts.draft}</span></TabsTrigger>
          </TabsList>
        </Tabs>
      </FilterBar>

      <SectionCard flush>
        {!ready ? <TableSkeleton rows={4} columns={9} /> : (
        <Table stickyHeader maxHeightClassName="max-h-[calc(100vh-18rem)]">
          <TableHeader>
            <TableRow>
              <TableHead className="min-w-56">Journey</TableHead>
              <TableHead>Entry type</TableHead>
              <TableHead>Start and end</TableHead>
              <TableHead>Created by</TableHead>
              <TableHead className="text-right">Entered</TableHead>
              <TableHead className="text-right">Converted</TableHead>
              <TableHead className="text-right">Revenue</TableHead>
              <TableHead className="text-right">CTR</TableHead>
              <TableHead className="text-right">CVR</TableHead>
              <TableHead className="w-10"><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((j) => {
              const next = nextRunOf(j)
              const hasData = j.status !== 'draft'
              return (
                <TableRow key={j.id}>
                  <TableCell className="whitespace-normal">
                    <Link href={j.status === 'draft' ? `/journeys/new?draft=${j.id}` : `/journeys/${j.id}`} className="font-medium hover:underline">{j.name}</Link>
                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      <StatusBadge status={j.status} />
                      {j.unpublishedChanges && <Badge variant="secondary">Unpublished changes</Badge>}
                      {j.aiPrompt && <Badge variant="outline">Assistant draft</Badge>}
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">{j.trigger}</p>
                  </TableCell>
                  <TableCell className="whitespace-normal">
                    <Badge variant="outline">{entryTypeLabel(j.type)}</Badge>
                    <p className="mt-1 text-xs text-muted-foreground">{next ? `Next run ${fmtDateTime(next)}` : j.status === 'paused' ? 'Paused' : j.type === 'event' ? 'On event' : '—'}</p>
                  </TableCell>
                  <TableCell className="text-sm">
                    {fmtDate(j.start)}
                    <p className="text-xs text-muted-foreground">to {j.end ? fmtDate(j.end) : 'no end date'}</p>
                  </TableCell>
                  <TableCell>{j.createdBy}</TableCell>
                  <TableCell className="text-right tabular-nums">{hasData ? fmtNum(j.entered) : '—'}</TableCell>
                  <TableCell className="text-right tabular-nums">{hasData ? fmtNum(j.converted) : '—'}</TableCell>
                  <TableCell className="text-right tabular-nums">{hasData ? fmtRs(j.revenue) : '—'}</TableCell>
                  <TableCell className="text-right tabular-nums">{'–'}</TableCell>
                  <TableCell className="text-right tabular-nums">{hasData ? fmtPct(j.converted, j.entered) : '—'}</TableCell>
                  <TableCell>
                    <DropdownMenu>
                      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`Actions for ${j.name}`} />}><MoreVertical className="size-4" aria-hidden /></DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-52">
                        {j.status !== 'draft' && <DropdownMenuItem render={<Link href={`/journeys/${j.id}`} />}><BarChart3 className="size-4" /> View report</DropdownMenuItem>}
                        <DropdownMenuItem render={<Link href={`/journeys/${j.id}/edit`} />}><Workflow className="size-4" /> Open builder</DropdownMenuItem>
                        <DropdownMenuItem render={<Link href={`/journeys/new?draft=${j.id}&step=1`} />}><Pencil className="size-4" /> {j.status === 'draft' ? 'Continue setup' : 'Edit settings'}</DropdownMenuItem>
                        {j.unpublishedChanges && (
                          <>
                            <DropdownMenuItem render={<Link href={`/journeys/${j.id}/edit`} />}><Rocket className="size-4" /> Review and publish changes</DropdownMenuItem>
                            <DropdownMenuItem onClick={() => setToDiscard(j)}><Undo2 className="size-4" /> Discard unpublished changes</DropdownMenuItem>
                          </>
                        )}
                        {j.status !== 'draft' && (
                          <DropdownMenuItem onClick={() => togglePause(j)}>
                            {j.status === 'paused' ? <><Play className="size-4" /> Resume</> : <><Pause className="size-4" /> Pause</>}
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem onClick={() => duplicate(j)}><Copy className="size-4" /> Duplicate</DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem variant="destructive" onClick={() => setToDelete(j)}><Trash2 className="size-4" /> Delete</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              )
            })}
            {rows.length === 0 && (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={10}>
                  {all.length === 0
                    ? <EmptyState icon={Workflow} title="No journeys yet" description="Start from one of the ready-made flow templates, or build your own." action={<Button onClick={() => setTemplateOpen(true)}><FilePlus2 className="size-4" /> Create from template</Button>} />
                    : <EmptyState icon={Workflow} title="No journeys match these filters" description="Nothing fits the current tab, search or date range." action={<Button variant="outline" onClick={() => { setTab('all'); setQ(''); setRange(undefined) }}>Clear filters</Button>} />}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
        )}
      </SectionCard>

      <TemplateDialog open={templateOpen} onOpenChange={setTemplateOpen} />
      <AiDialog open={aiOpen} onOpenChange={setAiOpen} />
      <Dialog open={!!toDiscard} onOpenChange={(o) => !o && setToDiscard(undefined)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Discard unpublished changes?</DialogTitle>
            <DialogDescription>{`Your edits to "${toDiscard?.name}" will be lost. The live version stays as it is.`}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setToDiscard(undefined)}>Keep editing</Button>
            <Button variant="destructive" onClick={() => { if (toDiscard) { discardDraftChanges(toDiscard.id); toast.success('Unpublished changes discarded') } setToDiscard(undefined) }}>Discard changes</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={!!toDelete} onOpenChange={(o) => !o && setToDelete(undefined)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete this journey?</DialogTitle>
            <DialogDescription>
              {toDelete?.status === 'active'
                ? `"${toDelete.name}" is live. Deleting it removes ${fmtNum(toDelete.entered)} customers' progress. Pause it instead if you only want to stop new entries.`
                : `"${toDelete?.name}" will be deleted permanently.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setToDelete(undefined)}>Cancel</Button>
            <Button variant="destructive" onClick={() => { if (toDelete) { deleteJourney(toDelete.id); toast.success('Journey deleted') } setToDelete(undefined) }}>Delete journey</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
