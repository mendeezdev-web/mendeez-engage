"use client"

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { ArrowLeft, BookmarkPlus, Code2, Eye, Loader2, Monitor, MousePointerClick, Redo2, Save, Smartphone, Undo2 } from 'lucide-react'
import { toast } from 'sonner'
import { EmptyState } from '@/components/app/empty-state'
import { Tile } from '@/components/app/tile'
import { PageHeader } from '@/components/app/page-header'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Separator } from '@/components/ui/separator'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { api as http, useApiQuery, withQuery } from '@/lib/api-client'
import { emailDocFromRow, emailToPayload, TEMPLATES_API, type TemplateFull, type TemplateList } from './api'
import { EditorSkeleton, SaveStatus, TemplateLoader } from './chrome'
import { defaultTestList, folders } from './data'
import { useHistory } from './history'
import { uid } from './merge'
import { useTemplateSave } from './save'
import { Field, SegField, SelectField, readDataUrl } from './ui'
import { aiDraftDoc, aiEditBlock, aiSubjectIdeas } from './email/ai'
import { auditDoc } from './email/audit'
import { EmailCanvas, EmailDndProvider, type CanvasApi, type Sel } from './email/Canvas'
import { EditorContext, type SavedTimer, type Upload } from './email/context'
import { cloneBlock, cloneRow, findBlock, newBlock, newRow, relayout, removeBlock, updateBlock, updateRow, type Block, type EmailDoc, type Row } from './email/model'
import { PreviewDialog } from './email/PreviewDialog'
import { renderEmailHtml } from './email/render'
import { docForTemplate, READY_MADE, seedSavedBlocks } from './email/seeds'
import { SenderDetails } from './email/SenderDetails'
import { BlockSettings, RowSettings } from './email/SettingsPanel'
import { SidePanel, type SavedBlock } from './email/SidePanel'

const LS = (k: string) => `engage:${k}`

export default function EmailDesignerPage() {
  const { id } = useParams<{ id: string }>()
  return <TemplateLoader id={id} channel="email">{(row) => <Designer key={id} id={id} row={row} />}</TemplateLoader>
}

const BUILT_IN_BLOCKS = seedSavedBlocks()

