"use client"

import { createContext, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { DndContext, DragOverlay, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent, type DragStartEvent } from '@dnd-kit/core'
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ArrowUpToLine, Bold, BookmarkPlus, Copy, EyeOff, GripVertical, Italic, Lock, Plus, Strikethrough, Trash2, Underline } from 'lucide-react'
import { Tile } from '@/components/app/tile'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { FONTS, MergeTagMenu, SelectField } from '../ui'
import { applyDrop, collision, type ActiveData, type OverData } from './dnd'
import { LAYOUTS, BLOCK_META, layoutOf, resolve, type Block, type EmailDoc, type P, type Row } from './model'
import { renderBlock, renderFooter, safeHtml } from './render'

export type Sel = { kind: 'row' | 'block'; id: string } | null

export interface CanvasApi {
  doc: EmailDoc
  device: 'desktop' | 'mobile'
  sel: Sel
  select: (s: Sel) => void
  update: (fn: (d: EmailDoc) => EmailDoc, key?: string) => void
  duplicateBlock: (id: string) => void
  deleteBlock: (id: string) => void
  duplicateRow: (id: string) => void
  deleteRow: (id: string) => void
  saveRow: (id: string) => void
  aiBlock: (id: string, instruction: string) => void
  addRow: (layout: string, index: number) => void
  selectParent: (blockId: string) => void
}
const Api = createContext<CanvasApi | null>(null)
const useApi = () => useContext(Api) as CanvasApi

// ---------------------------------------------------------------- DnD provider
export function EmailDndProvider({ api, children }: { api: CanvasApi; children: ReactNode }) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }))
  const [active, setActive] = useState<ActiveData | null>(null)

  const onStart = (e: DragStartEvent) => setActive((e.active.data.current as ActiveData) ?? null)
  const onEnd = (e: DragEndEvent) => {
    setActive(null)
    const a = e.active.data.current as ActiveData | undefined
    const o = e.over?.data.current as OverData | undefined
    if (!a || !o) return
    const rect = e.active.rect.current.translated
    const after = rect && e.over ? rect.top + rect.height / 2 > e.over.rect.top + e.over.rect.height / 2 : false
    const res = applyDrop(api.doc, a, o, after)
    if (!res) return
    api.update(() => res.doc)
    if (res.select) api.select(res.select)
  }
  const label = active?.kind === 'new-block' ? BLOCK_META.find((m) => m.type === active.type)?.label : active?.kind === 'new-row' ? 'Row layout' : active?.kind === 'row' ? 'Row' : 'Block'
  return (
    <Api.Provider value={api}>
      <DndContext id="email-designer-dnd" sensors={sensors} collisionDetection={collision} onDragStart={onStart} onDragEnd={onEnd} onDragCancel={() => setActive(null)}>
        {children}
        <DragOverlay dropAnimation={null}>{active && <div className="rounded-md border bg-popover px-2.5 py-1 text-xs font-medium text-popover-foreground shadow-md">{label}</div>}</DragOverlay>
      </DndContext>
    </Api.Provider>
  )
}

// ---------------------------------------------------------------- Palette items
export function PaletteBlock({ type, label, desc, icon }: { type: Block['type']; label: string; desc: string; icon: ReactNode }) {
  const api = useApi()
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: `pal-block-${type}`, data: { kind: 'new-block', type } satisfies ActiveData })
  return (
    <Tile
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      onClick={() => api.update((d) => applyDrop(d, { kind: 'new-block', type }, { kind: 'canvas' }, false)?.doc ?? d)}
      title={`${desc}. Drag onto the canvas or click to add.`}
      className={cn('flex min-h-16 cursor-grab flex-col items-center justify-center gap-1.5 p-2 text-xs active:cursor-grabbing [&_svg]:size-5 [&_svg]:text-muted-foreground', isDragging && 'opacity-50')}
    >
      {icon}
      <span className="text-center leading-tight">{label}</span>
    </Tile>
  )
}

export function PaletteLayout({ layout }: { layout: string }) {
  const api = useApi()
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: `pal-row-${layout}`, data: { kind: 'new-row', layout } satisfies ActiveData })
  return (
    <Tile
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      onClick={() => api.addRow(layout, api.doc.rows.length)}
      aria-label={`Row layout ${layout}`}
      title="Drag onto the canvas or click to add a row"
      className={cn('flex h-10 cursor-grab gap-0.5 p-1.5 active:cursor-grabbing', isDragging && 'opacity-50')}
    >
      {layoutOf(layout).weights.map((w, i) => <span key={i} style={{ flex: w }} className="rounded-sm bg-muted-foreground/40" />)}
    </Tile>
  )
}

