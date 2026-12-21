"use client"

import { useState, type ReactNode } from 'react'
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { AlignCenter, AlignLeft, AlignRight, BookmarkPlus, GripVertical, Plus, Trash2, X } from 'lucide-react'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion'
import { Badge } from '@/components/ui/badge'
import { Tile } from '@/components/app/tile'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { catalog, collections } from '../data'
import { ConnectShopify, SwitchRow } from '../chrome'
import { ColorField, FONTS, Field, MergeTagMenu, NumField, SegField, SelectField, SliderField } from '../ui'
import { useEditorEnv } from './context'
import { ImagePicker } from './ImagePicker'
import { BLOCK_META, LAYOUTS, resolve, type Block, type P, type Row } from './model'
import { SOCIAL_NETWORKS } from './render'

type Opt = { value: string; label: string }
type F =
  | { kind: 'text' | 'textarea' | 'code' | 'datetime'; key: string; label: string; merge?: boolean; show?: (p: P) => boolean; hint?: string }
  | { kind: 'number'; key: string; label: string; min?: number; max?: number; step?: number; mobile?: boolean; show?: (p: P) => boolean }
  | { kind: 'slider'; key: string; label: string; min: number; max: number; step?: number; suffix?: string; mobile?: boolean; show?: (p: P) => boolean }
  | { kind: 'color'; key: string; label: string; empty?: boolean; show?: (p: P) => boolean }
  | { kind: 'switch'; key: string; label: string; show?: (p: P) => boolean }
  | { kind: 'select' | 'seg'; key: string; label: string; options: Opt[]; mobile?: boolean; show?: (p: P) => boolean }
  | { kind: 'align'; key: string; label: string; mobile?: boolean }
  | { kind: 'sides'; prefix: string; label: string; mobile?: boolean }
  | { kind: 'corners'; label: string }
  | { kind: 'image'; key: string; label: string; show?: (p: P) => boolean }
  | { kind: 'links'; key: string; label: string; networks?: boolean }
  | { kind: 'grid' }
  | { kind: 'products' }
  | { kind: 'labels' }
  | { kind: 'timers' }
  | { kind: 'videofile' }
type Section = { title: string; fields: F[] }

const WEIGHTS: Opt[] = [{ value: '400', label: 'Regular' }, { value: '500', label: 'Medium' }, { value: '600', label: 'Semibold' }, { value: '700', label: 'Bold' }]

const typo = (heading: boolean): F[] => [
  { kind: 'select', key: 'fontFamily', label: 'Font', options: FONTS },
  { kind: 'number', key: 'fontSize', label: 'Size (px)', min: 8, max: 72, mobile: true },
  { kind: 'select', key: 'fontWeight', label: 'Weight', options: WEIGHTS },
  { kind: 'color', key: 'color', label: 'Colour' },
  { kind: 'number', key: 'lineHeight', label: 'Line height', min: 1, max: 3, step: 0.1, mobile: true },
  { kind: 'number', key: 'letterSpacing', label: 'Letter spacing (px)', min: -2, max: 10, step: 0.5, mobile: true },
  { kind: 'align', key: 'align', label: 'Alignment', mobile: true },
  { kind: 'text', key: 'link', label: 'Link (optional)' },
  ...(heading ? ([{ kind: 'select', key: 'level', label: 'Level', options: [1, 2, 3, 4].map((n) => ({ value: String(n), label: `H${n}` })) }] as F[]) : []),
]

const PRODUCT_TOGGLES: [string, string][] = [['showImage', 'Image'], ['showName', 'Name'], ['showPrice', 'Price'], ['showSale', 'Sale price (old price struck out)'], ['showBadge', 'Discount badge'], ['showDesc', 'Short description'], ['showButton', 'Button']]

