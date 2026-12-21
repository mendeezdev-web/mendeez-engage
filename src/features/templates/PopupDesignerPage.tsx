"use client"

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { DndContext, DragOverlay, PointerSensor, closestCenter, useDraggable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { arrayMove } from '@dnd-kit/sortable'
import { ArrowLeft, Calendar, CheckSquare, Clock, Image as ImageIcon, Mail, Monitor, MousePointerClick, Phone, Redo2, Save, ShoppingBag, Smartphone, Tag, Type, Undo2, User, Users } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/app/page-header'
import { Tile } from '@/components/app/tile'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { Textarea } from '@/components/ui/textarea'
import { DraftWarning, EditorSkeleton, ConnectShopify, PanelHeading, SaveStatus, SwitchRow, TemplateGate } from './chrome'
import { collections, folders, starterTemplates } from './data'
import { useDraft, useHistory } from './history'
import { uid } from './merge'
import { upsertUserTemplate } from './store'
import { ImagePicker } from './email/ImagePicker'
import { EditorContext } from './email/context'
import { PopupFrame } from './popup/PopupView'
import { EL_META, FIELD_KINDS, FORMATS, newEl, popupForTemplate, type ElType, type FieldKind, type PopupDoc, type PopupEl, type PopupFormat } from './popup/model'
import { ColorField, Field, MergeTagMenu, NumField, SegField, SelectField, SliderField } from './ui'

interface PalData { kind: 'new-el'; type: ElType; field?: FieldKind }

function PalItem({ id, data, icon, label, onAdd }: { id: string; data: PalData; icon: ReactNode; label: string; onAdd: () => void }) {
  const d = useDraggable({ id, data })
  return (
    <Tile ref={d.setNodeRef} {...d.attributes} {...d.listeners} onClick={onAdd} title="Drag onto the pop-up or click to add" className={`flex min-h-9 cursor-grab items-center gap-2 px-2.5 py-1.5 active:cursor-grabbing [&_svg]:text-muted-foreground ${d.isDragging ? 'opacity-50' : ''}`}>{icon}<span className="flex-1">{label}</span></Tile>
  )
}
const FIELD_ICONS: Record<FieldKind, ReactNode> = { name: <User className="size-4" />, email: <Mail className="size-4" />, phone: <Phone className="size-4" />, birthday: <Calendar className="size-4" />, gender: <Users className="size-4" />, consent: <CheckSquare className="size-4" /> }
const EL_ICONS: Record<ElType, ReactNode> = { text: <Type className="size-4" />, image: <ImageIcon className="size-4" />, button: <MousePointerClick className="size-4" />, countdown: <Clock className="size-4" />, discount: <Tag className="size-4" />, products: <ShoppingBag className="size-4" />, field: <User className="size-4" /> }

export default function PopupDesignerPage() {
  const { id } = useParams<{ id: string }>()
  return <TemplateGate id={id}><Designer key={id} id={id} /></TemplateGate>
}

function Designer({ id }: { id: string }) {
  const h = useHistory<PopupDoc>(() => popupForTemplate(id))
  const doc = h.state
  const baseName = useMemo(() => starterTemplates.find((t) => t.id === id)?.name ?? 'Untitled pop-up', [id])
  const [name, setName] = useState(baseName)
  const [selected, setSelected] = useState<string | null>(null)
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop')
  const [mode, setMode] = useState<'edit' | 'preview'>('edit')
  const [step, setStep] = useState<'form' | 'success'>('form')
  const [loaded, setLoaded] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [dragLabel, setDragLabel] = useState<string | null>(null)
  const [tplOpen, setTplOpen] = useState(false)
  const [tplName, setTplName] = useState('')
  const [tplFolder, setTplFolder] = useState('Acquisition')
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }))

  useEffect(() => {
    try {
      const raw = localStorage.getItem(`engage:popup:${id}`)
      if (raw) { const d = JSON.parse(raw) as { doc: PopupDoc; name?: string }; h.reset(d.doc); if (d.name) setName(d.name) }
    } catch { setLoadFailed(true) }
    setLoaded(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])
  const lastSaved = useDraft(loaded, `engage:popup:${id}`, () => ({
    value: { doc, name },
    tpl: id.startsWith('new') ? { id, name, channel: 'popup', folder: 'Acquisition', language: 'English', preview: doc.elements.find((e) => e.type === 'text')?.props.text ?? '', updatedAt: new Date().toISOString().slice(0, 10) } : undefined,
  }), [doc, name])

  const set = (patch: Partial<PopupDoc>, key?: string) => h.set((d) => ({ ...d, ...patch }), key)
  const setEl = (elId: string, patch: Record<string, unknown>) => h.set((d) => ({ ...d, elements: d.elements.map((e) => (e.id === elId ? { ...e, props: { ...e.props, ...patch } } : e)) }), `${elId}:${Object.keys(patch)[0]}`)
  const sel = doc.elements.find((e) => e.id === selected)

  const add = (type: ElType, field?: FieldKind, index?: number) => {
    const el = newEl(type, field)
    h.set((d) => { const els = [...d.elements]; els.splice(index ?? els.length, 0, el); return { ...d, elements: els } })
    setSelected(el.id)
  }
  const duplicate = (elId: string) => {
    const i = doc.elements.findIndex((e) => e.id === elId); if (i < 0) return
    const copy: PopupEl = { id: uid('e'), type: doc.elements[i].type, props: { ...doc.elements[i].props } }
    h.set((d) => ({ ...d, elements: [...d.elements.slice(0, i + 1), copy, ...d.elements.slice(i + 1)] })); setSelected(copy.id)
  }
  const remove = (elId: string) => { h.set((d) => ({ ...d, elements: d.elements.filter((e) => e.id !== elId) })); setSelected(null) }

  const onDragEnd = (e: DragEndEvent) => {
    setDragLabel(null)
    const a = e.active.data.current as PalData | { kind: 'el' } | undefined
    if (!a || !e.over) return
    const overIdx = doc.elements.findIndex((x) => x.id === e.over!.id)
    if (a.kind === 'new-el') add(a.type, a.field, overIdx >= 0 ? overIdx : undefined)
    else {
      const from = doc.elements.findIndex((x) => x.id === e.active.id)
      if (from >= 0 && overIdx >= 0 && from !== overIdx) h.set((d) => ({ ...d, elements: arrayMove(d.elements, from, overIdx) }))
    }
  }

  const saveTemplate = () => {
    if (!tplName.trim()) { toast.error('Give the template a name'); return }
    const tid = uid('utpl')
    try { localStorage.setItem(`engage:popup:${tid}`, JSON.stringify({ doc, name: tplName })) } catch { /* ignore */ }
    upsertUserTemplate({ id: tid, name: tplName, channel: 'popup', folder: tplFolder, language: 'English', preview: doc.elements.find((e) => e.type === 'text')?.props.text ?? '', updatedAt: new Date().toISOString().slice(0, 10) })
    setTplOpen(false)
    toast.success(`Saved as template "${tplName}"`)
  }

  return (
    <EditorContext.Provider value={{ uploads: [], addUpload: () => toast('Uploads are available in the email designer library'), savedTimers: [], saveTimer: () => {} }}>
      <PageHeader
        title={name}
        description="Design a pop-up for your Shopify website. Drag elements in, select one to edit it. Changes are saved automatically."
        actions={
          <>
            <Input aria-label="Template name" className="w-44" value={name} onChange={(e) => setName(e.target.value)} />
            <SaveStatus at={lastSaved} />
            <Link href="/templates" className={buttonVariants({ variant: 'outline' })}><ArrowLeft /> Templates</Link>
            <Button variant="outline" onClick={() => { setTplName(name); setTplOpen(true) }}><Save /> Save as template</Button>
          </>
        }
      />
      {loadFailed && <DraftWarning what="pop-up" />}
      {!loaded ? <EditorSkeleton /> : (
      <DndContext id="popup-designer-dnd" sensors={sensors} collisionDetection={closestCenter} onDragStart={(e) => setDragLabel(String((e.active.data.current as PalData)?.kind === 'new-el' ? 'New element' : 'Element'))} onDragEnd={onDragEnd} onDragCancel={() => setDragLabel(null)}>
        <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)] xl:grid-cols-[230px_minmax(0,1fr)_300px]">
          <Card className="gap-0 py-0">
            <ScrollArea className="h-[560px] xl:h-[calc(100vh-14rem)] xl:min-h-[560px]">
              <CardContent className="space-y-4 p-3">
                <div>
                  <PanelHeading>Elements</PanelHeading>
                  <div className="grid gap-1.5">
                    {EL_META.filter((m) => m.type !== 'field').map((m) => <PalItem key={m.type} id={`pal-${m.type}`} data={{ kind: 'new-el', type: m.type }} icon={EL_ICONS[m.type]} label={m.label} onAdd={() => add(m.type)} />)}
                  </div>
                </div>
                <div className="border-t pt-4">
                  <PanelHeading>Form fields</PanelHeading>
                  <div className="grid gap-1.5">
                    {FIELD_KINDS.map((f) => <PalItem key={f.id} id={`pal-field-${f.id}`} data={{ kind: 'new-el', type: 'field', field: f.id }} icon={FIELD_ICONS[f.id]} label={f.label} onAdd={() => add('field', f.id)} />)}
                  </div>
                </div>
                <p className="border-t pt-3 text-xs text-muted-foreground">Drag onto the pop-up, or click to add at the bottom. Drag elements in the pop-up to reorder them.</p>
              </CardContent>
            </ScrollArea>
          </Card>

          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card p-2" role="toolbar" aria-label="Pop-up tools">
              <SegField aria-label="Mode" value={mode} onChange={(v) => { setMode(v as 'edit' | 'preview'); setSelected(null) }} options={[{ value: 'edit', label: 'Edit' }, { value: 'preview', label: 'Live preview' }]} />
              <SegField aria-label="Preview width" value={device} onChange={(v) => setDevice(v as 'desktop' | 'mobile')} options={[{ value: 'desktop', label: <><Monitor /> Desktop</> }, { value: 'mobile', label: <><Smartphone /> Mobile</> }]} />
              {mode === 'edit' && <SegField aria-label="Step to edit" value={step} onChange={(v) => setStep(v as 'form' | 'success')} options={[{ value: 'form', label: 'Form step' }, { value: 'success', label: 'Success step' }]} />}
              <div className="ml-auto flex items-center gap-1">
                <Button variant="ghost" size="icon" aria-label="Undo" disabled={!h.canUndo} onClick={h.undo}><Undo2 /></Button>
                <Button variant="ghost" size="icon" aria-label="Redo" disabled={!h.canRedo} onClick={h.redo}><Redo2 /></Button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-muted-foreground">Format</span>
              <SegField aria-label="Pop-up format" value={doc.format} onChange={(v) => set({ format: v as PopupFormat })} options={FORMATS.map((f) => ({ value: f.id, label: f.label }))} />
            </div>
            <PopupFrame key={mode === 'preview' ? `pv-${doc.format}` : 'edit'} doc={doc} device={device} mode={mode} step={step} selectedId={selected} onSelect={setSelected} onDuplicate={duplicate} onDelete={remove} />
            {mode === 'preview' && <p className="text-center text-xs text-muted-foreground">Interactive preview: fill the form, tick consent and submit to see the success step with the discount code.</p>}
          </div>

          <Card className="gap-0 py-0 lg:col-span-2 xl:col-span-1">
            <ScrollArea className="h-[480px] xl:h-[calc(100vh-14rem)] xl:min-h-[560px]">
              <CardContent className="space-y-4 p-4">
                {sel ? <ElSettings el={sel} onChange={(p) => setEl(sel.id, p)} /> : <PopupSettings doc={doc} onChange={set} />}
              </CardContent>
            </ScrollArea>
          </Card>
        </div>
        <DragOverlay dropAnimation={null}>{dragLabel && <div className="rounded-md border bg-popover px-2.5 py-1 text-xs font-medium text-popover-foreground shadow-md">{dragLabel}</div>}</DragOverlay>
      </DndContext>
      )}

      <Dialog open={tplOpen} onOpenChange={setTplOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Save as template</DialogTitle><DialogDescription>Reuse this pop-up design in future campaigns.</DialogDescription></DialogHeader>
          <Field label="Template name"><Input value={tplName} onChange={(e) => setTplName(e.target.value)} /></Field>
          <Field label="Folder"><SelectField value={tplFolder} onChange={setTplFolder} options={folders.map((f) => ({ value: f, label: f }))} /></Field>
          <DialogFooter><Button onClick={saveTemplate}>Save template</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </EditorContext.Provider>
  )
}