// ---------------------------------------------------------------- Canvas
const sidesCss = (p: P, prefix = 'pad') => `${p[prefix + 'T'] ?? 0}px ${p[prefix + 'R'] ?? 0}px ${p[prefix + 'B'] ?? 0}px ${p[prefix + 'L'] ?? 0}px`

export function EmailCanvas({ api }: { api: CanvasApi }) {
  const { doc, device } = api
  const { setNodeRef, isOver } = useDroppable({ id: 'canvas-empty', data: { kind: 'canvas' } satisfies OverData })
  const width = device === "mobile" ? 375 : doc.body.width
  return (
    <div className="h-full overflow-y-auto bg-muted p-6" onClick={() => api.select(null)}>
      <div className="mx-auto transition-[width]" style={{ width: Math.min(width, 900), maxWidth: '100%', background: doc.body.bg, fontFamily: doc.body.fontFamily }}>
        <SortableContext items={doc.rows.map((r) => r.id)} strategy={verticalListSortingStrategy}>
          <Slot index={0} />
          {doc.rows.map((row, i) => (
            <div key={row.id}>
              <CanvasRow row={row} />
              <Slot index={i + 1} />
            </div>
          ))}
        </SortableContext>
        {doc.rows.length === 0 && (
          <div ref={setNodeRef} className={cn('m-4 flex min-h-48 flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed bg-background p-6 text-center', isOver && 'border-primary bg-accent')}>
            <Plus className="size-6 text-muted-foreground" aria-hidden />
            <div className="font-medium">Drag a block here to start</div>
            <p className="max-w-sm text-sm text-muted-foreground">Or describe the email in the assistant box above and it will draft the first version.</p>
          </div>
        )}
        <div className="relative mt-2 bg-background" onClick={(e) => e.stopPropagation()}>
          <Badge variant="secondary" className="absolute top-2 right-2 gap-1"><Lock className="size-3" /> Fixed footer</Badge>
          <div dangerouslySetInnerHTML={{ __html: renderFooter(doc.body) }} onClickCapture={(e) => e.preventDefault()} />
        </div>
      </div>
    </div>
  )
}

function Slot({ index }: { index: number }) {
  const api = useApi()
  const { setNodeRef, isOver } = useDroppable({ id: `slot-${index}`, data: { kind: 'slot', index } satisfies OverData })
  const [open, setOpen] = useState(false)
  return (
    <div ref={setNodeRef} className="group/slot relative flex h-3 items-center justify-center" onClick={(e) => e.stopPropagation()}>
      <div className={cn('absolute inset-x-0 h-0.5 rounded bg-transparent transition-colors group-hover/slot:bg-primary', isOver && 'h-1 bg-primary')} />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger render={<Button type="button" variant="secondary" size="icon-xs" aria-label="Add row here" className="z-10 size-6 opacity-0 transition-opacity group-hover/slot:opacity-100 focus-visible:opacity-100" />}><Plus /></PopoverTrigger>
        <PopoverContent className="w-64">
          <div className="text-sm font-medium">Add a row</div>
          <div className="grid grid-cols-4 gap-2">
            {LAYOUTS.map((l) => (
              <Tile key={l.id} aria-label={`Layout ${l.id}`} className="flex h-9 gap-0.5 rounded-md p-1" onClick={() => { api.addRow(l.id, index); setOpen(false) }}>
                {l.weights.map((w, i) => <span key={i} style={{ flex: w }} className="rounded-sm bg-muted-foreground/40" />)}
              </Tile>
            ))}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  )
}