function sectionsFor(type: Block['type']): Section[] {
  switch (type) {
    case 'heading': return [{ title: 'Heading', fields: typo(true) }]
    case 'paragraph': return [{ title: 'Paragraph', fields: typo(false) }]
    case 'button': return [
      { title: 'Action', fields: [
        { kind: 'text', key: 'label', label: 'Button text', merge: true },
        { kind: 'seg', key: 'actionType', label: 'Action', options: [{ value: 'website', label: 'Website' }, { value: 'email', label: 'Email' }, { value: 'phone', label: 'Phone' }] },
        { kind: 'text', key: 'url', label: 'URL / address / number', merge: true },
        { kind: 'switch', key: 'newTab', label: 'Open in a new tab', show: (p) => p.actionType === 'website' },
      ] },
      { title: 'Style', fields: [
        { kind: 'color', key: 'btnBg', label: 'Background' }, { kind: 'color', key: 'btnColor', label: 'Text colour' },
        { kind: 'seg', key: 'widthMode', label: 'Width', options: [{ value: 'auto', label: 'Auto' }, { value: 'custom', label: 'Custom' }] },
        { kind: 'slider', key: 'widthPct', label: 'Width', min: 10, max: 100, suffix: '%', mobile: true, show: (p) => p.widthMode === 'custom' },
        { kind: 'number', key: 'fontSize', label: 'Font size (px)', min: 8, max: 40, mobile: true },
        { kind: 'select', key: 'fontWeight', label: 'Weight', options: WEIGHTS },
        { kind: 'number', key: 'lineHeight', label: 'Line height', min: 1, max: 3, step: 0.1 },
        { kind: 'number', key: 'letterSpacing', label: 'Letter spacing (px)', min: -2, max: 10, step: 0.5 },
        { kind: 'align', key: 'align', label: 'Alignment', mobile: true },
        { kind: 'sides', prefix: 'bp', label: 'Button padding (px)', mobile: true },
        { kind: 'number', key: 'bW', label: 'Border width (px)', min: 0, max: 10 }, { kind: 'color', key: 'bColor', label: 'Border colour' },
        { kind: 'corners', label: 'Rounded corners (px)' },
      ] },
    ]
    case 'image': return [{ title: 'Image', fields: [
      { kind: 'image', key: 'src', label: 'Source' }, { kind: 'text', key: 'alt', label: 'Alt text', hint: 'Describes the image when images are blocked.' }, { kind: 'text', key: 'link', label: 'Link when clicked', merge: true },
      { kind: 'slider', key: 'widthPct', label: 'Width', min: 10, max: 100, suffix: '%', mobile: true }, { kind: 'align', key: 'align', label: 'Alignment', mobile: true },
      { kind: 'number', key: 'radius', label: 'Rounded corners (px)', min: 0, max: 100 },
    ] }]
    case 'products': return [
      { title: 'Products', fields: [{ kind: 'products' }] },
      { title: 'What to show', fields: [
        ...PRODUCT_TOGGLES.map(([key, label]) => ({ kind: 'switch', key, label }) as F),
        { kind: 'text', key: 'buttonText', label: 'Button text', show: (p) => p.showButton },
        { kind: 'color', key: 'btnBg', label: 'Button colour', show: (p) => p.showButton }, { kind: 'color', key: 'btnColor', label: 'Button text colour', show: (p) => p.showButton },
        { kind: 'number', key: 'btnRadius', label: 'Button corners (px)', min: 0, max: 30, show: (p) => p.showButton },
        { kind: 'switch', key: 'skipOOS', label: 'Skip out-of-stock products' },
      ] },
      { title: 'Style', fields: [
        { kind: 'select', key: 'fontFamily', label: 'Font', options: FONTS }, { kind: 'number', key: 'fontSize', label: 'Font size (px)', min: 8, max: 30 }, { kind: 'color', key: 'color', label: 'Text colour' },
        { kind: 'align', key: 'align', label: 'Alignment' }, { kind: 'slider', key: 'gap', label: 'Spacing', min: 0, max: 40, suffix: 'px' },
        { kind: 'select', key: 'imageRatio', label: 'Image shape', options: [{ value: 'portrait', label: 'Portrait' }, { value: 'square', label: 'Square' }, { value: 'landscape', label: 'Landscape' }] },
      ] },
    ]
    case 'video': return [{ title: 'Video', fields: [
      { kind: 'seg', key: 'sourceType', label: 'Source', options: [{ value: 'link', label: 'Paste link' }, { value: 'upload', label: 'Upload file' }] },
      { kind: 'text', key: 'url', label: 'Video link (YouTube, Vimeo, Instagram or any URL)', show: (p) => p.sourceType === 'link' },
      { kind: 'videofile' },
      { kind: 'image', key: 'thumb', label: 'Thumbnail (replace with your own image or GIF)' },
      { kind: 'slider', key: 'widthPct', label: 'Width', min: 20, max: 100, suffix: '%', mobile: true }, { kind: 'align', key: 'align', label: 'Alignment', mobile: true },
      { kind: 'number', key: 'radius', label: 'Rounded corners (px)', min: 0, max: 50 },
      { kind: 'select', key: 'playStyle', label: 'Play icon', options: [{ value: 'circle', label: 'Circle' }, { value: 'square', label: 'Rounded square' }, { value: 'none', label: 'None' }] },
      { kind: 'switch', key: 'tracking', label: 'Track clicks' },
    ] }]
    case 'social': return [{ title: 'Social', fields: [
      { kind: 'links', key: 'items', label: 'Icons', networks: true },
      { kind: 'select', key: 'style', label: 'Icon style', options: [{ value: 'circle', label: 'Circle' }, { value: 'square', label: 'Square' }, { value: 'plain', label: 'Plain' }] },
      { kind: 'slider', key: 'size', label: 'Size', min: 20, max: 64, suffix: 'px', mobile: true }, { kind: 'slider', key: 'spacing', label: 'Spacing', min: 0, max: 30, suffix: 'px' }, { kind: 'align', key: 'align', label: 'Alignment', mobile: true },
    ] }]
    case 'divider': return [{ title: 'Divider', fields: [
      { kind: 'select', key: 'lineStyle', label: 'Line style', options: [{ value: 'solid', label: 'Solid' }, { value: 'dashed', label: 'Dashed' }, { value: 'dotted', label: 'Dotted' }] },
      { kind: 'slider', key: 'thickness', label: 'Thickness', min: 1, max: 10, suffix: 'px' }, { kind: 'color', key: 'color', label: 'Colour' }, { kind: 'slider', key: 'widthPct', label: 'Width', min: 10, max: 100, suffix: '%' }, { kind: 'align', key: 'align', label: 'Alignment' },
    ] }]
    case 'timer': return [{ title: 'Timer', fields: [
      { kind: 'timers' },
      { kind: 'datetime', key: 'target', label: 'Countdown to' },
      { kind: 'select', key: 'tz', label: 'Time zone', options: [{ value: 'Asia/Karachi', label: 'Pakistan (PKT)' }, { value: 'Asia/Dubai', label: 'Dubai (GST)' }, { value: 'Europe/London', label: 'London' }, { value: 'America/New_York', label: 'New York' }, { value: 'UTC', label: 'UTC' }] },
      { kind: 'color', key: 'timerBg', label: 'Box colour' }, { kind: 'color', key: 'timerColor', label: 'Digit colour' }, { kind: 'color', key: 'labelColor', label: 'Label colour' },
      { kind: 'switch', key: 'showDays', label: 'Show days' }, { kind: 'labels' },
      { kind: 'text', key: 'expiredText', label: 'Shown after it ends' }, { kind: 'align', key: 'align', label: 'Alignment' },
    ] }]
    case 'menu': return [{ title: 'Menu', fields: [
      { kind: 'links', key: 'items', label: 'Links' },
      { kind: 'select', key: 'separator', label: 'Separator', options: [{ value: '|', label: 'Pipe |' }, { value: '/', label: 'Slash /' }, { value: '•', label: 'Dot' }, { value: '-', label: 'Dash' }, { value: ' ', label: 'None' }] },
      { kind: 'number', key: 'fontSize', label: 'Size (px)', min: 8, max: 30, mobile: true }, { kind: 'color', key: 'color', label: 'Colour' }, { kind: 'switch', key: 'bold', label: 'Bold' }, { kind: 'switch', key: 'underline', label: 'Underline' }, { kind: 'align', key: 'align', label: 'Alignment', mobile: true },
    ] }]
    case 'table': return [{ title: 'Table', fields: [
      { kind: 'number', key: 'rowsN', label: 'Rows', min: 1, max: 12 }, { kind: 'number', key: 'colsN', label: 'Columns', min: 1, max: 6 },
      { kind: 'switch', key: 'headerRow', label: 'Header row' }, { kind: 'grid' },
      { kind: 'color', key: 'borderColor', label: 'Border colour' }, { kind: 'slider', key: 'cellPad', label: 'Cell padding', min: 0, max: 30, suffix: 'px' },
      { kind: 'color', key: 'headerBg', label: 'Header background', show: (p) => p.headerRow }, { kind: 'number', key: 'fontSize', label: 'Font size (px)', min: 8, max: 30, mobile: true }, { kind: 'color', key: 'color', label: 'Text colour' },
    ] }]
    case 'feedback': return [{ title: 'Customer feedback', fields: [
      { kind: 'text', key: 'question', label: 'Question', merge: true }, { kind: 'seg', key: 'ratingType', label: 'Rating', options: [{ value: 'stars', label: 'Stars' }, { value: 'emoji', label: 'Emoji' }], hint: undefined } as F,
      { kind: 'color', key: 'color', label: 'Star colour', show: (p) => p.ratingType === 'stars' }, { kind: 'color', key: 'textColor', label: 'Question colour' }, { kind: 'align', key: 'align', label: 'Alignment' },
    ] }]
    case 'html': return [{ title: 'Custom HTML', fields: [{ kind: 'code', key: 'code', label: 'HTML code' }] }]
    case 'spacer': return [{ title: 'Spacer', fields: [{ kind: 'slider', key: 'height', label: 'Height', min: 4, max: 160, suffix: 'px', mobile: true }] }]
    case 'coupon': return [{ title: 'Coupon code', fields: [
      { kind: 'text', key: 'label', label: 'Label', merge: true }, { kind: 'text', key: 'code', label: "Code (customer's unique code)", merge: true, hint: 'Uses the unique voucher generated per customer at send time.' }, { kind: 'text', key: 'expiry', label: 'Expiry text', merge: true },
      { kind: 'color', key: 'couponBg', label: 'Background' }, { kind: 'color', key: 'couponColor', label: 'Text colour' }, { kind: 'color', key: 'couponBorder', label: 'Border colour' }, { kind: 'number', key: 'fontSize', label: 'Code size (px)', min: 12, max: 48 }, { kind: 'align', key: 'align', label: 'Alignment' },
    ] }]
  }
}

