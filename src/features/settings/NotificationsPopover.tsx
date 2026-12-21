"use client"

import { useMemo, useState } from 'react'
import type { ReactElement } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { EmptyState } from '@/components/app/empty-state'
import { Bell, CheckCheck, Settings2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'

type Severity = 'info' | 'success' | 'warning' | 'critical'

interface Notice {
  id: string
  kind: NoticeKind
  title: string
  body: string
  at: string
  href: string
  severity: Severity
  read: boolean
}

type NoticeKind = 'campaign' | 'journey' | 'template' | 'approval' | 'health' | 'upload' | 'weekly'

const kindMeta: Record<NoticeKind, { label: string; description: string; important: boolean }> = {
  campaign: { label: 'Campaign sent, finished, paused or failed', description: 'Status changes of campaigns you created.', important: true },
  journey: { label: 'Journey paused because of an error, or a block with missing content', description: 'Journeys that stop processing or cannot publish.', important: true },
  template: { label: 'WhatsApp template approved or rejected', description: 'Meta review results, with the rejection reason.', important: true },
  approval: { label: 'Campaign waiting for approval', description: 'For managers: large sends that need sign-off.', important: true },
  health: { label: 'Channel health alerts', description: 'WhatsApp quality rating drop, high email bounce or spam rate, low SMS balance.', important: true },
  upload: { label: 'CSV upload finished', description: 'Result of an audience upload, with error rows.', important: false },
  weekly: { label: 'Weekly results summary', description: 'Sent every Monday morning to managers.', important: true },
}

// Notifications are created by the backend (campaign, template and channel events). None are seeded.
const initial: Notice[] = []

interface Pref { bell: boolean; email: boolean }
type Prefs = Record<NoticeKind, Pref>

const defaultPrefs = (): Prefs =>
  (Object.keys(kindMeta) as NoticeKind[]).reduce((acc, k) => ({ ...acc, [k]: { bell: true, email: kindMeta[k].important } }), {} as Prefs)

function severityBadge(s: Severity) {
  if (s === 'critical') return <Badge variant="destructive">Critical</Badge>
  if (s === 'warning') return <Badge variant="warning">Warning</Badge>
  return null
}

/**
 * Bell button + popover list of alerts + per-user preferences dialog.
 * Drop-in for the shell top bar. Pass `trigger` to supply your own button.
 */
export function NotificationsPopover({ trigger }: { trigger?: ReactElement }) {
  const [items, setItems] = useState<Notice[]>(initial)
  const [tab, setTab] = useState<'all' | 'unread'>('all')
  const [open, setOpen] = useState(false)
  const [prefsOpen, setPrefsOpen] = useState(false)
  const [prefs, setPrefs] = useState<Prefs>(defaultPrefs)
  const [draft, setDraft] = useState<Prefs>(defaultPrefs)

  const visible = useMemo(
    () => items.filter((n) => prefs[n.kind].bell && (tab === 'all' || !n.read)),
    [items, prefs, tab],
  )
  const unread = items.filter((n) => !n.read && prefs[n.kind].bell).length

  function openPrefs() {
    setDraft(prefs)
    setOpen(false)
    setPrefsOpen(true)
  }

  function savePrefs() {
    setPrefs(draft)
    setPrefsOpen(false)
    toast.success('Notification preferences saved')
  }

  const defaultTrigger = (
    <Button variant="ghost" size="icon" aria-label="Notifications" className="relative">
      <Bell className="size-4" />
      {unread > 0 && (
        <Badge className="absolute -top-1.5 -right-1.5 h-5 min-w-5 justify-center px-1 tabular-nums" aria-label={`${unread} unread`}>{unread}</Badge>
      )}
    </Button>
  )

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger render={trigger ?? defaultTrigger} />
        <PopoverContent align="end" className="w-96 gap-0 p-0">
          <div className="flex items-center justify-between px-3 py-2.5">
            <div>
              <p className="text-sm font-medium">Notifications</p>
              <p className="text-xs text-muted-foreground">{unread} unread</p>
            </div>
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="sm" disabled={unread === 0} onClick={() => { setItems((l) => l.map((n) => ({ ...n, read: true }))); toast('All notifications marked as read') }}>
                <CheckCheck /> Mark all read
              </Button>
              <Button variant="ghost" size="icon-sm" aria-label="Notification preferences" onClick={openPrefs}><Settings2 /></Button>
            </div>
          </div>
          <div className="px-3 pb-2">
            <Tabs value={tab} onValueChange={(v) => setTab(v === 'unread' ? 'unread' : 'all')}>
              <TabsList className="w-full">
                <TabsTrigger value="all">All</TabsTrigger>
                <TabsTrigger value="unread">Unread</TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
          <Separator />
          <ScrollArea className="h-96">
            {visible.length === 0 ? (
              <EmptyState icon={Bell} className="py-16" title={tab === 'unread' ? 'No unread notifications' : 'No notifications'} description={tab === 'unread' ? 'Switch to All to see earlier alerts.' : 'Campaign, journey, template and channel alerts will show up here.'} />
            ) : (
              <ul>
                {visible.map((n) => {
                  return (
                    <li key={n.id} className="border-b last:border-b-0">
                      <Link
                        href={n.href}
                        onClick={() => { setItems((l) => l.map((x) => (x.id === n.id ? { ...x, read: true } : x))); setOpen(false) }}
                        className={cn('flex gap-3 px-3 py-3 text-left outline-none hover:bg-muted focus-visible:bg-muted', !n.read && 'bg-accent/60')}
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center gap-2">
                            <p className={cn('truncate text-sm', !n.read ? 'font-semibold' : 'font-medium')}>{n.title}</p>
                            {severityBadge(n.severity)}
                            {!n.read && <span className="sr-only">Unread</span>}
                          </div>
                          <p className="line-clamp-2 text-xs text-muted-foreground">{n.body}</p>
                          <p className="text-xs text-muted-foreground">{n.at}</p>
                        </div>
                      </Link>
                    </li>
                  )
                })}
              </ul>
            )}
          </ScrollArea>
        </PopoverContent>
      </Popover>

      <Dialog open={prefsOpen} onOpenChange={setPrefsOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Notification preferences</DialogTitle>
            <DialogDescription>Choose what shows in the bell and what is also sent to you by email.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-[1fr_auto_auto] items-center gap-x-6 gap-y-3">
            <span />
            <span className="text-xs font-medium text-muted-foreground">Bell</span>
            <span className="text-xs font-medium text-muted-foreground">Email</span>
            {(Object.keys(kindMeta) as NoticeKind[]).map((k) => (
              <div key={k} className="contents">
                <div>
                  <p className="text-sm font-medium">{kindMeta[k].label}</p>
                  <p className="text-xs text-muted-foreground">{kindMeta[k].description}</p>
                </div>
                <Switch size="sm" checked={draft[k].bell} onCheckedChange={(c) => setDraft((d) => ({ ...d, [k]: { bell: c, email: c ? d[k].email : false } }))} aria-label={`${kindMeta[k].label} in bell`} />
                <Switch size="sm" checked={draft[k].email} disabled={!draft[k].bell} onCheckedChange={(c) => setDraft((d) => ({ ...d, [k]: { ...d[k], email: c } }))} aria-label={`${kindMeta[k].label} by email`} />
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDraft(defaultPrefs())}>Reset to defaults</Button>
            <Button onClick={savePrefs}>Save preferences</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

export default NotificationsPopover