function CanvasRow({ row }: { row: Row }) {
  const api = useApi()
  const { doc, device, sel } = api
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: row.id, data: { kind: 'row', id: row.id } satisfies OverData })
  const p = resolve(row, device)
  const selected = sel?.kind === 'row' && sel.id === row.id
  const hidden = device === 'desktop' ? row.hideDesktop : row.hideMobile
  const weights = layoutOf(row.layout).weights
  const total = weights.reduce((a, b) => a + b, 0)
  const stacked = device === 'mobile' && row.mobile.stack !== false
  const style: CSSProperties = { transform: CSS.Transform.toString(transform), transition, background: p.bg || undefined, padding: sidesCss(p), backgroundImage: p.bgImage ? `url(${p.bgImage})` : undefined, backgroundSize: 'cover' }
  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn('group/row relative', isDragging && 'opacity-40', hidden && 'opacity-40')}
      onClick={(e) => { e.stopPropagation(); api.select({ kind: 'row', id: row.id }) }}
    >
      <div className={cn('pointer-events-none absolute inset-0 z-10 outline-offset-[-2px]', selected ? 'outline-2 outline-primary' : 'group-hover/row:outline-1 group-hover/row:outline-dashed group-hover/row:outline-muted-foreground')} />
      <div className={cn('absolute top-0 -left-0.5 z-30 -translate-y-1/2 items-center gap-0.5 rounded-md border bg-popover p-0.5 shadow-md', selected ? 'flex' : 'hidden group-hover/row:flex group-focus-within/row:flex')} onClick={(e) => e.stopPropagation()}>
        <Button ref={setActivatorNodeRef} type="button" variant="ghost" size="icon-xs" aria-label="Drag to move row" className="cursor-grab text-muted-foreground active:cursor-grabbing" {...attributes} {...listeners}><GripVertical /></Button>
        <span className="px-1 text-xs font-medium">Row</span>
        <Button type="button" variant="ghost" size="icon-xs" aria-label="Duplicate row" onClick={() => api.duplicateRow(row.id)}><Copy /></Button>
        <Button type="button" variant="ghost" size="icon-xs" aria-label="Save row as reusable block" onClick={() => api.saveRow(row.id)}><BookmarkPlus /></Button>
        <Button type="button" variant="ghost" size="icon-xs" aria-label="Delete row" onClick={() => api.deleteRow(row.id)}><Trash2 /></Button>
      </div>
      {hidden && <Badge variant="outline" className="absolute top-1 right-1 z-20 gap-1 bg-background"><EyeOff className="size-3" /> Hidden on {device}</Badge>}
      <div className={cn('mx-auto flex', stacked && 'flex-col')} style={{ maxWidth: doc.body.width, background: p.contentBg || doc.body.contentBg }}>
        {row.columns.map((c, i) => (
          <CanvasColumn key={c.id} row={row} index={i} style={{ flex: stacked ? undefined : `${weights[i] / total} 1 0%`, width: stacked ? '100%' : undefined }} />
        ))}
      </div>
    </div>
  )
}

function CanvasColumn({ row, index, style }: { row: Row; index: number; style: CSSProperties }) {
  const col = row.columns[index]
  const { setNodeRef, isOver } = useDroppable({ id: `col-${col.id}`, data: { kind: 'column', columnId: col.id } satisfies OverData })
  const p = col.props
  return (
    <div ref={setNodeRef} className="min-w-0" style={{ ...style, padding: sidesCss(p), background: p.bg || undefined, border: p.borderW > 0 ? `${p.borderW}px solid ${p.borderColor}` : undefined }}>
      <SortableContext items={col.blocks.map((b) => b.id)} strategy={verticalListSortingStrategy}>
        {col.blocks.map((b) => <CanvasBlock key={b.id} block={b} columnId={col.id} />)}
      </SortableContext>
      {col.blocks.length === 0 && (
        <div className={cn('m-1 flex min-h-16 items-center justify-center rounded-md border border-dashed text-xs text-muted-foreground', isOver && 'border-primary bg-primary/5 text-foreground')}>Drop a block here</div>
      )}
    </div>
  )
}

const TEXT_TYPES = ['heading', 'paragraph']