function Designer({ id, row }: { id: string; row: TemplateFull | null }) {
  const h = useHistory<EmailDoc>(() => (row ? emailDocFromRow(row, () => docForTemplate('new-blank')) : docForTemplate(id)))
  const doc = h.state
  const startName = useMemo(() => { const k = id.split('-')[1]; const r = READY_MADE.find((x) => x.id === k); return r && r.id !== 'blank' ? r.name : 'Untitled email' }, [id])
  const [name, setName] = useState(row?.name ?? startName)
  const [folder] = useState(row?.folder ?? 'Campaigns')
  const [sel, setSel] = useState<Sel>(null)
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop')
  const [mainTab, setMainTab] = useState('design')
  const [sideTab, setSideTab] = useState('content')
  const [previewOpen, setPreviewOpen] = useState(false)
  const [codeOpen, setCodeOpen] = useState(false)
  const [code, setCode] = useState('')
  const [tplOpen, setTplOpen] = useState(false)
  const [tplName, setTplName] = useState('')
  const [tplFolder, setTplFolder] = useState('Campaigns')
  const [saveRow, setSaveRow] = useState<Row | null>(null)
  const [saveName, setSaveName] = useState('')
  const blocksQ = useApiQuery<TemplateList>(withQuery(TEMPLATES_API, { channel: 'email', reusable: 'true', include: 'design', limit: 100 }))
  const savedBlocks: SavedBlock[] = useMemo(() => [...BUILT_IN_BLOCKS, ...(blocksQ.data?.items ?? []).filter((i) => i.design).map((i) => ({ id: i.id, name: i.name, row: i.design as Row }))], [blocksQ.data])
  const [tplBusy, setTplBusy] = useState(false)
  const [uploads, setUploads] = useState<Upload[]>([])
  const [savedTimers, setSavedTimers] = useState<SavedTimer[]>([])
  const [testList, setTestList] = useState<string[]>(defaultTestList)
  const [loaded, setLoaded] = useState(false)
  const [aiText, setAiText] = useState('')
  const [aiBusy, setAiBusy] = useState(false)

  // device-local preferences (test addresses, saved timers) are read after hydration; the design itself comes from the database
  useEffect(() => {
    try {
      const tl = localStorage.getItem(LS('email-test-list'))
      if (tl) setTestList(JSON.parse(tl))
      const tm = localStorage.getItem(LS('email-timers'))
      if (tm) setSavedTimers(JSON.parse(tm))
    } catch { /* unreadable preferences: start empty */ }
    setLoaded(true)
  }, [])

  const save = useTemplateSave({ channel: 'email', initialId: row?.id ?? null, enabled: true, build: () => emailToPayload(doc, name.trim() || 'Untitled email', folder, renderEmailHtml(doc, { vars: null })), deps: [doc, name, folder] })

  const persist = (key: string, v: unknown) => { try { localStorage.setItem(LS(key), JSON.stringify(v)) } catch { /* ignore */ } }

  const update = useCallback((fn: (d: EmailDoc) => EmailDoc, key?: string) => h.set(fn, key), [h])

  // undo / redo shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, [contenteditable="true"], [role="combobox"]')) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? h.redo() : h.undo() }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); h.redo() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [h])

  const issues = useMemo(() => auditDoc(doc), [doc])

  const api: CanvasApi = {
    doc, device, sel, select: setSel, update,
    duplicateBlock: (bid) => {
      const f = findBlock(doc, bid); if (!f) return
      const copy = cloneBlock(f.block)
      update((d) => ({ ...d, rows: d.rows.map((r) => ({ ...r, columns: r.columns.map((c) => (c.id === f.column.id ? { ...c, blocks: [...c.blocks.slice(0, f.bi + 1), copy, ...c.blocks.slice(f.bi + 1)] } : c)) })) }))
      setSel({ kind: 'block', id: copy.id })
    },
    deleteBlock: (bid) => { update((d) => removeBlock(d, bid)); setSel(null) },
    duplicateRow: (rid) => {
      const i = doc.rows.findIndex((r) => r.id === rid); if (i < 0) return
      const copy = cloneRow(doc.rows[i])
      update((d) => ({ ...d, rows: [...d.rows.slice(0, i + 1), copy, ...d.rows.slice(i + 1)] }))
      setSel({ kind: 'row', id: copy.id })
    },
    deleteRow: (rid) => { update((d) => ({ ...d, rows: d.rows.filter((r) => r.id !== rid) })); setSel(null) },
    saveRow: (rid) => { const r = doc.rows.find((x) => x.id === rid); if (r) { setSaveRow(r); setSaveName('') } },
    aiBlock: (bid, instruction) => {
      const f = findBlock(doc, bid); if (!f) return
      const res = aiEditBlock(f.block, instruction)
      update((d) => updateBlock(d, bid, () => res.block))
      toast(res.summary)
    },
    addRow: (layout, index) => {
      const row = newRow(layout)
      update((d) => ({ ...d, rows: [...d.rows.slice(0, index), row, ...d.rows.slice(index)] }))
      setSel({ kind: 'row', id: row.id })
    },
    selectParent: (bid) => { const f = findBlock(doc, bid); if (f) setSel({ kind: 'row', id: f.row.id }) },
  }

  const runAi = (prompt: string) => {
    if (!prompt.trim()) return
    setAiBusy(true)
    setTimeout(() => {
      const res = aiDraftDoc(prompt, h.state)
      update(() => res.doc)
      setAiBusy(false); setAiText(''); setSel(null)
      toast.success('The assistant updated the design', { description: res.summary })
    }, 1100)
  }

  const addUpload = (file: File) => {
    readDataUrl(file, (url) => { setUploads((u) => [{ id: uid('u'), name: file.name, url }, ...u]); toast.success(`${file.name} uploaded to the image library`) })
  }

  const selBlock = sel?.kind === 'block' ? findBlock(doc, sel.id)?.block : undefined
  const selRow = sel?.kind === 'row' ? doc.rows.find((r) => r.id === sel.id) : undefined

  const pickImage = (url: string) => {
    if (selBlock && (selBlock.type === 'image' || selBlock.type === 'video')) {
      const key = selBlock.type === 'image' ? 'src' : 'thumb'
      update((d) => updateBlock(d, selBlock.id, (b) => ({ ...b, props: { ...b.props, [key]: url } })))
      toast('Image applied to the selected block')
    } else {
      const b = newBlock('image'); b.props.src = url
      update((d) => ({ ...d, rows: [...d.rows, newRow('1', () => uid('r'), [b])] }))
      setSel({ kind: 'block', id: b.id })
      toast('Added as a new image block')
    }
  }

  const saveReusable = async (row: Row, nm: string) => {
    const r = await http.post<TemplateFull>(TEMPLATES_API, { channel: 'email', name: nm, folder: 'General', isReusableBlock: true, design: cloneRow(row, () => uid('s')) })
    if (!r.ok) { toast.error(`Could not save the block: ${r.error}`); return }
    blocksQ.reload()
    toast.success(`Saved "${nm}" to reusable blocks`)
    setSideTab('blocks')
  }
  const deleteSaved = async (sid: string) => {
    if (BUILT_IN_BLOCKS.some((b) => b.id === sid)) { toast('Built-in blocks cannot be deleted'); return }
    const r = await http.del(`${TEMPLATES_API}/${sid}`)
    if (!r.ok) { toast.error(`Could not delete the block: ${r.error}`); return }
    blocksQ.reload()
  }
  const saveBlockReusable = (b: Block) => { const row = newRow('1', () => uid('r'), [cloneBlock(b)]); setSaveRow(row); setSaveName(`${b.type} block`) }

  const insertSaved = (sb: SavedBlock) => {
    const copy = cloneRow(sb.row)
    const i = selRow ? doc.rows.findIndex((r) => r.id === selRow.id) + 1 : doc.rows.length
    update((d) => ({ ...d, rows: [...d.rows.slice(0, i), copy, ...d.rows.slice(i)] }))
    setSel({ kind: 'row', id: copy.id })
  }

  const saveAsTemplate = async () => {
    if (!tplName.trim()) { toast.error('Give the template a name'); return }
    setTplBusy(true)
    const r = await http.post<TemplateFull>(TEMPLATES_API, { channel: 'email', ...emailToPayload(doc, tplName.trim(), tplFolder, renderEmailHtml(doc, { vars: null })) })
    setTplBusy(false)
    if (!r.ok) { toast.error(`Could not save the copy: ${r.error}`); return }
    setTplOpen(false)
    toast.success(`Saved a copy as "${r.data.name}"`, { description: `Folder: ${tplFolder}. Find it in the template library.` })
  }

  const openCode = () => { setCode(doc.customHtml ?? renderEmailHtml(doc, { vars: null })); setCodeOpen(true) }

  const env = { uploads, addUpload, savedTimers, saveTimer: (nm: string, props: Record<string, unknown>) => { const next = [...savedTimers, { id: uid('t'), name: nm, props }]; setSavedTimers(next); persist('email-timers', next); toast.success(`${nm} saved. Reuse it from "My timers" on any timer block.`) } }

  const customMode = !!doc.customHtml

  return (
    <EditorContext.Provider value={env}>
      <PageHeader
        title={name}
        description="Drag blocks onto the canvas, select one to edit it. Changes are saved automatically."
        actions={
          <>
            <SaveStatus info={save.info} onRetry={() => void save.saveNow()} />
            <Link href="/templates" className={buttonVariants({ variant: 'outline' })}><ArrowLeft /> Templates</Link>
            <Button variant="outline" onClick={() => { setTplName(name); setTplOpen(true) }}><Save /> Save a copy</Button>
            <Button variant="outline" onClick={openCode}><Code2 /> HTML</Button>
            <Button onClick={() => setPreviewOpen(true)}><Eye /> Preview and test</Button>
          </>
        }
      />
      {!loaded ? <EditorSkeleton /> : (
      <Tabs value={mainTab} onValueChange={(v) => v && setMainTab(v)}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList><TabsTrigger value="design">Design</TabsTrigger><TabsTrigger value="sender">Sender details</TabsTrigger></TabsList>
          <div className="w-64 max-w-full"><Input aria-label="Template name" value={name} onChange={(e) => setName(e.target.value)} /></div>
        </div>
        <TabsContent value="sender" className="pt-2">
          <SenderDetails sender={doc.sender} onChange={(patch) => update((d) => ({ ...d, sender: { ...d.sender, ...patch } }), `sender:${Object.keys(patch)[0]}`)} onPreview={() => setPreviewOpen(true)} />
        </TabsContent>
        <TabsContent value="design" className="pt-2">
          <EmailDndProvider api={api}>
            <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)] xl:h-[calc(100vh-14rem)] xl:min-h-[600px] xl:grid-cols-[280px_minmax(0,1fr)_320px]">
              <Card className="h-[640px] min-h-0 gap-0 overflow-hidden py-0 xl:h-auto">
                <SidePanel
                  tab={sideTab} onTab={setSideTab} body={doc.body} onBody={(patch) => update((d) => ({ ...d, body: { ...d.body, ...patch } }), `body:${Object.keys(patch)[0]}`)}
                  savedBlocks={savedBlocks} onInsertSaved={insertSaved}
                  onDeleteSaved={(sid) => void deleteSaved(sid)}
                  issues={issues} onPickImage={pickImage}
                  onSelectIssue={(i) => { if (i.blockId) { setSel({ kind: 'block', id: i.blockId }) } else if (i.id.startsWith('subject') || i.id.startsWith('pre')) setMainTab('sender') }}
                />
              </Card>

              <div className="flex h-[640px] min-h-0 min-w-0 flex-col gap-3 xl:h-auto">
                <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card p-2" role="toolbar" aria-label="Design tools">
                  <Button variant="ghost" size="icon" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!h.canUndo} onClick={h.undo}><Undo2 /></Button>
                  <Button variant="ghost" size="icon" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" disabled={!h.canRedo} onClick={h.redo}><Redo2 /></Button>
                  <Separator orientation="vertical" className="h-5" />
                  <SegField aria-label="Preview width" value={device} onChange={(v) => setDevice(v as 'desktop' | 'mobile')} options={[{ value: 'desktop', label: <><Monitor /> Desktop</> }, { value: 'mobile', label: <><Smartphone /> Mobile</> }]} />
                  <div className="ml-auto flex items-center gap-3">
                    <span className="text-xs text-muted-foreground tabular-nums">{doc.rows.length} row{doc.rows.length === 1 ? '' : 's'}</span>
                    <AiAssistant doc={doc} issues={issues.length} onApplySubject={(s) => { update((d) => ({ ...d, sender: { ...d.sender, subject: s } })); toast.success('Subject line updated') }} onDraft={runAi} onAudit={() => setSideTab('audit')} />
                  </div>
                </div>
                <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); runAi(aiText) }}>
                  <Input aria-label="Describe the email to draft or the change to make" placeholder="Describe the email or the change, e.g. Winter kurta sale, 15% off for 5 days with a countdown" value={aiText} disabled={aiBusy} onChange={(e) => setAiText(e.target.value)} />
                  <Button type="submit" disabled={aiBusy || !aiText.trim()}>{aiBusy ? <><Loader2 className="animate-spin" /> Drafting</> : 'Draft with assistant'}</Button>
                </form>
                <div className="relative min-h-0 flex-1 overflow-hidden rounded-lg border">
                  {aiBusy && <div role="status" className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-2 bg-background/90"><Loader2 className="size-6 animate-spin" aria-hidden /><div className="text-sm font-medium">Drafting the design</div></div>}
                  {customMode ? (
                    <div className="flex h-full flex-col gap-2 p-3">
                      <div className="flex items-center justify-between gap-3 rounded-lg bg-muted p-3 text-sm"><span>This email uses custom HTML. Visual editing is turned off.</span><Button size="sm" variant="outline" onClick={() => update((d) => ({ ...d, customHtml: undefined }))}>Revert to visual design</Button></div>
                      <iframe title="Custom HTML" sandbox="" srcDoc={doc.customHtml} className="min-h-0 flex-1 rounded-md border bg-background" style={{ width: device === 'mobile' ? 375 : '100%', margin: '0 auto' }} />
                    </div>
                  ) : <EmailCanvas api={api} />}
                </div>
              </div>

              <Card className="max-h-[560px] min-h-0 gap-0 overflow-y-auto px-4 py-4 lg:col-span-2 xl:col-span-1 xl:max-h-none">
                {selBlock ? (
                  <BlockSettings
                    key={selBlock.id}
                    block={selBlock}
                    onChange={(fn, key) => update((d) => updateBlock(d, selBlock.id, fn), key)}
                    onSaveReusable={() => saveBlockReusable(selBlock)}
                    onDelete={() => api.deleteBlock(selBlock.id)}
                  />
                ) : selRow ? (
                  <RowSettings
                    key={selRow.id}
                    row={selRow}
                    onChange={(fn, key) => update((d) => updateRow(d, selRow.id, fn), key)}
                    onLayout={(layout) => update((d) => updateRow(d, selRow.id, (r) => relayout(r, layout)))}
                    onSaveReusable={() => api.saveRow(selRow.id)}
                    onDelete={() => api.deleteRow(selRow.id)}
                  />
                ) : (
                  <EmptyState icon={MousePointerClick} title="Nothing selected" description="Select a block or a row on the canvas to edit it. Blocks have separate Desktop and Mobile settings. Use the Body tab on the left for whole-email settings." />
                )}
              </Card>
            </div>
          </EmailDndProvider>
        </TabsContent>
      </Tabs>
      )}

      <PreviewDialog doc={doc} open={previewOpen} onOpenChange={setPreviewOpen} testList={testList} setTestList={(l) => { setTestList(l); persist('email-test-list', l) }} />

      <Dialog open={codeOpen} onOpenChange={setCodeOpen}>
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader><DialogTitle>HTML code mode</DialogTitle><DialogDescription>For advanced users. Applying custom HTML replaces the visual design (you can revert at any time). Merge tags like {'{{first_name}}'} still work.</DialogDescription></DialogHeader>
          <Textarea aria-label="Email HTML" className="h-96 font-mono text-xs" value={code} onChange={(e) => setCode(e.target.value)} spellCheck={false} />
          <DialogFooter>
            <Button variant="outline" onClick={() => { navigator.clipboard?.writeText(code); toast.success('HTML copied') }}>Copy</Button>
            <Button onClick={() => { update((d) => ({ ...d, customHtml: code })); setCodeOpen(false); toast.success('Custom HTML applied') }}>Apply custom HTML</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={tplOpen} onOpenChange={setTplOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Save a copy as a new template</DialogTitle><DialogDescription>This design is already saved automatically. A copy is a separate template you can start new emails from.</DialogDescription></DialogHeader>
          <Field label="Template name"><Input value={tplName} onChange={(e) => setTplName(e.target.value)} /></Field>
          <Field label="Folder"><SelectField value={tplFolder} onChange={setTplFolder} options={folders.map((f) => ({ value: f, label: f }))} /></Field>
          <DialogFooter><Button onClick={() => void saveAsTemplate()} disabled={tplBusy}><BookmarkPlus /> {tplBusy ? 'Saving...' : 'Save copy'}</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!saveRow} onOpenChange={(o) => !o && setSaveRow(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Save as reusable block</DialogTitle><DialogDescription>Reuse this section in any email, such as a standard header or footer.</DialogDescription></DialogHeader>
          <Field label="Name"><Input value={saveName} placeholder="Standard header" onChange={(e) => setSaveName(e.target.value)} /></Field>
          <DialogFooter><Button disabled={!saveName.trim()} onClick={() => { if (saveRow) void saveReusable(saveRow, saveName.trim()); setSaveRow(null) }}>Save block</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </EditorContext.Provider>
  )
}