const COMMON: Section[] = [
  { title: 'Spacing', fields: [{ kind: 'sides', prefix: 'pad', label: 'Padding (px)', mobile: true }] },
  { title: 'Background and border', fields: [
    { kind: 'color', key: 'bg', label: 'Background', empty: true }, { kind: 'number', key: 'borderW', label: 'Border width (px)', min: 0, max: 20 }, { kind: 'color', key: 'borderColor', label: 'Border colour' },
    { kind: 'select', key: 'borderStyle', label: 'Border style', options: [{ value: 'solid', label: 'Solid' }, { value: 'dashed', label: 'Dashed' }, { value: 'dotted', label: 'Dotted' }] },
  ] },
]

// ---- generic accessors: Desktop edits `props`, Mobile edits `mobile` overrides ----
interface Acc { get: (k: string) => unknown; set: (k: string, v: unknown) => void; mobile: boolean; props: P }

const alignOpts = [{ value: 'left', label: <AlignLeft /> }, { value: 'center', label: <AlignCenter /> }, { value: 'right', label: <AlignRight /> }]

function SortableItem({ id, children }: { id: string; children: (h: ReactNode) => ReactNode }) {
  const s = useSortable({ id })
  const handle = (
    <Button type="button" variant="ghost" size="icon-xs" aria-label="Drag to reorder" className="cursor-grab text-muted-foreground" {...s.attributes} {...s.listeners}><GripVertical /></Button>
  )
  return <div ref={s.setNodeRef} style={{ transform: CSS.Transform.toString(s.transform), transition: s.transition }} className={s.isDragging ? 'opacity-60' : ''}>{children(handle)}</div>
}

