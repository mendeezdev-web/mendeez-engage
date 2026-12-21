"use client"

import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { CheckCircle2, Inbox as InboxIcon, MessageSquarePlus, PanelRight, RotateCcw, Search, Send, Tag, UserCheck, X } from 'lucide-react'
import { EmptyState } from '@/components/app/empty-state'
import { PageHeader } from '@/components/app/page-header'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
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
import { Textarea } from '@/components/ui/textarea'
import Link from 'next/link'
import { templates } from '@/data/collections'
import { cn } from '@/lib/utils'
import { ME, WINDOW_HOURS, allTags, conversations as seed, quickReplies, teamMembers } from './data'
import type { Conversation, Msg } from './data'
import { ProfilePanel } from './ProfilePanel'
import { InlineText, MessageText } from './urdu'
import { SimpleSelect } from '@/components/app/simple-select'

type Filter = 'all' | 'mine' | 'unassigned' | 'bot' | 'closed'

const initials = (n: string) => n.split(' ').map((p) => p[0]).slice(0, 2).join('')
const memberName = (id?: string) => teamMembers.find((m) => m.id === id)?.name

/** Current local time as YYYY-MM-DDTHH:mm, the same shape as message timestamps. Read in effects and handlers only. */
function nowIso() {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

function shortTime(at: string, now: string) {
  if (!at) return ''
  if (now && at.slice(0, 10) === now.slice(0, 10)) return at.slice(11, 16)
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(at.slice(5, 7)) - 1]
  return month ? `${Number(at.slice(8, 10))} ${month}` : ''
}

function lastInbound(c: Conversation) {
  for (let i = c.messages.length - 1; i >= 0; i--) if (c.messages[i].from === 'customer') return c.messages[i].at
  return undefined
}

function windowLeft(c: Conversation, now: string) {
  const last = lastInbound(c)
  if (!last) return 0
  const hours = WINDOW_HOURS - (Date.parse(now) - Date.parse(last)) / 3_600_000
  return Number.isFinite(hours) ? Math.max(0, hours) : 0
}

function fmtLeft(h: number) {
  const hh = Math.floor(h)
  const mm = Math.round((h - hh) * 60)
  return `${hh}h ${String(mm).padStart(2, '0')}m`
}

const lastMsg = (c: Conversation): Msg | undefined => c.messages.filter((m) => m.from !== 'system').at(-1) ?? c.messages[c.messages.length - 1]