function CanvasBlock({ block, columnId }: { block: Block; columnId: string }) {
  const api = useApi()
  const { device, sel } = api
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: block.id, data: { kind: 'block', id: block.id, columnId } satisfies OverData })
  const selected = sel?.kind === 'block' && sel.id === block.id
  const hidden = device === 'desktop' ? block.hideDesktop : block.hideMobile
  const isText = TEXT_TYPES.includes(block.type)
  const html = renderBlock({ ...block, hideDesktop: false, hideMobile: false }, { device, vars: null, highlight: true })
  const p = resolve(block, device)
  const editorRef = useRef<HTMLDivElement>(null)

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn('group/block relative', isDragging && 'opacity-40', hidden && 'opacity-40')}
      onClick={(e) => { e.stopPropagation(); api.select({ kind: 'block', id: block.id }) }}
    >
      <div className={cn('pointer-events-none absolute inset-0 z-10', selected ? 'outline-2 outline-primary' : 'group-hover/block:outline-1 group-hover/block:outline-dashed group-hover/block:outline-muted-foreground')} />
      {hidden && <Badge variant="outline" className="absolute top-1 left-1 z-20 gap-1 bg-background"><EyeOff className="size-3" /> Hidden on {device}</Badge>}
      {selected && (
        <span className="pointer-events-none absolute -top-5 left-0 z-30 rounded-t-sm bg-primary px-1.5 text-xs leading-5 font-medium text-primary-foreground">{BLOCK_META.find((m) => m.type === block.type)?.label ?? block.type}</span>
      )}
      {selected && (
        <div className="absolute -top-4 right-1 z-30 flex items-center gap-0.5 rounded-md border bg-popover p-0.5 shadow-md" onClick={(e) => e.stopPropagation()}>
          <Button ref={setActivatorNodeRef} type="button" variant="ghost" size="icon-xs" aria-label="Drag to move block" className="cursor-grab text-muted-foreground active:cursor-grabbing" {...attributes} {...listeners}><GripVertical /></Button>
          <BlockAi block={block} />
          <Button type="button" variant="ghost" size="icon-xs" aria-label="Duplicate block" title="Duplicate" onClick={() => api.duplicateBlock(block.id)}><Copy /></Button>
          <Button type="button" variant="ghost" size="icon-xs" aria-label="Delete block" title="Delete" onClick={() => api.deleteBlock(block.id)}><Trash2 /></Button>
          <Button type="button" variant="ghost" size="icon-xs" aria-label="Select parent row" title="Select parent row" onClick={() => api.selectParent(block.id)}><ArrowUpToLine /></Button>
        </div>
      )}
      {!selected && (
        <Button ref={setActivatorNodeRef} type="button" variant="outline" size="icon-xs" aria-label="Drag to move block" className="absolute top-1 left-1 z-20 hidden cursor-grab bg-popover text-muted-foreground shadow-md group-hover/block:flex focus-visible:flex active:cursor-grabbing" {...attributes} {...listeners}><GripVertical /></Button>
      )}
      {selected && isText ? (
        <TextEditing block={block} p={p} editorRef={editorRef} />
      ) : (
        <div dangerouslySetInnerHTML={{ __html: html }} onClickCapture={(e) => { if ((e.target as HTMLElement).closest('a')) e.preventDefault() }} />
      )}
    </div>
  )
}

function BlockAi({ block }: { block: Block }) {
  const api = useApi()
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const run = (instruction: string) => { api.aiBlock(block.id, instruction); setOpen(false); setText('') }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button type="button" variant="ghost" size="xs" aria-label="Edit this block with the assistant" title="Edit this block with the assistant" />}>Assistant</PopoverTrigger>
      <PopoverContent className="w-72" align="end">
        <div className="text-sm font-medium">Edit this block with the assistant</div>
        <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (text.trim()) run(text) }}>
          <Input aria-label="Instruction for this block" placeholder="e.g. make it shorter" value={text} onChange={(e) => setText(e.target.value)} />
          <Button type="submit" size="sm">Apply</Button>
        </form>
        <div className="flex flex-wrap gap-1.5">
          {['Make it shorter', 'Friendlier tone', 'More punchy', 'Translate to Urdu', 'Add padding'].map((s) => <Button key={s} type="button" variant="outline" size="xs" onClick={() => run(s)}>{s}</Button>)}
        </div>
      </PopoverContent>
    </Popover>
  )
}

// ---------------------------------------------------------------- inline text editing
const SIZE_OPTS = [12, 14, 16, 18, 20, 24, 28, 32, 40, 48].map((n) => ({ value: String(n), label: `${n}px` }))

