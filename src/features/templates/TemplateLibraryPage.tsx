"use client"

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Bell, ChevronLeft, ChevronRight, Copy, Eye, FileText, Folder, FolderInput, FolderPlus, LayoutTemplate, Mail, MessageCircle, MessageSquare, MoreVertical, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { Tile } from '@/components/app/tile'
import { EmptyState } from '@/components/app/empty-state'
import { ErrorState } from '@/components/app/error-state'
import { FilterBar } from '@/components/app/filter-bar'
import { PhoneMockup } from '@/components/app/phone-mockup'
import { PageHeader } from '@/components/app/page-header'
import { StatusBadge } from '@/components/app/status-badge'
import { ChannelBadge, SHOWN_CHANNELS } from '@/components/app/channel'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { api, useApiQuery, withQuery } from '@/lib/api-client'
import type { Channel } from '@/data/types'
import { designerPath, emailDocFromRow, templateUrl, TEMPLATES_API, type TemplateFull, type TemplateList, type TemplateListItem } from './api'
import { folders as baseFolders, sampleVars } from './data'
import { READY_MADE } from './email/seeds'
import { emptyDoc } from './email/model'
import { renderEmailHtml } from './email/render'
import { Bidi, PanelHeading, hasUrdu } from './chrome'
import { Field, MergeTagMenu, SegField, SelectField } from './ui'

const CHANNELS = ([
  { id: 'whatsapp', label: 'WhatsApp', icon: MessageCircle }, { id: 'sms', label: 'SMS', icon: MessageSquare }, { id: 'email', label: 'Email', icon: Mail },
  { id: 'push', label: 'Web Push', icon: Bell }, { id: 'popup', label: 'Web Pop-up', icon: LayoutTemplate },
] as { id: Channel; label: string; icon: typeof Mail }[]).filter((c) => SHOWN_CHANNELS.includes(c.id))
const PAGE_SIZE = 24
type Row = TemplateListItem