function PopupSettings({ doc, onChange }: { doc: PopupDoc; onChange: (p: Partial<PopupDoc>, key?: string) => void }) {
  return (
    <div className="space-y-4">
      <h2>Pop-up settings</h2>
      {doc.format === 'slidein' && <Field label="Position"><SegField value={doc.slidePos} onChange={(v) => onChange({ slidePos: v as PopupDoc['slidePos'] })} options={[{ value: 'bottom-left', label: 'Bottom left' }, { value: 'bottom-right', label: 'Bottom right' }]} /></Field>}
      {doc.format === 'bar' && <Field label="Position"><SegField value={doc.barPos} onChange={(v) => onChange({ barPos: v as PopupDoc['barPos'] })} options={[{ value: 'top', label: 'Top' }, { value: 'bottom', label: 'Bottom' }]} /></Field>}
      {doc.format === 'teaser' && <Field label="Teaser tab label" hint="The small tab visitors click to open the pop-up."><Input value={doc.teaserLabel} onChange={(e) => onChange({ teaserLabel: e.target.value }, 'tl')} /></Field>}
      {(doc.format === 'centre' || doc.format === 'teaser') && <Field label="Width"><SliderField value={doc.width} min={300} max={640} step={10} suffix="px" onChange={(v) => onChange({ width: v }, 'w')} /></Field>}
      <Field label="Background"><ColorField value={doc.bg} onChange={(v) => onChange({ bg: v }, 'bg')} /></Field>
      <Field label="Text colour"><ColorField value={doc.color} onChange={(v) => onChange({ color: v }, 'c')} /></Field>
      {(doc.format === 'centre' || doc.format === 'slidein' || doc.format === 'teaser') && <Field label="Rounded corners"><SliderField value={doc.radius} min={0} max={32} suffix="px" onChange={(v) => onChange({ radius: v }, 'r')} /></Field>}
      {doc.format === 'centre' && <SwitchRow label="Dim the page behind" checked={doc.overlay} onChange={(c) => onChange({ overlay: c })} />}
      <SwitchRow label="Show close button" checked={doc.closeButton} onChange={(c) => onChange({ closeButton: c })} />
      <Separator />
      <h3 className="text-sm font-medium">After sign-up (success step)</h3>
      <Field label="Heading"><Input value={doc.successHeading} onChange={(e) => onChange({ successHeading: e.target.value }, 'sh')} /></Field>
      <Field label="Message"><Textarea rows={3} value={doc.successMessage} onChange={(e) => onChange({ successMessage: e.target.value }, 'sm')} /></Field>
      <Field label="Unique discount code shown" hint="A unique Shopify code is generated per visitor at sign-up."><Input value={doc.successCode} onChange={(e) => onChange({ successCode: e.target.value }, 'sc')} /></Field>
      <Field label="Also send the code by">
        <div className="space-y-1.5">
          {([['whatsapp', 'WhatsApp'], ['sms', 'SMS'], ['email', 'Email']] as const).map(([k, l]) => (
            <label key={k} className="flex min-h-9 items-center gap-2 text-sm"><Checkbox checked={doc.sendVia[k]} onCheckedChange={(c) => onChange({ sendVia: { ...doc.sendVia, [k]: !!c } })} /> {l}</label>
          ))}
        </div>
      </Field>
      <p className="text-xs text-muted-foreground">Sign-ups create or update the customer profile, record opt-in per channel with its source, and can start the welcome journey. Triggers, pages and audience are set in the campaign wizard.</p>
    </div>
  )
}