function FieldView({ f, acc, onSaveTimer }: { f: F; acc: Acc; onSaveTimer?: () => void }) {
  const env = useEditorEnv()
  const [search, setSearch] = useState('')
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }))
  const v = (k: string) => acc.get(k)
  if ('show' in f && f.show && !f.show(acc.props)) return null
  if (acc.mobile && 'mobile' in f && !f.mobile) return null
  if (acc.mobile && !('mobile' in f) && f.kind !== 'sides' && f.kind !== 'products') return null

  switch (f.kind) {
    case 'text':
      return (
        <Field label={f.label} hint={f.hint}>
          <div className="flex gap-1.5">
            <Input value={String(v(f.key) ?? '')} onChange={(e) => acc.set(f.key, e.target.value)} />
            {f.merge && <MergeTagMenu size="icon-sm" onPick={(t) => acc.set(f.key, `${v(f.key) ?? ''}{{${t}}}`)} />}
          </div>
        </Field>
      )
    case 'datetime':
      return <Field label={f.label}><Input type="datetime-local" value={String(v(f.key))} onChange={(e) => acc.set(f.key, e.target.value)} /></Field>
    case 'textarea':
    case 'code':
      return <Field label={f.label} hint={f.hint}><Textarea rows={f.kind === 'code' ? 10 : 4} className={f.kind === 'code' ? 'font-mono text-xs' : ''} value={String(v(f.key) ?? '')} onChange={(e) => acc.set(f.key, e.target.value)} /></Field>
    case 'number':
      return <Field label={f.label}><NumField value={Number(v(f.key))} min={f.min} max={f.max} step={f.step} onChange={(n) => acc.set(f.key, n)} /></Field>
    case 'slider':
      return <Field label={f.label}><SliderField value={Number(v(f.key))} min={f.min} max={f.max} step={f.step} suffix={f.suffix} onChange={(n) => acc.set(f.key, n)} /></Field>
    case 'color':
      return <Field label={f.label}><ColorField value={String(v(f.key) ?? '')} allowEmpty={f.empty} onChange={(c) => acc.set(f.key, c)} /></Field>
    case 'switch':
      return (
        <SwitchRow label={f.label} checked={!!v(f.key)} onChange={(c) => acc.set(f.key, c)} />
      )
    case 'select':
      return <Field label={f.label}><SelectField value={String(v(f.key) ?? '')} options={f.options} onChange={(x) => acc.set(f.key, typeof acc.props[f.key] === 'number' || f.key === 'level' ? Number(x) : x)} /></Field>
    case 'seg':
      return <Field label={f.label}><SegField value={String(v(f.key))} options={f.options} onChange={(x) => acc.set(f.key, x)} /></Field>
    case 'align':
      return <Field label={f.label}><SegField value={String(v(f.key) ?? 'left')} options={alignOpts} onChange={(x) => acc.set(f.key, x)} /></Field>
    case 'sides':
      return (
        <Field label={f.label}>
          <div className="grid grid-cols-4 gap-1.5">
            {(['T', 'R', 'B', 'L'] as const).map((s) => (
              <div key={s} className="space-y-1"><NumField aria-label={`${f.label} ${s === 'T' ? 'top' : s === 'R' ? 'right' : s === 'B' ? 'bottom' : 'left'}`} value={Number(v(f.prefix + s) ?? 0)} min={0} max={200} onChange={(n) => acc.set(f.prefix + s, n)} /><div className="text-center text-xs text-muted-foreground">{s === 'T' ? 'Top' : s === 'R' ? 'Right' : s === 'B' ? 'Bottom' : 'Left'}</div></div>
            ))}
          </div>
        </Field>
      )
    case 'corners':
      return (
        <Field label={f.label}>
          <div className="grid grid-cols-4 gap-1.5">
            {(['rTL', 'rTR', 'rBR', 'rBL'] as const).map((k, i) => (
              <div key={k} className="space-y-1"><NumField aria-label={`Corner radius ${['top left', 'top right', 'bottom right', 'bottom left'][i]}`} value={Number(v(k) ?? 0)} min={0} max={60} onChange={(n) => acc.set(k, n)} /><div className="text-center text-xs text-muted-foreground">{['TL', 'TR', 'BR', 'BL'][i]}</div></div>
            ))}
          </div>
        </Field>
      )
    case 'image':
      return <Field label={f.label}><ImagePicker value={String(v(f.key) ?? '')} onChange={(u) => acc.set(f.key, u)} /></Field>
    case 'videofile':
      return acc.props.sourceType === 'upload' ? (
        <Field label="Video file (MP4 or MOV, up to 60 seconds)" hint="We host the file and create a thumbnail automatically.">
          <Input type="file" accept="video/mp4,video/quicktime" onChange={(e) => { const file = e.target.files?.[0]; if (file) acc.set('fileName', file.name) }} />
          {acc.props.fileName && <Badge variant="secondary" className="mt-1">{String(acc.props.fileName)}</Badge>}
        </Field>
      ) : null
    case 'links': {
      const items = (v(f.key) as { network?: string; label?: string; url: string }[]) ?? []
      const upd = (i: number, patch: Partial<{ network: string; label: string; url: string }>) => acc.set(f.key, items.map((it, ix) => (ix === i ? { ...it, ...patch } : it)))
      return (
        <Field label={f.label}>
          <div className="space-y-2">
            {items.map((it, i) => (
              <div key={i} className="flex items-center gap-1.5 border-b pb-2 last:border-b-0 last:pb-0">
                <div className="grid flex-1 gap-1.5">
                  {f.networks ? <SelectField size="sm" value={it.network ?? 'instagram'} options={SOCIAL_NETWORKS.map((n) => ({ value: n, label: n[0].toUpperCase() + n.slice(1) }))} onChange={(x) => upd(i, { network: x })} /> : <Input placeholder="Label" value={it.label ?? ''} onChange={(e) => upd(i, { label: e.target.value })} />}
                  <Input placeholder="https://..." value={it.url} onChange={(e) => upd(i, { url: e.target.value })} />
                </div>
                <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove item ${i + 1}`} onClick={() => acc.set(f.key, items.filter((_, ix) => ix !== i))}><X /></Button>
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" onClick={() => acc.set(f.key, [...items, f.networks ? { network: 'instagram', url: '' } : { label: 'Link', url: '' }])}><Plus /> Add</Button>
          </div>
        </Field>
      )
    }
    case 'grid': {
      const cells = (v('cells') as string[][]) ?? []
      const rows = Number(v('rowsN')), cols = Number(v('colsN'))
      return (
        <Field label="Cells">
          <div className="space-y-1.5">
            {Array.from({ length: rows }, (_, r) => (
              <div key={r} className="flex gap-1.5">
                {Array.from({ length: cols }, (_, c) => (
                  <Input key={c} aria-label={`Row ${r + 1}, column ${c + 1}`} className="min-w-0 px-1.5 text-xs" value={cells[r]?.[c] ?? ''} onChange={(e) => {
                    const next = Array.from({ length: rows }, (_, rr) => Array.from({ length: cols }, (_, cc) => cells[rr]?.[cc] ?? ''))
                    next[r][c] = e.target.value
                    acc.set('cells', next)
                  }} />
                ))}
              </div>
            ))}
          </div>
        </Field>
      )
    }
    case 'labels': {
      const l = v('labels') as Record<string, string>
      return (
        <Field label="Labels">
          <div className="grid grid-cols-4 gap-1.5">{(['d', 'h', 'm', 's'] as const).map((k) => <Input key={k} aria-label={`Label for ${{ d: 'days', h: 'hours', m: 'minutes', s: 'seconds' }[k]}`} className="px-1.5 text-xs" value={l[k]} onChange={(e) => acc.set('labels', { ...l, [k]: e.target.value })} />)}</div>
        </Field>
      )
    }
    case 'timers':
      return (
        <Field label="My timers">
          <div className="flex flex-wrap gap-1.5">
            {env.savedTimers.map((t) => <Button key={t.id} type="button" variant="outline" size="xs" onClick={() => Object.entries(t.props).forEach(([k, val]) => acc.set(k, val))}>{t.name}</Button>)}
            <Button type="button" variant="secondary" size="xs" onClick={onSaveTimer}><BookmarkPlus /> Save this timer</Button>
          </div>
        </Field>
      )
    case 'products': {
      const p = acc.props
      const selected = (p.productIds as string[]) ?? []
      const results = catalog.filter((c) => !search || c.title.toLowerCase().includes(search.toLowerCase()) || c.sku.toLowerCase().includes(search.toLowerCase()))
      const onDrag = (e: DragEndEvent) => {
        if (!e.over || e.active.id === e.over.id) return
        acc.set('productIds', arrayMove(selected, selected.indexOf(String(e.active.id)), selected.indexOf(String(e.over.id))))
      }
      return (
        <div className="space-y-3">
          {!acc.mobile && (
            <>
              <Field label="Source"><SegField value={String(p.source)} options={[{ value: 'selected', label: 'Selected products' }, { value: 'collection', label: 'Collection' }]} onChange={(x) => acc.set('source', x)} /></Field>
              {!catalog.length ? <ConnectShopify /> : p.source === 'selected' ? (
                <>
                  <Field label="Search Shopify by name or SKU"><Input placeholder="Search products" value={search} onChange={(e) => setSearch(e.target.value)} /></Field>
                  <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border p-1.5">
                    {results.map((c) => (
                      <label key={c.id} className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-sm hover:bg-muted">
                        <Checkbox checked={selected.includes(c.id)} onCheckedChange={(on) => acc.set('productIds', on ? [...selected, c.id] : selected.filter((x) => x !== c.id))} />
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={c.image} alt="" className="size-7 rounded object-cover" />
                        <span className="flex-1 truncate">{c.title}</span>
                        {!c.inStock && <Badge variant="outline">Out of stock</Badge>}
                      </label>
                    ))}
                    {!results.length && <p className="p-2 text-xs text-muted-foreground">No products found.</p>}
                  </div>
                  {selected.length > 0 && (
                    <Field label="Order (drag to reorder)">
                      <DndContext id="prod-order" sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDrag}>
                        <SortableContext items={selected} strategy={verticalListSortingStrategy}>
                          <div className="space-y-1">
                            {selected.map((id) => (
                              <SortableItem key={id} id={id}>
                                {(handle) => (
                                  <div className="flex items-center gap-2 rounded-md border bg-background px-2 py-1 text-sm">{handle}<span className="flex-1 truncate">{catalog.find((c) => c.id === id)?.title}</span>
                                    <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove product ${catalog.find((c) => c.id === id)?.title ?? id}`} onClick={() => acc.set('productIds', selected.filter((x) => x !== id))}><X /></Button></div>
                                )}
                              </SortableItem>
                            ))}
                          </div>
                        </SortableContext>
                      </DndContext>
                    </Field>
                  )}
                </>
              ) : (
                <>
                  <Field label="Collection (name or number)"><SelectField value={String(p.collection)} options={collections.map((c) => ({ value: c.name, label: `${c.name} (#${c.id})` }))} onChange={(x) => acc.set('collection', x)} /></Field>
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="Number of products"><SelectField value={String(p.count)} options={[2, 4, 6, 8, 10, 12].map((n) => ({ value: String(n), label: String(n) }))} onChange={(x) => acc.set('count', Number(x))} /></Field>
                    <Field label="Sort"><SelectField value={String(p.sort)} options={[{ value: 'collection', label: 'Collection order' }, { value: 'bestsellers', label: 'Bestsellers' }, { value: 'newest', label: 'Newest' }, { value: 'price-asc', label: 'Price low to high' }, { value: 'price-desc', label: 'Price high to low' }]} onChange={(x) => acc.set('sort', x)} /></Field>
                  </div>
                </>
              )}
              <Field label="Rows"><SelectField value={String(p.rows)} options={[1, 2, 3, 4].map((n) => ({ value: String(n), label: String(n) }))} onChange={(x) => acc.set('rows', Number(x))} /></Field>
            </>
          )}
          <Field label={acc.mobile ? 'Products per row on mobile' : 'Products per row'}>
            <SegField value={String(acc.get('perRow'))} options={(acc.mobile ? [1, 2] : [1, 2, 3, 4]).map((n) => ({ value: String(n), label: String(n) }))} onChange={(x) => acc.set('perRow', Number(x))} />
          </Field>
          {!acc.mobile && <p className="text-xs text-muted-foreground">Prices and stock are taken from Shopify when the email is sent.</p>}
        </div>
      )
    }
  }
}