export default function TemplateLibraryPage() {
  const router = useRouter()
  const [channel, setChannel] = useState<Channel>('whatsapp')
  const [folder, setFolder] = useState('All')
  const [q, setQ] = useState('')
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('all')
  const [page, setPage] = useState(0)
  const [customFolders, setCustomFolders] = useState<string[]>([])
  const [createOpen, setCreateOpen] = useState(false)
  const [preview, setPreview] = useState<Row | null>(null)
  const [folderOpen, setFolderOpen] = useState(false)
  const [folderName, setFolderName] = useState('')
  const [editor, setEditor] = useState<{ channel: 'sms' | 'push'; tpl?: Row } | null>(null)
  const [delTpl, setDelTpl] = useState<Row | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => { const t = setTimeout(() => { setSearch(q.trim()); setPage(0) }, 300); return () => clearTimeout(t) }, [q])

  const url = withQuery(TEMPLATES_API, { channel, status: channel === 'whatsapp' && status !== 'all' ? status : undefined, folder: folder === 'All' ? undefined : folder, q: search, limit: PAGE_SIZE, offset: page * PAGE_SIZE })
  const list = useApiQuery<TemplateList>(url)
  const data = list.data
  const items = data?.items ?? []
  const total = data?.total ?? 0
  const reload = list.reload

  // a page that emptied (last item deleted or moved) steps back
  useEffect(() => { if (data && data.items.length === 0 && page > 0) setPage((p) => p - 1) }, [data, page])

  const inChannelCount = Object.values(data?.folders ?? {}).reduce((a, b) => a + b, 0)
  const allFolders = useMemo(() => Array.from(new Set([...baseFolders, ...customFolders, ...Object.keys(data?.folders ?? {})])), [customFolders, data])
  const filtered = !!search || status !== 'all' || folder !== 'All'
  const label = CHANNELS.find((c) => c.id === channel)?.label

  const open = (t: Row) => {
    const path = designerPath(t.channel, t.id)
    if (path) router.push(path)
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
  const duplicate = async (t: Row) => {
    const r = await api.post<TemplateFull>(`${templateUrl(t.id)}/duplicate`)
    if (!r.ok) { toast.error(`Could not duplicate: ${r.error}`); return }
    reload(); toast.success(`Duplicated "${t.name}"`)
  }
  const remove = async (t: Row) => {
    setBusy(true)
    const r = await api.del(templateUrl(t.id))
    setBusy(false)
    if (!r.ok) { toast.error(`Could not delete: ${r.error}`); return }
    setDelTpl(null); reload(); toast.success(`Deleted "${t.name}"`)
  }
  const move = async (t: Row, f: string) => {
    const r = await api.patch<TemplateFull>(templateUrl(t.id), { folder: f })
    if (!r.ok) { toast.error(`Could not move: ${r.error}`); return }
    reload(); toast.success(`Moved to ${f}`)
  }
  const addFolder = () => {
    const n = folderName.trim()
    if (!n) return
    if (allFolders.some((f) => f.toLowerCase() === n.toLowerCase())) { toast.error('A folder with that name already exists'); return }
    setCustomFolders((c) => [...c, n]); setFolder(n); setPage(0); setFolderName(''); setFolderOpen(false)
    toast.success(`Folder "${n}" created`, { description: 'It is saved once a template is moved into it.' })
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
                          <DropdownMenuItem onClick={() => void duplicate(t)}><Copy /> Duplicate</DropdownMenuItem>
                          <DropdownMenuSub>
                            <DropdownMenuSubTrigger><FolderInput /> Move to folder</DropdownMenuSubTrigger>
                            <DropdownMenuSubContent>{allFolders.map((f) => <DropdownMenuItem key={f} onClick={() => void move(t, f)}>{f}</DropdownMenuItem>)}</DropdownMenuSubContent>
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
                    {t.channel === 'whatsapp' && t.status === 'rejected' && <p className="line-clamp-2 text-xs text-destructive" title={t.rejectReason ?? undefined}>{t.rejectReason ?? 'Rejected by Meta. Open to see why.'}</p>}
                    <div className="text-xs text-muted-foreground tabular-nums">Updated {t.updatedAt.slice(0, 10)}</div>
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
      <Tabs value={channel} onValueChange={(v) => { if (v) { setChannel(v as Channel); setStatus('all'); setFolder('All'); setPage(0) } }}>
        <TabsList>
          {CHANNELS.map((c) => <TabsTrigger key={c.id} value={c.id}><c.icon /> {c.label} <Badge variant="secondary" className="ml-1 tabular-nums">{data ? data.counts[c.id] ?? 0 : '-'}</Badge></TabsTrigger>)}
        </TabsList>
      </Tabs>

      <div className="mt-4 grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
        <nav aria-label="Folders" className="space-y-1 lg:sticky lg:top-4 lg:self-start">
          <PanelHeading action={<Button variant="ghost" size="icon-sm" aria-label="New folder" onClick={() => setFolderOpen(true)}><FolderPlus /></Button>} className="mb-1 pl-2.5">Folders</PanelHeading>
          {['All', ...allFolders].map((f) => (
            <Button key={f} variant={folder === f ? 'secondary' : 'ghost'} aria-current={folder === f ? 'true' : undefined} className="w-full justify-start" onClick={() => { setFolder(f); setPage(0) }}>
              <Folder /> <span className="flex-1 truncate text-left">{f === 'All' ? 'All templates' : f}</span>
              <span className="text-xs text-muted-foreground tabular-nums">{data ? (f === 'All' ? inChannelCount : data.folders[f] ?? 0) : ''}</span>
            </Button>
          ))}
        </nav>

        <div className="min-w-0">
          <FilterBar sticky={false} className="mb-4">
            <div className="relative w-full max-w-sm"><Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" aria-hidden /><Input className="pl-8" aria-label="Search templates" placeholder="Search by name, subject or text" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            {channel === 'whatsapp' && (
              <SegField aria-label="Approval status" value={status} onChange={(v) => { setStatus(v); setPage(0) }} options={[{ value: 'all', label: 'All' }, { value: 'draft', label: 'Draft' }, { value: 'approved', label: 'Approved' }, { value: 'pending', label: 'Pending' }, { value: 'rejected', label: 'Rejected' }]} />
            )}
          </FilterBar>

          {list.error ? (
            <Card><ErrorState title="Could not load templates" description={list.error} onRetry={reload} /></Card>
          ) : !data ? (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true" aria-label="Loading templates">{Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-64" />)}</div>
          ) : items.length === 0 ? (
            <Card>
              {!filtered && inChannelCount === 0 ? (
                <EmptyState icon={FileText} title={`No ${label} templates yet`} description="Templates you create for this channel are listed here." action={<Button onClick={() => create(channel)}><Plus /> Create {label} template</Button>} />
              ) : (
                <EmptyState icon={Search} title="No templates match" description="Nothing matches the folder, search or status filter." action={<Button variant="outline" onClick={() => { setQ(''); setSearch(''); setStatus('all'); setFolder('All'); setPage(0) }}>Clear filters</Button>} />
              )}
            </Card>
          ) : (
            <div className="space-y-4">
              <div className={cn('grid gap-4 sm:grid-cols-2 xl:grid-cols-3', list.loading && 'opacity-60')} aria-busy={list.loading}>{items.map(card)}</div>
              {total > PAGE_SIZE && (
                <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
                  <span className="tabular-nums">Showing {page * PAGE_SIZE + 1} to {Math.min(total, (page + 1) * PAGE_SIZE)} of {total}</span>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}><ChevronLeft /> Previous</Button>
                    <Button variant="outline" size="sm" disabled={(page + 1) * PAGE_SIZE >= total} onClick={() => setPage((p) => p + 1)}>Next <ChevronRight /></Button>
                  </div>
                </div>
              )}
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
          <DialogHeader><DialogTitle>New folder</DialogTitle><DialogDescription>Folders are shared by everyone on your team. A new folder is kept once a template is moved into it.</DialogDescription></DialogHeader>
          <Field label="Folder name"><Input autoFocus value={folderName} onChange={(e) => setFolderName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') addFolder() }} /></Field>
          <DialogFooter><Button onClick={addFolder}>Create folder</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!delTpl} onOpenChange={(o) => !o && setDelTpl(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Delete template?</DialogTitle><DialogDescription>{delTpl?.name} will be removed from the library.{delTpl?.channel === 'whatsapp' && delTpl.waTemplateName ? ' A copy already submitted to Meta stays in your WhatsApp account.' : ''} A template that a campaign still uses cannot be deleted.</DialogDescription></DialogHeader>
          <DialogFooter><Button variant="outline" onClick={() => setDelTpl(null)}>Cancel</Button><Button variant="destructive" disabled={busy} onClick={() => delTpl && void remove(delTpl)}>{busy ? 'Deleting...' : 'Delete'}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <PreviewDialog t={preview} onClose={() => setPreview(null)} onEdit={(t) => { setPreview(null); open(t) }} />
      <TextEditorDialog state={editor} folders={allFolders} onClose={() => setEditor(null)} onSaved={reload} />
    </>
  )
}