export default function InboxPage() {
  const [convs, setConvs] = useState<Conversation[]>(seed)
  const [selectedId, setSelectedId] = useState<string>('')
  const [filter, setFilter] = useState<Filter>('all')
  const [tagFilter, setTagFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [now, setNow] = useState('')
  const [reply, setReply] = useState('')
  const [loading, setLoading] = useState(true)
  const [profileOpen, setProfileOpen] = useState(false)
  const [templateId, setTemplateId] = useState('')
  const [newTag, setNewTag] = useState('')
  const bottom = useRef<HTMLDivElement>(null)

  const selected = convs.find((c) => c.id === selectedId)

  useEffect(() => { const t = setTimeout(() => setLoading(false), 350); return () => clearTimeout(t) }, [])
  useEffect(() => { setNow(nowIso()); const i = setInterval(() => setNow(nowIso()), 60_000); return () => clearInterval(i) }, [])
  useEffect(() => { bottom.current?.scrollIntoView({ block: 'end' }) }, [selectedId, selected?.messages.length])

  function update(id: string, fn: (c: Conversation) => Conversation) {
    setConvs((l) => l.map((c) => (c.id === id ? fn(c) : c)))
  }
  function push(id: string, msg: Omit<Msg, 'id' | 'at'>) {
    const t = nowIso()
    setNow(t)
    update(id, (c) => ({ ...c, messages: [...c.messages, { ...msg, id: `m${c.messages.length + 1}`, at: t }] }))
  }

  const counts = useMemo(() => ({
    all: convs.filter((c) => c.status === 'open').length,
    mine: convs.filter((c) => c.status === 'open' && c.assignee === ME).length,
    unassigned: convs.filter((c) => c.status === 'open' && !c.assignee).length,
    bot: convs.filter((c) => c.status === 'open' && c.handler === 'bot').length,
    closed: convs.filter((c) => c.status === 'closed').length,
  }), [convs])

  const list = useMemo(() => convs.filter((c) => {
    if (filter === 'closed' ? c.status !== 'closed' : c.status === 'closed') return false
    if (filter === 'mine' && c.assignee !== ME) return false
    if (filter === 'unassigned' && c.assignee) return false
    if (filter === 'bot' && c.handler !== 'bot') return false
    if (tagFilter !== 'all' && !c.tags.includes(tagFilter)) return false
    const q = query.toLowerCase()
    return !q || c.name.toLowerCase().includes(q) || c.phone.includes(q) || c.messages.some((m) => m.text.toLowerCase().includes(q))
  }), [convs, filter, tagFilter, query])

  function open(id: string) {
    setSelectedId(id)
    setReply('')
    update(id, (c) => ({ ...c, unread: 0 }))
  }

  function sendReply() {
    if (!selected) return
    const text = reply.trim()
    if (!text) { toast.error('Message should not be empty'); return }
    if (!windowOpen) { toast.error('The 24-hour window is closed. Send an approved template instead.'); return }
    push(selected.id, { from: 'agent', author: memberName(ME), text, status: 'sent' })
    if (!selected.assignee) update(selected.id, (c) => ({ ...c, assignee: ME }))
    setReply('')
  }

  function sendTemplate() {
    if (!selected) return
    const tpl = (templates.filter((t) => t.channel === 'whatsapp').find((t) => t.id === templateId) ?? templates.find((t) => t.channel === 'whatsapp'))
    if (!tpl) return
    push(selected.id, { from: 'agent', author: memberName(ME), kind: 'template', text: `Template "${tpl.name}": ${tpl.preview}`, status: 'sent' })
    if (!selected.assignee) update(selected.id, (c) => ({ ...c, assignee: ME }))
    toast.success('Template sent. The customer can reply to re-open the 24-hour window.')
  }

  function assign(id: string, member: string) {
    if (!selected) return
    const value = member === 'none' ? undefined : member
    update(id, (c) => ({ ...c, assignee: value }))
    push(id, { from: 'system', text: value ? `Assigned to ${memberName(value)}` : 'Unassigned' })
    toast.success(value ? `Assigned to ${memberName(value)}` : 'Conversation unassigned')
  }

  function toggleTag(id: string, tag: string) {
    update(id, (c) => ({ ...c, tags: c.tags.includes(tag) ? c.tags.filter((t) => t !== tag) : [...c.tags, tag] }))
  }

  function addTag(id: string) {
    const t = newTag.trim()
    if (!t) return
    if (!allTags.includes(t)) allTags.push(t)
    update(id, (c) => ({ ...c, tags: c.tags.includes(t) ? c.tags : [...c.tags, t] }))
    setNewTag('')
  }

  function toggleClosed(c: Conversation) {
    const closing = c.status === 'open'
    update(c.id, (x) => ({ ...x, status: closing ? 'closed' : 'open' }))
    push(c.id, { from: 'system', text: closing ? `Conversation closed by ${memberName(ME)}` : `Conversation re-opened by ${memberName(ME)}` })
    toast.success(closing ? 'Conversation closed' : 'Conversation re-opened')
    if (closing && filter !== 'closed') {
      const next = list.find((x) => x.id !== c.id)
      if (next) open(next.id)
    }
  }

  function takeOver(c: Conversation) {
    update(c.id, (x) => ({ ...x, handler: 'human', assignee: x.assignee ?? ME }))
    push(c.id, { from: 'system', text: `Chatbot handed over to ${memberName(c.assignee ?? ME)}` })
    toast.success('You took over from the chatbot')
  }

  const left = selected ? windowLeft(selected, now) : 0
  const windowOpen = left > 0
  const botActive = selected?.handler === 'bot' && selected.status === 'open'
  const readOnly = selected?.status === 'closed'
  const unreadTotal = convs.reduce((s, c) => s + c.unread, 0)
  const waTemplates = templates.filter((t) => t.channel === 'whatsapp')
  const tpl = waTemplates.find((x) => x.id === templateId) ?? waTemplates[0]

  return (
    <div>
      <PageHeader
        title="Inbox"
        description="All WhatsApp replies in one place, linked to the customer's profile and order history. The chatbot answers first and hands over to a person."
        actions={<p className="text-sm text-muted-foreground tabular-nums" aria-live="polite">{unreadTotal} unread · {counts.unassigned} unassigned</p>}
      />

      {!loading && convs.length === 0 ? (
        <Card>
          <EmptyState
            icon={InboxIcon}
            className="py-20"
            title="No conversations yet"
            description="Replies from customers arrive here once WhatsApp is connected."
            action={<Button variant="outline" nativeButton={false} render={<Link href="/settings/channels" />}>Connect WhatsApp</Button>}
          />
        </Card>
      ) : (
      <Card className="grid h-[calc(100vh-12rem)] min-h-[520px] grid-cols-[300px_minmax(0,1fr)] gap-0 py-0 xl:grid-cols-[300px_minmax(0,1fr)_300px]">
        {/* Conversation list */}
        <div className="flex min-h-0 flex-col border-r">
          <div className="space-y-2 p-3">
            <div className="relative">
              <Search aria-hidden className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground" />
              <Input aria-label="Search conversations" className="pl-8" type="search" placeholder="Search name, phone or message" value={query} onChange={(e) => setQuery(e.target.value)} />
            </div>
            <Tabs value={filter} onValueChange={(v) => setFilter(v as Filter)} aria-label="Conversation filter">
              <TabsList className="w-full">
                <TabsTrigger value="all">Open <span className="text-muted-foreground tabular-nums">{counts.all}</span></TabsTrigger>
                <TabsTrigger value="mine">Mine <span className="text-muted-foreground tabular-nums">{counts.mine}</span></TabsTrigger>
                <TabsTrigger value="unassigned">Unassigned <span className="text-muted-foreground tabular-nums">{counts.unassigned}</span></TabsTrigger>
              </TabsList>
            </Tabs>
            <div className="flex gap-2">
              <Tabs value={filter === 'bot' || filter === 'closed' ? filter : ''} onValueChange={(v) => setFilter(v as Filter)} className="flex-1">
                <TabsList className="w-full">
                  <TabsTrigger value="bot">Chatbot <span className="text-muted-foreground tabular-nums">{counts.bot}</span></TabsTrigger>
                  <TabsTrigger value="closed">Closed <span className="text-muted-foreground tabular-nums">{counts.closed}</span></TabsTrigger>
                </TabsList>
              </Tabs>
              <SimpleSelect aria-label="Filter by tag" className="w-32" value={tagFilter} onChange={setTagFilter} options={[{ value: 'all', label: 'All tags' }, ...allTags.map((t) => ({ value: t, label: t }))]} />
            </div>
          </div>
          <ScrollArea className="min-h-0 flex-1 border-t">
            {loading ? (
              <div className="space-y-3 p-3" aria-busy="true" aria-label="Loading conversations">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-16 w-full" />)}</div>
            ) : list.length === 0 ? (
              <EmptyState
                icon={InboxIcon}
                className="py-16"
                title="No conversations match"
                description="No conversation fits this filter or search."
                action={<Button variant="outline" onClick={() => { setFilter('all'); setTagFilter('all'); setQuery('') }}>Clear filters</Button>}
              />
            ) : (
              <ul>
                {list.map((c) => {
                  const lm = lastMsg(c)
                  if (!lm) return null
                  return (
                    <li key={c.id} className="border-b last:border-b-0">
                      <button
                        type="button"
                        onClick={() => open(c.id)}
                        aria-current={c.id === selectedId ? 'true' : undefined}
                        className={cn('flex w-full flex-col gap-1 border-l-2 border-transparent px-3 py-2.5 text-left outline-none transition-colors duration-150 hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset', c.id === selectedId && 'border-primary bg-accent hover:bg-accent')}
                      >
                        <span className="flex items-center justify-between gap-2">
                          <span className={cn('truncate text-sm', c.unread ? 'font-semibold' : 'font-medium')}>{c.name}</span>
                          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{shortTime(lm.at, now)}</span>
                        </span>
                        <span className="line-clamp-1 text-xs text-muted-foreground">{lm.from === 'agent' ? 'You: ' : lm.from === 'bot' ? 'Chatbot: ' : ''}<InlineText text={lm.text} /></span>
                        <span className="flex flex-wrap items-center gap-1">
                          {c.handler === 'bot' && c.status === 'open' ? <Badge variant="secondary">Chatbot</Badge> : c.assignee ? <Badge variant="outline">{memberName(c.assignee)?.split(' ')[0]}</Badge> : <Badge variant="warning">Unassigned</Badge>}
                          {c.tags.slice(0, 2).map((t) => <Badge key={t} variant="outline">{t}</Badge>)}
                          {c.tags.length > 2 && <Badge variant="outline">+{c.tags.length - 2}</Badge>}
                          {c.unread > 0 && <Badge className="ml-auto tabular-nums"><span className="sr-only">Unread messages: </span>{c.unread}</Badge>}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </ScrollArea>
        </div>

        {/* Thread */}
        <div className="flex min-h-0 min-w-0 flex-col">
          {loading ? (
            <div className="flex-1 space-y-4 p-4" aria-busy="true" aria-label="Loading conversation">
              <Skeleton className="h-9 w-48" />
              <Skeleton className="h-12 w-2/3" />
              <Skeleton className="ml-auto h-12 w-1/2" />
              <Skeleton className="h-12 w-3/5" />
            </div>
          ) : !selected ? (
            <EmptyState
              icon={MessageSquarePlus}
              className="flex-1 justify-center"
              title="Select a conversation"
              description="Replies from customers will show up here."
              action={list[0] ? <Button variant="outline" onClick={() => open(list[0].id)}>Open the latest conversation</Button> : undefined}
            />
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 border-b p-3">
                <Avatar className="size-9"><AvatarFallback>{initials(selected.name)}</AvatarFallback></Avatar>
                <div className="mr-auto min-w-0">
                  <h2 className="truncate text-sm font-medium">{selected.name}</h2>
                  <p className="text-xs text-muted-foreground tabular-nums">{selected.phone}</p>
                </div>
                <SimpleSelect
                  aria-label="Assigned to"
                  className="w-40"
                  value={selected.assignee ?? 'none'}
                  onChange={(v) => assign(selected.id, v)}
                  options={[{ value: 'none', label: 'Unassigned' }, ...teamMembers.map((m) => ({ value: m.id, label: m.name }))]}
                />
                <Popover>
                  <PopoverTrigger render={<Button variant="outline" />}><Tag /> Tags {selected.tags.length > 0 && <Badge variant="secondary" className="tabular-nums">{selected.tags.length}</Badge>}</PopoverTrigger>
                  <PopoverContent align="end" className="w-64">
                    <p className="text-sm font-medium">Tag this conversation</p>
                    <div className="space-y-2">
                      {allTags.map((t) => (
                        <div key={t} className="flex items-center gap-2">
                          <Checkbox id={`tag-${t}`} checked={selected.tags.includes(t)} onCheckedChange={() => toggleTag(selected.id, t)} />
                          <Label htmlFor={`tag-${t}`}>{t}</Label>
                        </div>
                      ))}
                    </div>
                    <div className="flex gap-2">
                      <Input aria-label="New tag" placeholder="New tag" value={newTag} onChange={(e) => setNewTag(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addTag(selected.id)} />
                      <Button variant="outline" onClick={() => addTag(selected.id)}>Add tag</Button>
                    </div>
                  </PopoverContent>
                </Popover>
                <Button variant="outline" onClick={() => toggleClosed(selected)}>
                  {selected.status === 'open' ? <><CheckCircle2 /> Close</> : <><RotateCcw /> Re-open</>}
                </Button>
                <Button variant="outline" size="icon" className="xl:hidden" aria-label="Show customer profile" onClick={() => setProfileOpen(true)}><PanelRight /></Button>
              </div>

              {selected.tags.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 border-b px-3 py-2">
                  {selected.tags.map((t) => (
                    <Badge key={t} variant="secondary" className="gap-1 pr-0.5">{t}<Button type="button" variant="ghost" size="icon-xs" className="size-5" aria-label={`Remove tag ${t}`} onClick={() => toggleTag(selected.id, t)}><X className="size-3" /></Button></Badge>
                  ))}
                </div>
              )}

              {/* 24-hour window + handler indicators */}
              <div className="flex flex-wrap items-center gap-2 border-b bg-muted/40 px-3 py-2 text-xs">
                {selected.handler === 'bot' ? <Badge variant="secondary">Chatbot is answering</Badge> : <Badge variant="outline">Handled by {memberName(selected.assignee) ?? 'a person'}</Badge>}
                <Badge variant={windowOpen ? (left < 3 ? 'warning' : 'success') : 'destructive'} className="tabular-nums">
                  {windowOpen ? `24-hour window open, ${fmtLeft(left)} left` : '24-hour window closed, templates only'}
                </Badge>
                {selected.campaign && <Badge variant="outline">From campaign: {selected.campaign.name}</Badge>}
              </div>

              <ScrollArea className="min-h-0 flex-1">
                <div role="log" aria-label={`Conversation with ${selected.name}`} className="space-y-3 p-4">
                  {selected.messages.map((m) => <Bubble key={m.id} m={m} customer={selected.name} />)}
                  <div ref={bottom} />
                </div>
              </ScrollArea>

              {/* Composer */}
              <div className="space-y-2 border-t p-3">
                {readOnly ? (
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="text-muted-foreground">This conversation is closed. Re-open it to reply.</span>
                    <Button variant="outline" onClick={() => toggleClosed(selected)}><RotateCcw /> Re-open</Button>
                  </div>
                ) : botActive ? (
                  <Alert>
                    <AlertTitle>The chatbot is handling this conversation</AlertTitle>
                    <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                      <span>It hands over to a person when it cannot help. You can take over at any time.</span>
                      <Button onClick={() => takeOver(selected)}><UserCheck /> Take over</Button>
                    </AlertDescription>
                  </Alert>
                ) : windowOpen ? (
                  <>
                    <div className="flex flex-wrap gap-1.5">
                      {quickReplies.map((q) => <Button key={q.label} variant="outline" size="sm" onClick={() => setReply(q.text)}>{q.label}</Button>)}
                    </div>
                    <div className="flex items-end gap-2">
                      <Textarea aria-label="Reply message" rows={2} className="min-h-16" placeholder="Type a reply. Enter sends, Shift+Enter adds a new line." value={reply} onChange={(e) => setReply(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendReply() } }} />
                      <Button onClick={sendReply}><Send /> Send reply</Button>
                    </div>
                  </>
                ) : (
                  <div className="space-y-2">
                    <Alert variant="destructive">
                      <AlertTitle>Free-form replies are blocked</AlertTitle>
                      <AlertDescription>The customer last wrote more than 24 hours ago. Meta only allows an approved template now. Once they reply, the window re-opens.</AlertDescription>
                    </Alert>
                    <div className="flex flex-wrap items-center gap-2">
                      <SimpleSelect
                        aria-label="Template to send"
                        className="min-w-64 flex-1"
                        value={tpl?.id ?? ''}
                        onChange={setTemplateId}
                        options={waTemplates.map((t) => ({ value: t.id, label: `${t.name} (${t.status})` }))}
                      />
                      <Button disabled={!tpl || tpl.status !== 'approved'} onClick={sendTemplate}>Send template</Button>
                    </div>
                    {!tpl ? <p className="text-xs text-muted-foreground">No WhatsApp templates yet. Create and submit one under Templates.</p> : tpl.status !== 'approved' && <p role="alert" className="text-xs text-destructive">Only approved templates can be sent.</p>}
                    {tpl && <MessageText text={tpl.preview} className="rounded-md bg-muted p-2.5 text-xs text-muted-foreground" />}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Profile side panel (xl+) */}
        <div className="hidden min-h-0 border-l xl:block">
          {selected ? <ScrollArea className="h-full"><ProfilePanel conv={selected} /></ScrollArea> : null}
        </div>
      </Card>
      )}

      <Sheet open={profileOpen} onOpenChange={setProfileOpen}>
        <SheetContent>
          <SheetHeader><SheetTitle>Customer</SheetTitle></SheetHeader>
          <ScrollArea className="min-h-0 flex-1">{selected && <ProfilePanel conv={selected} />}</ScrollArea>
        </SheetContent>
      </Sheet>
    </div>
  )
}

const statusLabel = { sent: 'Sent', delivered: 'Delivered', read: 'Read', failed: 'Failed' } as const

function Bubble({ m, customer }: { m: Msg; customer: string }) {
  if (m.from === 'system') {
    return <p className="text-center text-xs text-muted-foreground">{m.text}</p>
  }
  const mine = m.from !== 'customer'
  const sender = m.from === 'bot' ? 'Chatbot' : m.from === 'agent' ? m.author : undefined
  const kind = m.kind === 'button' ? 'Button tap' : m.kind === 'template' ? 'Template' : undefined
  const label = [sender, kind].filter(Boolean).join(' · ')
  return (
    <div className={cn('flex', mine ? 'justify-end' : 'justify-start')}>
      <div className={cn('max-w-[75%] space-y-1 rounded-lg px-3 py-2 text-sm', mine ? (m.from === 'bot' ? 'bg-secondary text-secondary-foreground' : 'bg-primary text-primary-foreground') : 'bg-muted text-foreground')}>
        {label ? <p className="text-xs font-medium">{label}</p> : !mine && <p className="sr-only">{customer} wrote:</p>}
        <MessageText text={m.text} />
        <p className="flex justify-end gap-1 text-xs tabular-nums">
          <span>{m.at.slice(11, 16)}</span>
          {m.from === 'agent' && m.status && <span>· {statusLabel[m.status]}</span>}
        </p>
      </div>
    </div>
  )
}