function Sections({ sections, acc, onSaveTimer }: { sections: Section[]; acc: Acc; onSaveTimer?: () => void }) {
  return (
    <div className="divide-y">
      {sections.map((s) => {
        const visible = acc.mobile ? s.fields.filter((f) => ('mobile' in f && f.mobile) || f.kind === 'sides' || f.kind === 'products') : s.fields
        if (!visible.length) return null
        return (
          <section key={s.title} className="space-y-3 py-4 first:pt-0 last:pb-0" aria-label={s.title}>
            <h3 className="text-sm font-medium">{s.title}</h3>
            {s.fields.map((f, i) => <FieldView key={i} f={f} acc={acc} onSaveTimer={onSaveTimer} />)}
          </section>
        )
      })}
    </div>
  )
}

export function BlockSettings({ block, onChange, onSaveReusable, onDelete }: { block: Block; onChange: (fn: (b: Block) => Block, key: string) => void; onSaveReusable: () => void; onDelete: () => void }) {
  const env = useEditorEnv()
  const [tab, setTab] = useState('desktop')
  const mobile = tab === 'mobile'
  const props = resolve(block, mobile ? 'mobile' : 'desktop')
  const acc: Acc = {
    mobile, props,
    get: (k) => (mobile ? (block.mobile[k] ?? block.props[k]) : block.props[k]),
    set: (k, v) => onChange((b) => (mobile ? { ...b, mobile: { ...b.mobile, [k]: v } } : { ...b, props: { ...b.props, [k]: v } }), `${block.id}:${tab}:${k}`),
  }
  const label = BLOCK_META.find((m) => m.type === block.type)?.label
  const overrides = Object.keys(block.mobile).length
  return (
    <div className="space-y-4">
      <h2>{label} settings</h2>
      <Tabs value={tab} onValueChange={(v) => v && setTab(v)}>
        <TabsList className="w-full"><TabsTrigger value="desktop">Desktop</TabsTrigger><TabsTrigger value="mobile">Mobile{overrides ? ` (${overrides})` : ''}</TabsTrigger></TabsList>
      </Tabs>
      {mobile && (
        <div className="flex items-center justify-between rounded-lg bg-muted p-2 text-xs text-muted-foreground">
          <span>Mobile settings override desktop on small screens.</span>
          {overrides > 0 && <Button type="button" variant="ghost" size="xs" onClick={() => onChange((b) => ({ ...b, mobile: {} }), 'reset-m')}>Reset</Button>}
        </div>
      )}
      <Sections sections={[...sectionsFor(block.type), ...(block.type === 'spacer' ? [] : COMMON)]} acc={acc} onSaveTimer={() => env.saveTimer(`Timer ${env.savedTimers.length + 1}`, { target: block.props.target, tz: block.props.tz, timerBg: block.props.timerBg, timerColor: block.props.timerColor, labelColor: block.props.labelColor, showDays: block.props.showDays, labels: block.props.labels, expiredText: block.props.expiredText })} />
      <Separator />
      <div className="space-y-1">
        <h3 className="mb-1 text-sm font-medium">Visibility</h3>
        <SwitchRow label="Hide on desktop" checked={block.hideDesktop} onChange={(c) => onChange((b) => ({ ...b, hideDesktop: c }), 'hd')} />
        <SwitchRow label="Hide on mobile" checked={block.hideMobile} onChange={(c) => onChange((b) => ({ ...b, hideMobile: c }), 'hm')} />
      </div>
      <div className="flex gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onSaveReusable}><BookmarkPlus /> Save as reusable block</Button>
        <Button type="button" variant="destructive" size="sm" onClick={onDelete}><Trash2 /> Delete</Button>
      </div>
    </div>
  )
}