// ---------------------------------------------------------------- thumbnails & preview
const htmlCache = new Map<string, string>() // rendered email previews by id + last update, so thumbnails are fetched once

const previewHtml = (row: TemplateFull) => renderEmailHtml(emailDocFromRow(row, () => emptyDoc()), { vars: sampleVars })

/** Email thumbnails render the saved design; it is fetched once per template version. */
function EmailThumb({ t }: { t: Row }) {
  const key = `${t.id}:${t.updatedAt}`
  const [html, setHtml] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const hit = htmlCache.get(key)
    if (hit !== undefined) { setHtml(hit); return }
    let live = true
    void api.get<TemplateFull>(templateUrl(t.id)).then((r) => {
      if (!live) return
      if (!r.ok) { setFailed(true); return }
      const h = previewHtml(r.data)
      htmlCache.set(key, h); setHtml(h)
    })
    return () => { live = false }
  }, [key, t.id])
  if (failed) return <div className="flex size-full items-center justify-center p-3 text-center text-xs text-muted-foreground">Preview unavailable</div>
  return html ? <iframe title={t.name} sandbox="" srcDoc={html} tabIndex={-1} className="pointer-events-none origin-top-left border-0 bg-background" style={{ width: 640, height: 640, transform: 'scale(0.4)' }} /> : <Skeleton className="size-full" />
}

function Thumb({ t }: { t: Row }) {
  if (t.channel === 'email') return <EmailThumb t={t} />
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
  const full = useApiQuery<TemplateFull>(t?.channel === 'email' ? templateUrl(t.id) : null)
  const html = full.data && full.data.id === t?.id ? previewHtml(full.data) : ''
  return (
    <Dialog open={!!t} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        {t && (
          <>
            <DialogHeader><DialogTitle><Bidi>{t.name}</Bidi></DialogTitle><DialogDescription>{t.channel === 'email' ? <>Subject: <Bidi>{t.subject ?? ''}</Bidi></> : `${t.language} template in ${t.folder}`}</DialogDescription></DialogHeader>
            {t.channel === 'email' ? (
              full.error ? <ErrorState title="Could not load the preview" description={full.error} onRetry={full.reload} />
                : full.loading || !html ? <Skeleton className="h-96 w-full" />
                : <iframe title="Preview" sandbox="" srcDoc={html} className="h-96 w-full rounded-md border bg-background" />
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
  const [saving, setSaving] = useState(false)
  const save = async () => {
    if (!state) return
    if (!name.trim() || !body.trim()) { toast.error('Name and message are required'); return }
    const payload = { name: name.trim(), folder, language, body, subject: state.channel === 'push' ? title || null : null }
    setSaving(true)
    const r = state.tpl ? await api.patch<TemplateFull>(templateUrl(state.tpl.id), payload) : await api.post<TemplateFull>(TEMPLATES_API, { channel: state.channel, ...payload })
    setSaving(false)
    if (!r.ok) { toast.error(`Could not save: ${r.error}`); return }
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
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={() => void save()} disabled={saving}>{saving ? 'Saving...' : 'Save template'}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