function AiAssistant({ doc, issues, onApplySubject, onDraft, onAudit }: { doc: EmailDoc; issues: number; onApplySubject: (s: string) => void; onDraft: (p: string) => void; onAudit: () => void }) {
  const [open, setOpen] = useState(false)
  const [ideas, setIdeas] = useState<string[]>([])
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="outline" size="sm" />}>Assistant</PopoverTrigger>
      <PopoverContent align="end" side="top" className="w-80">
        <div className="text-sm font-medium">Assistant</div>
        <div className="flex flex-col gap-1.5">
          <Button variant="outline" size="sm" className="justify-start" onClick={() => setIdeas(aiSubjectIdeas(doc))}>Suggest subject lines</Button>
          <Button variant="outline" size="sm" className="justify-start" onClick={() => { onAudit(); setOpen(false) }}>Check my design ({issues} issue{issues === 1 ? '' : 's'})</Button>
          <Button variant="outline" size="sm" className="justify-start" onClick={() => { onDraft('add products from the bestsellers collection'); setOpen(false) }}>Add a products section</Button>
          <Button variant="outline" size="sm" className="justify-start" onClick={() => { onDraft('add a countdown timer'); setOpen(false) }}>Add urgency with a countdown</Button>
          <Button variant="outline" size="sm" className="justify-start" onClick={() => { onDraft('translate everything to urdu'); setOpen(false) }}>Translate to Urdu</Button>
        </div>
        {ideas.length > 0 && (
          <div className="space-y-1">
            <div className="text-xs text-muted-foreground">Pick a subject line</div>
            {ideas.map((s) => <Tile key={s} className="p-2" onClick={() => { onApplySubject(s); setOpen(false) }}>{s}</Tile>)}
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}

