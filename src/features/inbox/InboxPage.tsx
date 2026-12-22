"use client"

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { CheckCircle2, Inbox as InboxIcon, Link2, MessageSquarePlus, PanelRight, RotateCcw, Search, Tag, X } from 'lucide-react'
import { EmptyState } from '@/components/app/empty-state'
import { ErrorState } from '@/components/app/error-state'
import { PageHeader } from '@/components/app/page-header'
import { SimpleSelect } from '@/components/app/simple-select'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { api, useApiQuery, withQuery } from '@/lib/api-client'
import { cn } from '@/lib/utils'
import { ChannelTag, channelIcon, channelLabel } from './channels'
import { Composer } from './Composer'
import { LinkCustomerDialog } from './LinkCustomerDialog'
import { suggestedTags, type InboxMeta, type ListResponse, type ListRow, type ThreadResponse } from './data'
import { ProfilePanel } from './ProfilePanel'
import { ThreadView } from './ThreadView'
import { InlineText } from './urdu'
import { usePolled } from './usePolled'

type Tab = 'open' | 'mine' | 'unassigned' | 'bot' | 'closed'
const TAB_QUERY: Record<Tab, { status: string; assignee?: string }> = {
  open: { status: 'open,bot' },
  mine: { status: 'open,bot', assignee: 'me' },
  unassigned: { status: 'open,bot', assignee: 'none' },
  bot: { status: 'bot' },
  closed: { status: 'closed' },
}
const PAGE_SIZE = 30
const initials = (n: string) => n.split(' ').map((p) => p[0]).slice(0, 2).join('')
const API = '/api/admin/inbox'