function TextEditing({ block, p, editorRef }: { block: Block; p: P; editorRef: React.RefObject<HTMLDivElement | null> }) {
  const api = useApi()
  const saved = useRef<Range | null>(null)
  const emitted = useRef<string>('')
  const setHtml = (html: string) => { emitted.current = html; api.update((d) => ({ ...d, rows: d.rows.map((r) => ({ ...r, columns: r.columns.map((c) => ({ ...c, blocks: c.blocks.map((b) => (b.id === block.id ? { ...b, props: { ...b.props, html } } : b)) })) })) }), `${block.id}:html`) }

  useEffect(() => {
    const el = editorRef.current
    if (!el) return
    if (block.props.html !== emitted.current && el.innerHTML !== block.props.html) el.innerHTML = safeHtml(block.props.html)
  }, [block.props.html, editorRef])
  useEffect(() => {
    editorRef.current?.focus()
    const onSel = () => {
      const s = window.getSelection()
      const el = editorRef.current
      if (s && s.rangeCount && el && el.contains(s.anchorNode)) saved.current = s.getRangeAt(0).cloneRange()
    }
    document.addEventListener('selectionchange', onSel)
    return () => document.removeEventListener('selectionchange', onSel)
  }, [editorRef])

  const restore = () => {
    const el = editorRef.current
    if (!el) return
    el.focus()
    const s = window.getSelection()
    if (s && saved.current) { s.removeAllRanges(); s.addRange(saved.current) }
  }
  const exec = (cmd: string, val?: string) => { restore(); document.execCommand(cmd, false, val); if (editorRef.current) setHtml(editorRef.current.innerHTML) }
  const setSize = (px: string) => {
    restore()
    const s = window.getSelection()
    if (s && !s.isCollapsed) { document.execCommand('insertHTML', false, `<span style="font-size:${px}px">${s.toString().replace(/</g, '&lt;')}</span>`); if (editorRef.current) setHtml(editorRef.current.innerHTML) }
    else api.update((d) => ({ ...d, rows: d.rows.map((r) => ({ ...r, columns: r.columns.map((c) => ({ ...c, blocks: c.blocks.map((b) => (b.id === block.id ? { ...b, props: { ...b.props, fontSize: Number(px) } } : b)) })) })) }), `${block.id}:size`)
  }
  const keep = (e: React.MouseEvent) => e.preventDefault()
  const tag = block.type === 'heading' ? `h${p.level || 2}` : 'p'
  const Tag = tag as 'h2'
  return (
    <div style={{ padding: sidesCss(p), background: p.bg || undefined, border: p.borderW > 0 ? `${p.borderW}px ${p.borderStyle} ${p.borderColor}` : undefined }} className="relative">
      <div className="absolute -top-11 left-0 z-30 flex items-center gap-1 rounded-md border bg-popover p-1 shadow-md" onMouseDown={(e) => { if (!(e.target as HTMLElement).closest('input')) e.preventDefault() }} onClick={(e) => e.stopPropagation()}>
        <div className="w-28"><SelectField aria-label="Font" size="sm" value="" placeholder="Font" options={FONTS.slice(1, 7)} onChange={(v) => exec('fontName', v)} /></div>
        <div className="w-20"><SelectField aria-label="Font size" size="sm" value="" placeholder="Size" options={SIZE_OPTS} onChange={setSize} /></div>
        <Button type="button" variant="ghost" size="icon-xs" aria-label="Bold" onMouseDown={keep} onClick={() => exec('bold')}><Bold /></Button>
        <Button type="button" variant="ghost" size="icon-xs" aria-label="Italic" onMouseDown={keep} onClick={() => exec('italic')}><Italic /></Button>
        <Button type="button" variant="ghost" size="icon-xs" aria-label="Underline" onMouseDown={keep} onClick={() => exec('underline')}><Underline /></Button>
        <Button type="button" variant="ghost" size="icon-xs" aria-label="Strikethrough" onMouseDown={keep} onClick={() => exec('strikeThrough')}><Strikethrough /></Button>
        <MergeTagMenu size="icon-xs" onPick={(t) => exec('insertText', `{{${t}}}`)} />
      </div>
      <Tag
        ref={editorRef as never}
        contentEditable
        suppressContentEditableWarning
        onInput={(e: React.FormEvent<HTMLElement>) => setHtml(e.currentTarget.innerHTML)}
        onClick={(e: React.MouseEvent) => e.stopPropagation()}
        className="min-h-6 outline-none"
        style={{ margin: 0, fontFamily: p.fontFamily || undefined, fontSize: p.fontSize, fontWeight: p.fontWeight, color: p.color, lineHeight: p.lineHeight, letterSpacing: `${p.letterSpacing}px`, textAlign: p.align }}
      />
    </div>
  )
}