function ElSettings({ el, onChange }: { el: PopupEl; onChange: (p: Record<string, unknown>) => void }) {
  const p = el.props
  const align = <Field label="Alignment"><SegField value={p.align} onChange={(v) => onChange({ align: v })} options={[{ value: 'left', label: 'Left' }, { value: 'center', label: 'Centre' }, { value: 'right', label: 'Right' }]} /></Field>
  return (
    <div className="space-y-4">
      <h2 className="capitalize">{el.type === 'field' ? `${p.field} field` : EL_META.find((m) => m.type === el.type)?.label ?? el.type}</h2>
      {el.type === 'text' && (
        <>
          <Field label="Text"><div className="flex gap-1.5"><Textarea rows={3} value={p.text} onChange={(e) => onChange({ text: e.target.value })} /><MergeTagMenu size="icon-sm" onPick={(t) => onChange({ text: `${p.text}{{${t}}}` })} /></div></Field>
          <Field label="Size (px)"><NumField value={p.fontSize} min={10} max={60} onChange={(n) => onChange({ fontSize: n })} /></Field>
          <Field label="Weight"><SelectField value={String(p.weight)} onChange={(v) => onChange({ weight: Number(v) })} options={[{ value: '400', label: 'Regular' }, { value: '600', label: 'Semibold' }, { value: '700', label: 'Bold' }]} /></Field>
          <Field label="Colour (empty uses pop-up text colour)"><ColorField value={p.color} allowEmpty onChange={(v) => onChange({ color: v })} /></Field>
          {align}
        </>
      )}
      {el.type === 'image' && (
        <>
          <Field label="Image"><ImagePicker value={p.src} onChange={(v) => onChange({ src: v })} /></Field>
          <Field label="Alt text"><Input value={p.alt} onChange={(e) => onChange({ alt: e.target.value })} /></Field>
          <Field label="Width"><SliderField value={p.widthPct} min={20} max={100} suffix="%" onChange={(v) => onChange({ widthPct: v })} /></Field>
          <Field label="Rounded corners (px)"><NumField value={p.radius} min={0} max={50} onChange={(n) => onChange({ radius: n })} /></Field>
          {align}
        </>
      )}
      {el.type === 'button' && (
        <>
          <Field label="Label"><Input value={p.label} onChange={(e) => onChange({ label: e.target.value })} /></Field>
          <Field label="When clicked"><SelectField value={p.action} onChange={(v) => onChange({ action: v })} options={[{ value: 'submit', label: 'Submit the form' }, { value: 'link', label: 'Open a link' }, { value: 'close', label: 'Close the pop-up' }]} /></Field>
          {p.action === 'link' && <Field label="URL"><Input value={p.url} onChange={(e) => onChange({ url: e.target.value })} /></Field>}
          <Field label="Background"><ColorField value={p.bg} onChange={(v) => onChange({ bg: v })} /></Field>
          <Field label="Text colour"><ColorField value={p.textColor} onChange={(v) => onChange({ textColor: v })} /></Field>
          <Field label="Rounded corners (px)"><NumField value={p.radius} min={0} max={40} onChange={(n) => onChange({ radius: n })} /></Field>
          <SwitchRow label="Full width" checked={p.fullWidth} onChange={(c) => onChange({ fullWidth: c })} />
        </>
      )}
      {el.type === 'countdown' && (
        <>
          <Field label="Counts down to"><Input type="datetime-local" value={p.target} onChange={(e) => onChange({ target: e.target.value })} /></Field>
          <Field label="Box colour"><ColorField value={p.bg} onChange={(v) => onChange({ bg: v })} /></Field>
          <Field label="Digit colour"><ColorField value={p.textColor} onChange={(v) => onChange({ textColor: v })} /></Field>
          <SwitchRow label="Show labels" checked={p.labels} onChange={(c) => onChange({ labels: c })} />
        </>
      )}
      {el.type === 'discount' && (
        <>
          <Field label="Label"><Input value={p.label} onChange={(e) => onChange({ label: e.target.value })} /></Field>
          <Field label="Code"><Input className="font-mono" aria-label="Code" value={p.code} onChange={(e) => onChange({ code: e.target.value })} /></Field>
          <Field label="Expiry text"><Input value={p.expiry} onChange={(e) => onChange({ expiry: e.target.value })} /></Field>
          <Field label="Background"><ColorField value={p.bg} onChange={(v) => onChange({ bg: v })} /></Field>
          <Field label="Border colour"><ColorField value={p.border} onChange={(v) => onChange({ border: v })} /></Field>
          <Field label="Text colour"><ColorField value={p.textColor} onChange={(v) => onChange({ textColor: v })} /></Field>
        </>
      )}
      {el.type === 'products' && (
        <>
          {collections.length === 0 && <ConnectShopify className="py-3" />}
          <Field label="Collection"><SelectField value={p.collection} onChange={(v) => onChange({ collection: v })} options={collections.map((c) => ({ value: c.name, label: c.name }))} /></Field>
          <Field label="Number of products"><SegField value={String(p.count)} onChange={(v) => onChange({ count: Number(v) })} options={[1, 2, 3, 4].map((n) => ({ value: String(n), label: String(n) }))} /></Field>
          <Field label="Products per row"><SegField value={String(p.perRow)} onChange={(v) => onChange({ perRow: Number(v) })} options={[1, 2, 3, 4].map((n) => ({ value: String(n), label: String(n) }))} /></Field>
          <SwitchRow label="Show price" checked={p.showPrice} onChange={(c) => onChange({ showPrice: c })} />
          <SwitchRow label="Show button" checked={p.showButton} onChange={(c) => onChange({ showButton: c })} />
        </>
      )}
      {el.type === 'field' && (
        <>
          <Field label="Field"><SelectField value={p.field} onChange={(v) => onChange({ field: v })} options={FIELD_KINDS.map((k) => ({ value: k.id, label: k.label }))} /></Field>
          {p.field === 'consent' ? (
            <>
              <Field label="Consent text"><Textarea rows={3} value={p.consentText} onChange={(e) => onChange({ consentText: e.target.value })} /></Field>
              <Field label="Opt-in channel recorded"><SelectField value={p.consentChannel} onChange={(v) => onChange({ consentChannel: v })} options={[{ value: 'all', label: 'All channels' }, { value: 'whatsapp', label: 'WhatsApp' }, { value: 'sms', label: 'SMS' }, { value: 'email', label: 'Email' }]} /></Field>
            </>
          ) : (
            <>
              <Field label="Label"><Input value={p.label} onChange={(e) => onChange({ label: e.target.value })} /></Field>
              {p.field !== 'gender' && p.field !== 'birthday' && <Field label="Placeholder"><Input value={p.placeholder} onChange={(e) => onChange({ placeholder: e.target.value })} /></Field>}
            </>
          )}
          <SwitchRow label="Required" checked={p.required} onChange={(c) => onChange({ required: c })} />
        </>
      )}
      <p className="text-xs text-muted-foreground">Drag the element in the pop-up to move it.</p>
    </div>
  )
}