export function RowSettings({ row, onChange, onLayout, onSaveReusable, onDelete }: { row: Row; onChange: (fn: (r: Row) => Row, key: string) => void; onLayout: (layout: string) => void; onSaveReusable: () => void; onDelete: () => void }) {
  const [tab, setTab] = useState('desktop')
  const mobile = tab === 'mobile'
  const props = mobile ? { ...row.props, ...row.mobile } : row.props
  const acc: Acc = {
    mobile, props,
    get: (k) => (mobile ? (row.mobile[k] ?? row.props[k]) : row.props[k]),
    set: (k, v) => onChange((r) => (mobile ? { ...r, mobile: { ...r.mobile, [k]: v } } : { ...r, props: { ...r.props, [k]: v } }), `${row.id}:${tab}:${k}`),
  }
  const sections: Section[] = [
    { title: 'Row', fields: [{ kind: 'color', key: 'bg', label: 'Row background', empty: true }, { kind: 'color', key: 'contentBg', label: 'Content background', empty: true }, { kind: 'image', key: 'bgImage', label: 'Background image (upload, library or URL)' }, { kind: 'sides', prefix: 'pad', label: 'Row padding (px)', mobile: true }] },
  ]
  const colAcc = (ci: number): Acc => {
    const col = row.columns[ci]
    return { mobile: false, props: col.props, get: (k) => col.props[k], set: (k, v) => onChange((r) => ({ ...r, columns: r.columns.map((c, i) => (i === ci ? { ...c, props: { ...c.props, [k]: v } } : c)) }), `${col.id}:${k}`) }
  }
  const colSections: Section[] = [{ title: 'Column', fields: [{ kind: 'color', key: 'bg', label: 'Background', empty: true }, { kind: 'sides', prefix: 'pad', label: 'Padding (px)' }, { kind: 'number', key: 'borderW', label: 'Border width (px)', min: 0, max: 20 }, { kind: 'color', key: 'borderColor', label: 'Border colour' }] }]
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2"><h2>Row settings</h2><Badge variant="outline" className="tabular-nums">{row.columns.length} column{row.columns.length > 1 ? 's' : ''}</Badge></div>
      <Field label="Layout">
        <div className="grid grid-cols-4 gap-2">
          {LAYOUTS.map((l) => (
            <Tile key={l.id} selected={row.layout === l.id} onClick={() => onLayout(l.id)} aria-label={`Layout ${l.id}`} className="flex h-9 gap-0.5 rounded-md p-1">
              {l.weights.map((w, i) => <span key={i} style={{ flex: w }} className="rounded-sm bg-muted-foreground/40" />)}
            </Tile>
          ))}
        </div>
      </Field>
      <Tabs value={tab} onValueChange={(v) => v && setTab(v)}><TabsList className="w-full"><TabsTrigger value="desktop">Desktop</TabsTrigger><TabsTrigger value="mobile">Mobile</TabsTrigger></TabsList></Tabs>
      <Sections sections={sections} acc={acc} />
      {mobile ? (
        <SwitchRow label="Stack columns on mobile" checked={row.mobile.stack !== false} onChange={(c) => onChange((r) => ({ ...r, mobile: { ...r.mobile, stack: c } }), 'stack')} />
      ) : (
        <Accordion>
          {row.columns.map((c, i) => (
            <AccordionItem key={c.id} value={c.id}>
              <AccordionTrigger>Column {i + 1}</AccordionTrigger>
              <AccordionContent><Sections sections={colSections} acc={colAcc(i)} /></AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      )}
      <Separator />
      <SwitchRow label="Hide on desktop" checked={row.hideDesktop} onChange={(c) => onChange((r) => ({ ...r, hideDesktop: c }), 'hd')} />
      <SwitchRow label="Hide on mobile" checked={row.hideMobile} onChange={(c) => onChange((r) => ({ ...r, hideMobile: c }), 'hm')} />
      <div className="flex gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onSaveReusable}><BookmarkPlus /> Save as reusable block</Button>
        <Button type="button" variant="destructive" size="sm" onClick={onDelete}><Trash2 /> Delete row</Button>
      </div>
    </div>
  )
}

export function BodySettings({ body, onChange }: { body: P; onChange: (patch: P) => void }) {
  const acc: Acc = { mobile: false, props: body, get: (k) => body[k], set: (k, v) => onChange({ [k]: v }) }
  return (
    <Sections acc={acc} sections={[{ title: 'Whole email', fields: [
      { kind: 'slider', key: 'width', label: 'Content width', min: 400, max: 800, step: 10, suffix: 'px' },
      { kind: 'color', key: 'bg', label: 'Email background' }, { kind: 'color', key: 'contentBg', label: 'Content background' },
      { kind: 'select', key: 'fontFamily', label: 'Default font', options: FONTS.slice(1) }, { kind: 'number', key: 'fontSize', label: 'Default size (px)', min: 10, max: 24 },
      { kind: 'color', key: 'textColor', label: 'Default text colour' }, { kind: 'color', key: 'linkColor', label: 'Link colour' },
    ] }]} />
  )
}
