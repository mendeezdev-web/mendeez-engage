"use client"

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Bell, Copy, Eye, FileText, Folder, FolderInput, FolderPlus, LayoutTemplate, Mail, MessageCircle, MessageSquare, MoreVertical, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { Tile } from '@/components/app/tile'
import { EmptyState } from '@/components/app/empty-state'
import { ErrorState } from '@/components/app/error-state'
import { FilterBar } from '@/components/app/filter-bar'
import { PhoneMockup } from '@/components/app/phone-mockup'
import { PageHeader } from '@/components/app/page-header'
import { StatusBadge } from '@/components/app/status-badge'
import { ChannelBadge } from '@/components/app/channel'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import type { Channel, Template } from '@/data/types'
import { folders as baseFolders, sampleVars, starterTemplates } from './data'
import { READY_MADE, docForTemplate } from './email/seeds'
import { renderEmailHtml } from './email/render'
import type { EmailDoc } from './email/model'
import { popupForTemplate } from './popup/model'
import { waForTemplate } from './whatsapp/model'
import { Bidi, PanelHeading, hasUrdu } from './chrome'
import { Field, MergeTagMenu, SegField, SelectField } from './ui'
import { readFolders, readOverrides, readUserTemplates, readWaState, upsertUserTemplate, writeCustomFolders, writeOverrides, writeUserTemplatesRaw, type Overrides } from './store'
import { uid } from './merge'

const CHANNELS: { id: Channel; label: string; icon: typeof Mail }[] = [
  { id: 'whatsapp', label: 'WhatsApp', icon: MessageCircle }, { id: 'sms', label: 'SMS', icon: MessageSquare }, { id: 'email', label: 'Email', icon: Mail },
  { id: 'push', label: 'Web Push', icon: Bell }, { id: 'popup', label: 'Web Pop-up', icon: LayoutTemplate },
]
const BUILT_IN = starterTemplates

type Row = Template & { reason?: string }