function shortTime(at: string, now: Date) {
  const d = new Date(at)
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

function fmtLeft(closesAt: string, now: Date) {
  const ms = new Date(closesAt).getTime() - now.getTime()
  return ms <= 0 ? null : { text: `${Math.floor(ms / 3_600_000)}h ${String(Math.floor((ms % 3_600_000) / 60_000)).padStart(2, '0')}m`, soon: ms < 3 * 3_600_000 }
}

export default function InboxPage() {
  const [tab, setTab] = useState<Tab>('open')
  const [channel, setChannel] = useState('all')
  const [tagFilter, setTagFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [debounced, setDebounced] = useState('')
  const [page, setPage] = useState(1)
  const [selectedKey, setSelectedKey] = useState('')
  const [profileOpen, setProfileOpen] = useState(false)
  const [linkOpen, setLinkOpen] = useState(false)
  const [newTag, setNewTag] = useState('')
  const [now, setNow] = useState(() => new Date(0))
  const readMark = useRef('')

  useEffect(() => { setNow(new Date()); const i = setInterval(() => setNow(new Date()), 60_000); return () => clearInterval(i) }, [])
  useEffect(() => { const t = setTimeout(() => { setDebounced(query.trim()); setPage(1) }, 300); return () => clearTimeout(t) }, [query])

  const meta = useApiQuery<InboxMeta>(`${API}/meta`).data
  const listUrl = withQuery(`${API}/customers`, { ...TAB_QUERY[tab], channel: channel === 'all' ? undefined : channel, tag: tagFilter === 'all' ? undefined : tagFilter, q: debounced || undefined, page, pageSize: PAGE_SIZE })
  const list = usePolled<ListResponse>(listUrl, { keepPrevious: true })
  const thread = usePolled<ThreadResponse>(selectedKey ? `${API}/customers/${selectedKey}` : null)

  const rows = list.data?.rows ?? []
  const counts = list.data?.counts
  const team = meta?.team ?? []
  const memberName = (id: string | null) => (id ? team.find((m) => m.id === id)?.name ?? 'Someone' : undefined)
  const allTags = useMemo(() => [...new Set([...(meta?.tags ?? []), ...suggestedTags])].sort(), [meta?.tags])
  const filtered = tab !== 'open' || channel !== 'all' || tagFilter !== 'all' || debounced !== ''
  const noConversationsAtAll = !list.loading && !list.error && !filtered && (list.data?.total ?? 0) === 0

  // opening a customer marks all their conversations read (once per change of the unread count)
  const t = thread.data
  useEffect(() => {
    if (!t || t.key !== selectedKey || t.unread === 0) return
    const mark = `${t.key}:${t.unread}`
    if (readMark.current === mark) return
    readMark.current = mark
    void api.post(`${API}/customers/${t.key}/read`).then(() => void list.reload())
  }, [t, selectedKey, list])

  function changed() { void thread.reload(); void list.reload() }

  async function patch(body: Record<string, unknown>, ok: string) {
    if (!t) return
    const r = await api.patch(`${API}/customers/${t.key}`, body)
    if (r.ok) { toast.success(ok); changed() } else toast.error(r.error)
  }
  const toggleTag = (tag: string) => t && void patch({ tags: t.tags.includes(tag) ? t.tags.filter((x) => x !== tag) : [...t.tags, tag] }, 'Tags updated')
  function addTag() {
    const v = newTag.trim()
    if (!v || !t) return
    setNewTag('')
    if (!t.tags.includes(v)) void patch({ tags: [...t.tags, v] }, 'Tag added')
  }
  function toggleClosed() {
    if (!t) return
    const closing = t.status !== 'closed'
    void patch({ status: closing ? 'closed' : 'open' }, closing ? 'Conversation closed' : 'Conversation re-opened')
  }
  function reset() { setTab('open'); setChannel('all'); setTagFilter('all'); setQuery(''); setPage(1) }

  const unreadTotal = counts?.unread ?? 0
  const name = t ? t.customer.displayName || t.customer.name || t.customer.phone || t.customer.email || 'Unknown sender' : ''
  const replyOnly = new Set((meta?.channels ?? []).filter((c) => c.replyOnly).map((c) => c.id))
  const canLink = !!t && t.customer.unlinked && t.conversations.some((c) => replyOnly.has(c.channel))
  const windows = (t?.channels ?? []).filter((c) => c.windowOpen !== null && (c.conversationId || c.lastInboundAt))
  const from = (page - 1) * PAGE_SIZE + 1
  const to = Math.min(page * PAGE_SIZE, list.data?.total ?? 0)

  return (
    <div>
      <PageHeader
        title="Inbox"
        description="Every customer in one thread across WhatsApp, SMS, email, Instagram, Messenger and website live chat, linked to the profile and order history, including the campaign and order messages we sent. The chatbot answers first and hands over to a person."
        actions={<p className="text-sm text-muted-foreground tabular-nums" aria-live="polite">{unreadTotal} unread · {counts?.unassigned ?? 0} unassigned</p>}
      />

      {noConversationsAtAll ? (
        <Card>
          <EmptyState
            icon={InboxIcon}
            className="py-20"
            title="No conversations yet"
            description="Messages from customers arrive here once WhatsApp, SMS, email, Instagram, Messenger or live chat is connected."
            action={<Button variant="outline" nativeButton={false} render={<Link href="/settings/channels" />}>Connect a channel</Button>}
          />
        </Card>
      ) : (
      <Card className="grid h-[calc(100vh-12rem)] min-h-[520px] grid-cols-[320px_minmax(0,1fr)] gap-0 py-0 xl:grid-cols-[320px_minmax(0,1fr)_300px]">
        {/* Customer list */}
        <div className="flex min-h-0 flex-col border-r">
          <div className="space-y-2 p-3">
            <div className="relative">
              <Search aria-hidden className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground" />
              <Input aria-label="Search conversations" className="pl-8" type="search" placeholder="Search name, phone, email or message" value={query} onChange={(e) => setQuery(e.target.value)} />
            </div>
            <Tabs value={tab} onValueChange={(v) => { setTab(v as Tab); setPage(1) }} aria-label="Conversation filter">
              <TabsList className="w-full">
                <TabsTrigger value="open">Open <span className="text-muted-foreground tabular-nums">{counts?.open ?? 0}</span></TabsTrigger>
                <TabsTrigger value="mine">Mine <span className="text-muted-foreground tabular-nums">{counts?.mine ?? 0}</span></TabsTrigger>
                <TabsTrigger value="unassigned">Unassigned <span className="text-muted-foreground tabular-nums">{counts?.unassigned ?? 0}</span></TabsTrigger>
              </TabsList>
            </Tabs>
            <div className="flex gap-2">
              <Tabs value={tab === 'bot' || tab === 'closed' ? tab : ''} onValueChange={(v) => { setTab(v as Tab); setPage(1) }} className="flex-1">
                <TabsList className="w-full">
                  <TabsTrigger value="bot">Chatbot <span className="text-muted-foreground tabular-nums">{counts?.bot ?? 0}</span></TabsTrigger>
                  <TabsTrigger value="closed">Closed <span className="text-muted-foreground tabular-nums">{counts?.closed ?? 0}</span></TabsTrigger>
                </TabsList>
              </Tabs>
            </div>
            <div className="flex gap-2">
              <SimpleSelect aria-label="Filter by channel" className="flex-1" value={channel} onChange={(v) => { setChannel(v); setPage(1) }} options={[{ value: 'all', label: 'All channels' }, ...(meta?.channels ?? []).map((c) => ({ value: c.id, label: c.label }))]} />
              <SimpleSelect aria-label="Filter by tag" className="flex-1" value={tagFilter} onChange={(v) => { setTagFilter(v); setPage(1) }} options={[{ value: 'all', label: 'All tags' }, ...allTags.map((x) => ({ value: x, label: x }))]} />
            </div>
          </div>
          <ScrollArea className="min-h-0 flex-1 border-t">
            {list.loading && !list.data ? (
              <div className="space-y-3 p-3" aria-busy="true" aria-label="Loading conversations">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-16 w-full" />)}</div>
            ) : list.error ? (
              <ErrorState title="Could not load conversations" description={list.error} onRetry={() => void list.reload()} />
            ) : rows.length === 0 ? (
              <EmptyState icon={InboxIcon} className="py-16" title="No conversations match" description="No conversation fits this filter or search." action={<Button variant="outline" onClick={reset}>Clear filters</Button>} />
            ) : (
              <ul>
                {rows.map((c) => <Row key={c.key} c={c} now={now} active={c.key === selectedKey} assignee={memberName(c.assignedTo)} onOpen={() => { setSelectedKey(c.key); readMark.current = '' }} />)}
              </ul>
            )}
          </ScrollArea>
          {(list.data?.total ?? 0) > PAGE_SIZE && (
            <div className="flex items-center justify-between gap-2 border-t p-2 text-xs text-muted-foreground">
              <span className="tabular-nums">{from}–{to} of {list.data?.total}</span>
              <span className="flex gap-1">
                <Button variant="outline" size="sm" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
                <Button variant="outline" size="sm" disabled={to >= (list.data?.total ?? 0)} onClick={() => setPage((p) => p + 1)}>Next</Button>
              </span>
            </div>
          )}
          {list.stale && list.data && <p role="status" className="border-t px-3 py-1.5 text-xs text-warning">Could not refresh. Showing the last result.</p>}
        </div>

        {/* Thread */}
        <div className="flex min-h-0 min-w-0 flex-col">
          {!selectedKey ? (
            <EmptyState
              icon={MessageSquarePlus}
              className="flex-1 justify-center"
              title="Select a customer"
              description="Their conversations on every channel show up here as one thread."
              action={rows[0] ? <Button variant="outline" onClick={() => setSelectedKey(rows[0]!.key)}>Open the latest conversation</Button> : undefined}
            />
          ) : thread.loading && !t ? (
            <div className="flex-1 space-y-4 p-4" aria-busy="true" aria-label="Loading conversation">
              <Skeleton className="h-9 w-48" />
              <Skeleton className="h-12 w-2/3" />
              <Skeleton className="ml-auto h-12 w-1/2" />
              <Skeleton className="h-12 w-3/5" />
            </div>
          ) : !t ? (
            <ErrorState className="flex-1 justify-center" title="Could not load this conversation" description={thread.error} onRetry={() => void thread.reload()} />
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 border-b p-3">
                <Avatar className="size-9"><AvatarFallback>{initials(name)}</AvatarFallback></Avatar>
                <div className="mr-auto min-w-0">
                  <h2 className="truncate text-sm font-medium">{name}</h2>
                  <p className="truncate text-xs text-muted-foreground tabular-nums">{[t.customer.phone, t.customer.email].filter(Boolean).join(' · ')}</p>
                </div>
                <SimpleSelect
                  aria-label="Assigned to"
                  className="w-40"
                  value={t.assignedTo ?? 'none'}
                  onChange={(v) => void patch({ assignedTo: v === 'none' ? null : v }, v === 'none' ? 'Conversation unassigned' : `Assigned to ${memberName(v) ?? 'agent'}`)}
                  options={[{ value: 'none', label: 'Unassigned' }, ...(t.assignedTo && !team.some((m) => m.id === t.assignedTo) ? [{ value: t.assignedTo, label: 'Someone else' }] : []), ...team.map((m) => ({ value: m.id, label: m.name }))]}
                />
                <Popover>
                  <PopoverTrigger render={<Button variant="outline" />}><Tag /> Tags {t.tags.length > 0 && <Badge variant="secondary" className="tabular-nums">{t.tags.length}</Badge>}</PopoverTrigger>
                  <PopoverContent align="end" className="w-64">
                    <p className="text-sm font-medium">Tag this customer</p>
                    <div className="space-y-2">
                      {[...new Set([...allTags, ...t.tags])].map((x) => (
                        <div key={x} className="flex items-center gap-2">
                          <Checkbox id={`tag-${x}`} checked={t.tags.includes(x)} onCheckedChange={() => toggleTag(x)} />
                          <Label htmlFor={`tag-${x}`}>{x}</Label>
                        </div>
                      ))}
                    </div>
                    <div className="flex gap-2">
                      <Input aria-label="New tag" placeholder="New tag" maxLength={40} value={newTag} onChange={(e) => setNewTag(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addTag()} />
                      <Button variant="outline" onClick={addTag}>Add tag</Button>
                    </div>
                  </PopoverContent>
                </Popover>
                {canLink && <Button variant="outline" onClick={() => setLinkOpen(true)}><Link2 /> Link to customer</Button>}
                <Button variant="outline" onClick={toggleClosed}>
                  {t.status !== 'closed' ? <><CheckCircle2 /> Close</> : <><RotateCcw /> Re-open</>}
                </Button>
                <Button variant="outline" size="icon" className="xl:hidden" aria-label="Show customer profile" onClick={() => setProfileOpen(true)}><PanelRight /></Button>
              </div>

              {t.tags.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 border-b px-3 py-2">
                  {t.tags.map((x) => (
                    <Badge key={x} variant="secondary" className="gap-1 pr-0.5">{x}<Button type="button" variant="ghost" size="icon-xs" className="size-5" aria-label={`Remove tag ${x}`} onClick={() => toggleTag(x)}><X className="size-3" /></Button></Badge>
                  ))}
                </div>
              )}

              {/* handler + per-channel indicators; the 24-hour window shows only for channels that have one (WhatsApp) */}
              <div className="flex flex-wrap items-center gap-2 border-b bg-muted/40 px-3 py-2 text-xs">
                {t.status === 'bot' ? <Badge variant="secondary">Chatbot is answering</Badge> : <Badge variant="outline">Handled by {memberName(t.assignedTo) ?? 'a person'}</Badge>}
                {t.conversations.map((c) => <ChannelTag key={c.id} channel={c.channel} />)}
                {windows.map((w) => {
                  const left = w.windowOpen && w.windowClosesAt ? fmtLeft(w.windowClosesAt, now) : null
                  return (
                    <Badge key={w.channel} variant={left ? (left.soon ? 'warning' : 'success') : 'destructive'} className="tabular-nums">
                      {left ? `${w.label} 24-hour window open, ${left.text} left` : w.composer.templates ? `${w.label} 24-hour window closed, templates only` : `${w.label} 24-hour window closed, reply blocked`}
                    </Badge>
                  )
                })}
                {t.customer.unlinked && <Badge variant="warning">Unlinked</Badge>}
                {t.campaign && <Badge variant="outline">From campaign: {t.campaign.name}</Badge>}
                {thread.stale && <Badge variant="warning">Could not refresh</Badge>}
              </div>

              <ScrollArea className="min-h-0 flex-1">
                <ThreadView items={t.timeline} customer={name} now={now} truncated={t.truncated} />
              </ScrollArea>

              <div className="space-y-2 border-t p-3">
                <Composer thread={t} meta={meta} now={now} onChanged={changed} />
              </div>
            </>
          )}
        </div>

        {/* Profile side panel (xl+) */}
        <div className="hidden min-h-0 border-l xl:block">
          {t ? <ScrollArea className="h-full"><ProfilePanel thread={t} onLink={canLink ? () => setLinkOpen(true) : undefined} /></ScrollArea> : null}
        </div>
      </Card>
      )}

      {t && <LinkCustomerDialog open={linkOpen} onOpenChange={setLinkOpen} threadKey={t.key} who={name} onLinked={(id) => { setSelectedKey(id); readMark.current = ''; changed() }} />}

      <Sheet open={profileOpen} onOpenChange={setProfileOpen}>
        <SheetContent>
          <SheetHeader><SheetTitle>Customer</SheetTitle></SheetHeader>
          <ScrollArea className="min-h-0 flex-1">{t && <ProfilePanel thread={t} onLink={canLink ? () => { setProfileOpen(false); setLinkOpen(true) } : undefined} />}</ScrollArea>
        </SheetContent>
      </Sheet>
    </div>
  )
}

function Row({ c, now, active, assignee, onOpen }: { c: ListRow; now: Date; active: boolean; assignee: string | undefined; onOpen: () => void }) {
  const LastIcon = channelIcon(c.lastChannel)
  return (
    <li className="border-b last:border-b-0">
      <button
        type="button"
        onClick={onOpen}
        aria-current={active ? 'true' : undefined}
        className={cn('flex w-full flex-col gap-1 border-l-2 border-transparent px-3 py-2.5 text-left outline-none transition-colors duration-150 hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset', active && 'border-primary bg-accent hover:bg-accent')}
      >
        <span className="flex items-center justify-between gap-2">
          <span className={cn('truncate text-sm', c.unread ? 'font-semibold' : 'font-medium')}>{c.name}</span>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{shortTime(c.lastMessageAt, now)}</span>
        </span>
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <LastIcon className="size-3.5 shrink-0" aria-label={`Last message on ${channelLabel(c.lastChannel)}`} />
          <span className="line-clamp-1">{c.preview.direction === 'out' ? 'You: ' : ''}<InlineText text={c.preview.text} /></span>
        </span>
        <span className="flex flex-wrap items-center gap-1">
          {c.channels.map((ch) => <ChannelTag key={ch.conversationId} channel={ch.channel} iconOnly />)}
          {c.unlinked && <Badge variant="warning">Unlinked</Badge>}
          {c.status === 'bot' ? <Badge variant="secondary">Chatbot</Badge> : c.status === 'closed' ? <Badge variant="outline">Closed</Badge> : c.assignedTo ? <Badge variant="outline">{assignee?.split(' ')[0]}</Badge> : <Badge variant="warning">Unassigned</Badge>}
          {c.tags.slice(0, 1).map((x) => <Badge key={x} variant="outline">{x}</Badge>)}
          {c.tags.length > 1 && <Badge variant="outline">+{c.tags.length - 1}</Badge>}
          {c.unread > 0 && <Badge className="ml-auto tabular-nums"><span className="sr-only">Unread messages: </span>{c.unread}</Badge>}
        </span>
      </button>
    </li>
  )
}