export default function TemplateLibraryPage() {
  const router = useRouter()
  const [ready, setReady] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [user, setUser] = useState<Template[]>([])
  const [over, setOver] = useState<Overrides>({ deleted: [], folder: {}, names: {} })
  const [folderList, setFolderList] = useState<string[]>(baseFolders)
  const [wa, setWa] = useState<Record<string, { status?: Template['status']; reason?: string }>>({})
  const [channel, setChannel] = useState<Channel>('whatsapp')
  const [folder, setFolder] = useState('All')
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('all')
  const [createOpen, setCreateOpen] = useState(false)
  const [preview, setPreview] = useState<Row | null>(null)
  const [folderOpen, setFolderOpen] = useState(false)
  const [folderName, setFolderName] = useState('')
  const [editor, setEditor] = useState<{ channel: 'sms' | 'push'; tpl?: Row } | null>(null)
  const [delTpl, setDelTpl] = useState<Row | null>(null)

  const reload = () => {
    try { load(); setLoadError(false) } catch { setLoadError(true) }
  }
  const load = () => {
    const u = readUserTemplates()
    setUser(u); setOver(readOverrides()); setFolderList(readFolders(baseFolders))
    const w: Record<string, { status?: Template['status']; reason?: string }> = {}
    for (const t of [...BUILT_IN, ...u]) {
      if (t.channel !== 'whatsapp') continue
      const s = readWaState(t.id)
      if (s) w[t.id] = { status: s.status === 'draft' ? undefined : s.status, reason: s.rejectionReason }
    }
    setWa(w)
  }
  useEffect(() => { reload(); setReady(true) }, [])

  const all: Row[] = useMemo(() => {
    const merged = [...BUILT_IN, ...user]
    return merged.filter((t) => !over.deleted.includes(t.id)).map((t) => ({
      ...t,
      name: over.names[t.id] ?? t.name,
      folder: over.folder[t.id] ?? t.folder,
      status: t.channel === 'whatsapp' ? (wa[t.id] && 'status' in wa[t.id] ? wa[t.id].status : t.status) : undefined,
      reason: t.channel === 'whatsapp' ? wa[t.id]?.reason : undefined,
    }))
  }, [user, over, wa])

  const countBy = (c: Channel) => all.filter((t) => t.channel === c).length
  const inChannel = all.filter((t) => t.channel === channel)
  const visible = inChannel.filter((t) => (folder === 'All' || t.folder === folder) && (status === 'all' || (status === 'draft' ? !t.status : t.status === status)) && (!q || `${t.name} ${t.preview} ${t.subject ?? ''}`.toLowerCase().includes(q.toLowerCase())))
  const userIds = new Set(user.map((u) => u.id))
  const starters = visible.filter((t) => !userIds.has(t.id))
  const mine = visible.filter((t) => userIds.has(t.id))
  const allFolders = Array.from(new Set([...folderList, ...inChannel.map((t) => t.folder)]))

  const open = (t: Row) => {
    if (t.channel === 'email') router.push(`/templates/email/${t.id}`)
    else if (t.channel === 'popup') router.push(`/templates/popup/${t.id}`)
    else if (t.channel === 'whatsapp') router.push(`/templates/whatsapp/${t.id}`)
    else setEditor({ channel: t.channel as 'sms' | 'push', tpl: t })
  }
  const create = (c: Channel, readyId?: string) => {
    setCreateOpen(false)
    const stamp = Date.now().toString(36)
    if (c === 'email') router.push(`/templates/email/new-${readyId ?? 'blank'}-${stamp}`)
    else if (c === 'popup') router.push(`/templates/popup/new-${stamp}`)
    else if (c === 'whatsapp') router.push(`/templates/whatsapp/new-${stamp}`)
    else setEditor({ channel: c as 'sms' | 'push' })
  }
  const setOverrides = (fn: (o: Overrides) => Overrides) => { const next = fn(over); setOver(next); writeOverrides(next) }
  const duplicate = (t: Row) => {
    const copy: Template = { id: uid('dup'), name: `${t.name} (copy)`, channel: t.channel, folder: t.folder, language: t.language, subject: t.subject, preview: t.preview, updatedAt: new Date().toISOString().slice(0, 10) }
    upsertUserTemplate(copy)
    // seed the designer draft so the duplicate opens with the same design, even if the original was never opened
    try {
      const read = (key: string) => { const raw = localStorage.getItem(`engage:${key}:${t.id}`); return raw ? JSON.parse(raw) : null }
      const seed = t.channel === 'email' ? { doc: read('email')?.doc ?? docForTemplate(t.id), name: copy.name }
        : t.channel === 'popup' ? { doc: read('popup')?.doc ?? popupForTemplate(t.id), name: copy.name }
        : t.channel === 'whatsapp' ? { ...(read('wa') ?? waForTemplate(t.id)), status: 'draft', rejectionReason: undefined, submittedAt: undefined }
        : null
      if (seed) localStorage.setItem(`engage:${t.channel === 'whatsapp' ? 'wa' : t.channel}:${copy.id}`, JSON.stringify(seed))
    } catch { /* ignore */ }
    reload(); toast.success(`Duplicated "${t.name}"`)
  }
  const remove = (t: Row) => {
    if (user.some((u) => u.id === t.id)) writeUserTemplatesRaw(user.filter((u) => u.id !== t.id))
    else setOverrides((o) => ({ ...o, deleted: [...o.deleted, t.id] }))
    reload(); setDelTpl(null); toast.success(`Deleted "${t.name}"`)
  }
  const move = (t: Row, f: string) => { setOverrides((o) => ({ ...o, folder: { ...o.folder, [t.id]: f } })); toast.success(`Moved to ${f}`) }
  const addFolder = () => {
    const n = folderName.trim()
    if (!n) return
    if (allFolders.includes(n)) { toast.error('A folder with that name already exists'); return }
    const custom = [...folderList.filter((f) => !baseFolders.includes(f)), n]
    writeCustomFolders(custom); setFolderList(readFolders(baseFolders)); setFolder(n); setFolderName(''); setFolderOpen(false)
    toast.success(`Folder "${n}" created`)
  }

  const card = (t: Row) => (
                <Card key={t.id} className="gap-0 overflow-hidden py-0">
                  <Tile className="block h-44 overflow-hidden rounded-none border-0 border-b bg-muted p-0" onClick={() => open(t)} aria-label={`Open ${t.name}`}><Thumb t={t} /></Tile>
                  <CardContent className="space-y-2 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <Button type="button" variant="ghost" className="h-auto min-w-0 flex-col items-start gap-0 px-1 py-0.5 text-left font-normal" onClick={() => open(t)}><span className="w-full truncate font-medium"><Bidi>{t.name}</Bidi></span><span className="w-full truncate text-xs text-muted-foreground"><Bidi>{t.subject ?? t.preview}</Bidi></span></Button>
                      <DropdownMenu>
                        <DropdownMenuTrigger render={<Button variant="ghost" size="icon" className="-mt-1 -mr-1.5" aria-label={`Actions for ${t.name}`} />}><MoreVertical /></DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-44">
                          <DropdownMenuItem onClick={() => setPreview(t)}><Eye /> Preview</DropdownMenuItem>
                          <DropdownMenuItem onClick={() => open(t)}><Pencil /> Edit</DropdownMenuItem>
                          <DropdownMenuItem onClick={() => duplicate(t)}><Copy /> Duplicate</DropdownMenuItem>
                          <DropdownMenuSub>
                            <DropdownMenuSubTrigger><FolderInput /> Move to folder</DropdownMenuSubTrigger>
                            <DropdownMenuSubContent>{allFolders.map((f) => <DropdownMenuItem key={f} onClick={() => move(t, f)}>{f}</DropdownMenuItem>)}</DropdownMenuSubContent>
                          </DropdownMenuSub>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem variant="destructive" onClick={() => setDelTpl(t)}><Trash2 /> Delete</DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <ChannelBadge channel={t.channel} />
                      {t.channel === 'whatsapp' && <StatusBadge status={t.status ?? 'draft'} />}
                      <Badge variant="outline" className="font-normal"><Folder aria-hidden /> {t.folder}</Badge>
                      <Badge variant="outline" className="font-normal">{t.language}</Badge>
                    </div>
                    {t.channel === 'whatsapp' && t.status === 'rejected' && <p className="line-clamp-2 text-xs text-destructive" title={t.reason}>{t.reason ?? 'Rejected by Meta. Open to see why.'}</p>}
                    <div className="text-xs text-muted-foreground tabular-nums">{userIds.has(t.id) ? `Updated ${t.updatedAt}` : 'Starter template'}</div>
                  </CardContent>
                </Card>
  )

  return (
    <>
      <PageHeader
        title="Templates"
        description="A shared library of message templates for every channel, with folders and search."
        actions={<Button onClick={() => setCreateOpen(true)}><Plus /> Create template</Button>}
      />
      <Tabs value={channel} onValueChange={(v) => { if (v) { setChannel(v as Channel); setStatus('all') } }}>
        <TabsList>
          {CHANNELS.map((c) => <TabsTrigger key={c.id} value={c.id}><c.icon /> {c.label} <Badge variant="secondary" className="ml-1 tabular-nums">{ready && !loadError ? countBy(c.id) : '-'}</Badge></TabsTrigger>)}
        </TabsList>
      </Tabs>

      <div className="mt-4 grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
        <nav aria-label="Folders" className="space-y-1 lg:sticky lg:top-4 lg:self-start">
          <PanelHeading action={<Button variant="ghost" size="icon-sm" aria-label="New folder" onClick={() => setFolderOpen(true)}><FolderPlus /></Button>} className="mb-1 pl-2.5">Folders</PanelHeading>
          {['All', ...allFolders].map((f) => (
            <Button key={f} variant={folder === f ? 'secondary' : 'ghost'} aria-current={folder === f ? 'true' : undefined} className="w-full justify-start" onClick={() => setFolder(f)}>
              <Folder /> <span className="flex-1 truncate text-left">{f === 'All' ? 'All templates' : f}</span>
              <span className="text-xs text-muted-foreground tabular-nums">{f === 'All' ? inChannel.length : inChannel.filter((t) => t.folder === f).length}</span>
            </Button>
          ))}
        </nav>

        <div className="min-w-0">
          <FilterBar sticky={false} className="mb-4">
            <div className="relative w-full max-w-sm"><Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" aria-hidden /><Input className="pl-8" aria-label="Search templates" placeholder="Search templates" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            {channel === 'whatsapp' && (
              <SegField aria-label="Approval status" value={status} onChange={setStatus} options={[{ value: 'all', label: 'All' }, { value: 'draft', label: 'Draft' }, { value: 'approved', label: 'Approved' }, { value: 'pending', label: 'Pending' }, { value: 'rejected', label: 'Rejected' }]} />
            )}
          </FilterBar>

          {!ready ? (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true" aria-label="Loading templates">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-64" />)}</div>
          ) : loadError ? (
            <Card><ErrorState title="Could not load templates" description="Your saved templates could not be read from this browser, most likely because the stored data is damaged." onRetry={reload} /></Card>
          ) : visible.length === 0 ? (
            <Card>
              {inChannel.length === 0 ? (
                <EmptyState icon={FileText} title={`No ${CHANNELS.find((c) => c.id === channel)?.label} templates yet`} description="Templates you create for this channel are listed here." action={<Button onClick={() => create(channel)}><Plus /> Create {CHANNELS.find((c) => c.id === channel)?.label} template</Button>} />
              ) : (
                <EmptyState icon={Search} title="No templates match" description="Nothing in this folder matches the search or status filter." action={<Button variant="outline" onClick={() => { setQ(''); setStatus('all'); setFolder('All') }}>Clear filters</Button>} />
              )}
            </Card>
          ) : (
            <div className="space-y-8">
              {starters.length > 0 && (
                <section aria-label="Ready-made templates" className="space-y-3">
                  <div><PanelHeading>Ready-made</PanelHeading><p className="text-xs text-muted-foreground">Starter templates that ship with Mendeez. Open one to edit your own copy of it.</p></div>
                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{starters.map(card)}</div>
                </section>
              )}
              <section aria-label="Your templates" className="space-y-3">
                <PanelHeading>Your templates</PanelHeading>
                {mine.length > 0
                  ? <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{mine.map(card)}</div>
                  : <Card><EmptyState icon={FileText} title="You have not created any templates yet" description="Duplicate a ready-made template or start a new one." action={<Button onClick={() => create(channel)}><Plus /> Create {CHANNELS.find((c) => c.id === channel)?.label} template</Button>} /></Card>}
              </section>
            </div>
          )}
        </div>
      </div>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader><DialogTitle>Create a template</DialogTitle><DialogDescription>Pick a channel. For email you can start from a ready-made design.</DialogDescription></DialogHeader>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {CHANNELS.map((c) => (
              <Tile key={c.id} selected={c.id === channel} onClick={() => create(c.id)} className="flex min-h-16 flex-col items-center justify-center gap-2 p-3">
                <c.icon className="size-5 text-muted-foreground" aria-hidden /><span className="font-medium">{c.label}</span>
              </Tile>
            ))}
          </div>
          <div className="space-y-2">
            <PanelHeading>Start an email from a ready-made design</PanelHeading>
            <div className="grid gap-2 sm:grid-cols-2">
              {READY_MADE.map((r) => (
                <Tile key={r.id} onClick={() => create('email', r.id)}><div className="text-sm font-medium">{r.name}</div><div className="text-xs text-muted-foreground">{r.desc}</div></Tile>
              ))}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={folderOpen} onOpenChange={setFolderOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>New folder</DialogTitle><DialogDescription>Folders are shared by everyone on your team.</DialogDescription></DialogHeader>
          <Field label="Folder name"><Input autoFocus value={folderName} onChange={(e) => setFolderName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') addFolder() }} /></Field>
          <DialogFooter><Button onClick={addFolder}>Create folder</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!delTpl} onOpenChange={(o) => !o && setDelTpl(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Delete template?</DialogTitle><DialogDescription>{delTpl?.name} will be removed from the library. Campaigns already using it are not affected.</DialogDescription></DialogHeader>
          <DialogFooter><Button variant="outline" onClick={() => setDelTpl(null)}>Cancel</Button><Button variant="destructive" onClick={() => delTpl && remove(delTpl)}>Delete</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <PreviewDialog t={preview} onClose={() => setPreview(null)} onEdit={(t) => { setPreview(null); open(t) }} />
      <TextEditorDialog state={editor} folders={allFolders} onClose={() => setEditor(null)} onSaved={reload} />
    </>
  )
}

// ---------------------------------------------------------------- thumbnails & preview
function emailHtmlFor(id: string): string {
  let doc: EmailDoc = docForTemplate(id)
  try { const raw = localStorage.getItem(`engage:email:${id}`); if (raw) doc = (JSON.parse(raw) as { doc: EmailDoc }).doc } catch { /* ignore */ }
  return renderEmailHtml(doc, { vars: sampleVars })
}

function Thumb({ t }: { t: Row }) {
  const [html, setHtml] = useState<string | null>(null)
  useEffect(() => { if (t.channel === 'email') setHtml(emailHtmlFor(t.id)) }, [t.channel, t.id])
  if (t.channel === 'email') {
    return html ? <iframe title={t.name} sandbox="" srcDoc={html} tabIndex={-1} className="pointer-events-none origin-top-left border-0 bg-background" style={{ width: 640, height: 640, transform: 'scale(0.4)' }} /> : <Skeleton className="size-full" />
  }
  const urdu = t.language === 'Urdu' || hasUrdu(t.preview)
  const textProps = { dir: urdu ? 'rtl' : 'ltr', lang: urdu ? 'ur' : undefined, className: urdu ? 'urdu' : undefined } as const
  if (t.channel === 'whatsapp') {
    return <div className="flex size-full items-end bg-muted p-3"><div {...textProps} className={cn('max-w-[85%] rounded-lg rounded-tl-sm border bg-card p-2.5 text-xs', textProps.className)}><div className="line-clamp-4">{t.preview}</div></div></div>
  }
  if (t.channel === 'sms') {
    return <div className="flex size-full flex-col justify-end gap-1 bg-muted p-3"><div className="text-xs text-muted-foreground">Mendeez</div><div {...textProps} className={cn('max-w-[85%] rounded-lg rounded-bl-sm border bg-card p-2.5 text-xs', textProps.className)}><div className="line-clamp-4">{t.preview}</div></div></div>
  }
  if (t.channel === 'push') {
    return <div className="flex size-full items-center justify-center bg-muted p-4"><div className="w-full rounded-lg border bg-card p-3"><div className="mb-1 flex items-center gap-1.5 text-xs text-muted-foreground"><Bell className="size-3" aria-hidden /> mendeez.com</div><div className="text-xs font-semibold"><Bidi>{t.subject ?? t.name}</Bidi></div><div {...textProps} className={cn('line-clamp-2 text-xs text-muted-foreground', textProps.className)}>{t.preview}</div></div></div>
  }
  return <div className="flex size-full items-center justify-center bg-muted p-4"><div className="w-3/4 space-y-2 rounded-lg border bg-card p-3 text-center"><div {...textProps} className={cn('line-clamp-2 text-xs font-semibold', textProps.className)}>{t.preview}</div><div className="mx-auto h-5 w-3/4 rounded-md bg-muted" /><div className="mx-auto h-5 w-1/2 rounded-md bg-primary" /></div></div>
}

function PreviewDialog({ t, onClose, onEdit }: { t: Row | null; onClose: () => void; onEdit: (t: Row) => void }) {
  const [html, setHtml] = useState('')
  useEffect(() => { if (t?.channel === 'email') setHtml(emailHtmlFor(t.id)) }, [t])
  return (
    <Dialog open={!!t} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        {t && (
          <>
            <DialogHeader><DialogTitle><Bidi>{t.name}</Bidi></DialogTitle><DialogDescription>{t.channel === 'email' ? <>Subject: <Bidi>{t.subject ?? ''}</Bidi></> : `${t.language} template in ${t.folder}`}</DialogDescription></DialogHeader>
            {t.channel === 'email' ? (
              <iframe title="Preview" sandbox="" srcDoc={html} className="h-96 w-full rounded-md border bg-background" />
            ) : t.channel === 'whatsapp' || t.channel === 'sms' ? (
              <PhoneMockup channel={t.channel} className="h-80" dir={t.language === 'Urdu' || hasUrdu(t.preview) ? 'rtl' : 'ltr'} lang={t.language === 'Urdu' || hasUrdu(t.preview) ? 'ur' : undefined}>{t.preview}</PhoneMockup>
            ) : (
              <div className="rounded-lg bg-muted p-4">
                {t.channel === 'push' && t.subject && <div className="mb-1 text-sm font-semibold"><Bidi>{t.subject}</Bidi></div>}
                <p className={cn('max-w-prose text-sm whitespace-pre-wrap', hasUrdu(t.preview) && 'urdu')} dir={t.language === 'Urdu' || hasUrdu(t.preview) ? 'rtl' : 'ltr'} lang={hasUrdu(t.preview) ? 'ur' : undefined}>{t.preview}</p>
              </div>
            )}
            {t.channel === 'whatsapp' && <div className="flex items-center gap-2 text-sm"><span className="text-muted-foreground">Approval status</span><StatusBadge status={t.status ?? 'draft'} /></div>}
            <DialogFooter><Button variant="outline" onClick={onClose}>Close</Button><Button onClick={() => onEdit(t)}><Pencil /> Open in editor</Button></DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------- SMS / Push inline editor
function TextEditorDialog({ state, folders, onClose, onSaved }: { state: { channel: 'sms' | 'push'; tpl?: Row } | null; folders: string[]; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState('')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [folder, setFolder] = useState('Campaigns')
  const [language, setLanguage] = useState('English')
  useEffect(() => {
    if (!state) return
    setName(state.tpl?.name ?? ''); setTitle(state.tpl?.subject ?? ''); setBody(state.tpl?.preview ?? ''); setFolder(state.tpl?.folder ?? 'Campaigns'); setLanguage(state.tpl?.language ?? 'English')
  }, [state])
  const isUrdu = /[\u0600-\u06FF]/.test(body) || language === 'Urdu'
  const per = isUrdu ? 70 : 160
  const parts = Math.max(1, Math.ceil(body.length / (body.length > per ? per - (isUrdu ? 3 : 7) : per)))
  const save = () => {
    if (!state) return
    if (!name.trim() || !body.trim()) { toast.error('Name and message are required'); return }
    const id = state.tpl?.id ?? uid('utpl')
    const builtIn = state.tpl && BUILT_IN.some((b) => b.id === id)
    const finalId = builtIn ? uid('utpl') : id
    upsertUserTemplate({ id: finalId, name: name.trim(), channel: state.channel, folder, language: language as Template['language'], subject: state.channel === 'push' ? title : undefined, preview: body, updatedAt: new Date().toISOString().slice(0, 10) })
    if (builtIn) { const o = readOverrides(); writeOverrides({ ...o, deleted: [...o.deleted, id] }) }
    onSaved(); onClose(); toast.success('Template saved')
  }
  return (
    <Dialog open={!!state} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>{state?.tpl ? 'Edit' : 'New'} {state?.channel === 'sms' ? 'SMS' : 'Web Push'} template</DialogTitle><DialogDescription>{state?.channel === 'sms' ? 'Character and segment count update as you type. English is 160 characters per part, Urdu script is 70.' : 'Title and message shown in the browser notification.'}</DialogDescription></DialogHeader>
        <Field label="Template name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        {state?.channel === 'push' && <Field label="Title"><Input value={title} onChange={(e) => setTitle(e.target.value)} /></Field>}
        <Field label="Message" hint={state?.channel === 'sms' ? <span className={cn('tabular-nums', parts > 1 && 'text-destructive')}>{body.length} characters, {parts} part{parts > 1 ? 's' : ''}{parts > 1 ? '. Each extra part costs extra.' : ''}</span> : <span className="tabular-nums">{body.length} characters</span>}>
          <div className="flex gap-2"><Textarea aria-label="Message" rows={4} value={body} dir={isUrdu ? 'rtl' : 'ltr'} lang={isUrdu ? 'ur' : undefined} className={isUrdu ? 'urdu' : undefined} onChange={(e) => setBody(e.target.value)} /><MergeTagMenu size="icon-sm" onPick={(t) => setBody((b) => `${b}{{${t}}}`)} /></div>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Folder"><SelectField value={folder} onChange={setFolder} options={folders.map((f) => ({ value: f, label: f }))} /></Field>
          <Field label="Language"><SelectField value={language} onChange={setLanguage} options={[{ value: 'English', label: 'English' }, { value: 'Urdu', label: 'Urdu' }]} /></Field>
        </div>
        {state?.channel === 'sms' && <p className="text-xs text-muted-foreground">An opt-out line (for example "Reply STOP to unsubscribe") and short tracked links are added automatically when sending.</p>}
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={save}>Save template</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
