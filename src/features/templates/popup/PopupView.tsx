"use client"

import { useState, type CSSProperties, type ReactNode } from 'react'
import { useDroppable } from '@dnd-kit/core'
import { SortableContext, useSortable, verticalListSortingStrategy, horizontalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Copy, GripVertical, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { fmtRs } from '@/lib/format'
import { cn } from '@/lib/utils'
import { catalog } from '../data'
import { isValidEmail } from '../merge'
import { timerParts } from '../email/render'
import { SelectField } from '../ui'
import { Bidi } from '../chrome'
import { EL_META, type PopupDoc, type PopupEl } from './model'

interface Props {
  doc: PopupDoc
  device: 'desktop' | 'mobile'
  mode: 'edit' | 'preview'
  /** edit mode: which step is shown */
  step: 'form' | 'success'
  selectedId: string | null
  onSelect: (id: string | null) => void
  onDuplicate?: (id: string) => void
  onDelete?: (id: string) => void
}

export function PopupFrame(props: Props) {
  const { doc, device } = props
  const [values, setValues] = useState<Record<string, string | boolean>>({})
  const [pvStep, setPvStep] = useState<'form' | 'success'>('form')
  const [closed, setClosed] = useState(false)
  const [teaserOpen, setTeaserOpen] = useState(props.mode === 'edit')
  const edit = props.mode === 'edit'
  const step = edit ? props.step : pvStep
  const isTeaser = doc.format === 'teaser'
  const showBox = doc.format !== 'teaser' || teaserOpen || edit
  const { setNodeRef } = useDroppable({ id: 'popup-canvas', data: { kind: 'canvas' }, disabled: !edit })

  const submit = () => {
    const email = doc.elements.find((e) => e.type === 'field' && e.props.field === 'email')
    if (email?.props.required && !isValidEmail(String(values[email.id] ?? ''))) { toast.error('Enter a valid email address'); return }
    const consent = doc.elements.find((e) => e.type === 'field' && e.props.field === 'consent' && e.props.required)
    if (consent && !values[consent.id]) { toast.error('Please tick the consent box'); return }
    setPvStep('success')
  }
  const act = (el: PopupEl) => {
    if (edit) return
    const a = el.props.action
    if (a === 'submit') submit()
    else if (a === 'close') { setClosed(true); setTeaserOpen(false) }
    else toast(`Would open ${el.props.url}`)
  }

  const boxStyle: CSSProperties = { background: doc.bg, color: doc.color, borderRadius: doc.format === 'bar' || doc.format === 'fullscreen' ? 0 : doc.radius }
  const items = doc.elements.map((e) => e.id)
  const inner = (
    <div ref={setNodeRef} className={cn('relative', doc.format === 'bar' ? 'flex flex-wrap items-center justify-center gap-3 px-6 py-3' : 'flex flex-col gap-3 p-6')}>
      {doc.closeButton && (
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Close pop-up" onClick={() => !edit && (setClosed(true), setTeaserOpen(false))} className="absolute top-1 right-1 z-20 text-inherit opacity-70 hover:opacity-100 focus-visible:opacity-100"><X /></Button>
      )}
      {step === 'success' ? (
        <div className="space-y-3 py-4 text-center">
          <div className="text-xl font-semibold">{doc.successHeading}</div>
          <p className="text-sm opacity-80" dir="auto">{doc.successMessage}</p>
          <div className="mx-auto inline-block rounded-lg border-2 border-dashed px-5 py-2 font-mono text-lg font-bold tracking-widest tabular-nums">{doc.successCode}</div>
          <p className="text-xs opacity-70">Also sent by {Object.entries(doc.sendVia).filter(([, v]) => v).map(([k]) => k).join(', ') || 'none'}.</p>
        </div>
      ) : edit ? (
        <SortableContext items={items} strategy={doc.format === 'bar' ? horizontalListSortingStrategy : verticalListSortingStrategy}>
          {doc.elements.map((el) => (
            <SortableEl key={el.id} el={el} selected={props.selectedId === el.id} onSelect={props.onSelect} onDuplicate={props.onDuplicate} onDelete={props.onDelete}>
              <ElView el={el} doc={doc} values={values} setValues={setValues} interactive={false} act={act} />
            </SortableEl>
          ))}
          {doc.elements.length === 0 && <div className="flex min-h-24 items-center justify-center rounded-lg border-2 border-dashed text-sm opacity-70">Drag elements here</div>}
        </SortableContext>
      ) : (
        doc.elements.map((el) => <ElView key={el.id} el={el} doc={doc} values={values} setValues={setValues} interactive act={act} />)
      )}
    </div>
  )

  const box = (cls: string, style?: CSSProperties): ReactNode => (
    <div className={cn('overflow-auto shadow-lg', cls)} style={{ ...boxStyle, ...style }} onClick={(e) => { e.stopPropagation(); if (edit) props.onSelect(null) }}>{inner}</div>
  )

  return (
    <div role="group" aria-label={`Pop-up ${edit ? 'editor' : 'live preview'} on a sample page`} className={cn('mx-auto flex flex-col overflow-hidden rounded-lg border bg-muted transition-[width]')} style={{ height: 600, width: device === 'mobile' ? 375 : '100%', maxWidth: '100%' }}>
      <div className="flex h-10 shrink-0 items-center border-b bg-card px-3"><div className="w-full max-w-xs truncate rounded-md bg-muted px-3 py-1 text-xs text-muted-foreground">mendeez.com</div></div>
      <div className="relative min-h-0 flex-1 overflow-hidden">
      <div className="absolute inset-0 space-y-3 p-4" aria-hidden>
        <div className="flex items-center gap-3"><div className="h-6 w-24 rounded-md bg-border" /><div className="h-4 w-16 rounded-md bg-border" /><div className="h-4 w-16 rounded-md bg-border" /><div className="h-4 w-16 rounded-md bg-border" /></div>
        <div className="h-40 w-full rounded-md bg-border" />
        <div className="grid grid-cols-3 gap-3"><div className="h-32 rounded-md bg-border" /><div className="h-32 rounded-md bg-border" /><div className="h-32 rounded-md bg-border" /></div>
        <div className="h-4 w-1/2 rounded-md bg-border" /><div className="h-4 w-2/3 rounded-md bg-border" />
      </div>

      {!edit && closed && (
        <div className="absolute inset-0 z-30 flex items-center justify-center"><Button variant="outline" onClick={() => { setClosed(false); setPvStep('form'); setTeaserOpen(isTeaser ? false : true) }}>Show pop-up again</Button></div>
      )}

      {!closed && (
        <>
          {isTeaser && (
            <Button type="button" variant="ghost" onClick={() => !edit && setTeaserOpen(true)} className="absolute top-1/2 right-0 z-30 h-auto -translate-y-1/2 rounded-l-lg rounded-r-none px-2.5 py-4 font-semibold shadow-lg hover:opacity-90 [writing-mode:vertical-rl]" style={{ background: doc.bg, color: doc.color, borderColor: 'rgba(0,0,0,.12)' }}>{doc.teaserLabel || 'Open'}</Button>
          )}
          {showBox && doc.format === 'centre' && (
            <div className={cn('absolute inset-0 z-20 flex items-center justify-center p-4', doc.overlay && 'bg-foreground/40')}>{box('max-h-full w-full', { maxWidth: doc.width })}</div>
          )}
          {showBox && doc.format === 'teaser' && (
            <div className="absolute inset-0 z-20 flex items-center justify-center bg-foreground/30 p-4" onClick={() => !edit && setTeaserOpen(false)}>{box('max-h-full w-full', { maxWidth: doc.width })}</div>
          )}
          {showBox && doc.format === 'fullscreen' && <div className="absolute inset-0 z-20 flex items-stretch" style={{ background: doc.bg }}>{box('w-full', { background: 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: 'none' })}</div>}
          {showBox && doc.format === 'slidein' && (
            <div className={cn('absolute bottom-4 z-20 w-[min(340px,calc(100%-2rem))]', doc.slidePos === 'bottom-right' ? 'right-4' : 'left-4')}>{box('max-h-[500px] w-full')}</div>
          )}
          {showBox && doc.format === 'bar' && <div className={cn('absolute inset-x-0 z-20', doc.barPos === 'top' ? 'top-0' : 'bottom-0')}>{box('w-full')}</div>}
        </>
      )}
      </div>
    </div>
  )
}

function SortableEl({ el, selected, onSelect, onDuplicate, onDelete, children }: { el: PopupEl; selected: boolean; onSelect: (id: string | null) => void; onDuplicate?: (id: string) => void; onDelete?: (id: string) => void; children: ReactNode }) {
  const s = useSortable({ id: el.id, data: { kind: 'el' } })
  return (
    <div
      ref={s.setNodeRef}
      style={{ transform: CSS.Transform.toString(s.transform), transition: s.transition }}
      className={cn('group/el relative rounded-md', s.isDragging && 'opacity-40', selected ? 'outline-2 outline-offset-2 outline-primary' : 'hover:outline-1 hover:outline-dashed hover:outline-offset-2 hover:outline-muted-foreground')}
      onClick={(e) => { e.stopPropagation(); onSelect(el.id) }}
    >
      {selected && <span className="pointer-events-none absolute -top-[1.625rem] left-0 z-30 rounded-t-sm bg-primary px-1.5 text-xs leading-5 font-medium text-primary-foreground">{el.type === 'field' ? `${el.props.field} field` : EL_META.find((m) => m.type === el.type)?.label ?? el.type}</span>}
      <div className={cn('absolute -top-4 right-0 z-30 items-center gap-0.5 rounded-md border bg-popover p-0.5 text-popover-foreground shadow-md', selected ? 'flex' : 'hidden group-hover/el:flex group-focus-within/el:flex')} onClick={(e) => e.stopPropagation()}>
        <Button type="button" variant="ghost" size="icon-xs" aria-label="Drag to reorder" className="cursor-grab text-muted-foreground active:cursor-grabbing" ref={s.setActivatorNodeRef} {...s.attributes} {...s.listeners}><GripVertical /></Button>
        <Button type="button" variant="ghost" size="icon-xs" aria-label="Duplicate element" onClick={() => onDuplicate?.(el.id)}><Copy /></Button>
        <Button type="button" variant="ghost" size="icon-xs" aria-label="Delete element" onClick={() => onDelete?.(el.id)}><Trash2 /></Button>
      </div>
      {children}
    </div>
  )
}

function ElView({ el, doc, values, setValues, interactive, act }: { el: PopupEl; doc: PopupDoc; values: Record<string, string | boolean>; setValues: (v: Record<string, string | boolean>) => void; interactive: boolean; act: (el: PopupEl) => void }) {
  const p = el.props
  const set = (v: string | boolean) => setValues({ ...values, [el.id]: v })
  const lock = interactive ? '' : 'pointer-events-none'
  switch (el.type) {
    case 'text':
      return <div className="whitespace-pre-wrap" dir="auto" style={{ fontSize: p.fontSize, fontWeight: p.weight, textAlign: p.align, color: p.color || undefined }}><Bidi>{p.text}</Bidi></div>
    case 'image':
      return (
        <div style={{ textAlign: p.align }}>
          {p.src ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={p.src} alt={p.alt} className="inline-block h-auto max-w-full" style={{ width: `${p.widthPct}%`, borderRadius: p.radius }} />
          ) : (
            <div className="mx-auto flex h-32 items-center justify-center border border-dashed bg-muted text-xs text-muted-foreground" style={{ width: `${p.widthPct}%`, borderRadius: p.radius }}>Image placeholder</div>
          )}
        </div>
      )
    case 'button':
      return (
        <div className={lock}>
          <Button type="button" className={cn('h-auto py-2.5', p.fullWidth && doc.format !== 'bar' && 'w-full')} style={{ background: p.bg, color: p.textColor, borderRadius: p.radius }} onClick={() => act(el)}>{p.label}</Button>
        </div>
      )
    case 'countdown': {
      const t = timerParts(p.target, 'Asia/Karachi')
      const parts: [string, number][] = [['Days', t.d], ['Hours', t.h], ['Mins', t.m], ['Secs', t.s]]
      return (
        <div className="flex justify-center gap-2">
          {parts.map(([l, v]) => (
            <div key={l} className="text-center"><div className="min-w-12 rounded-md px-2 py-2 text-xl font-bold tabular-nums" style={{ background: p.bg, color: p.textColor }}>{String(v).padStart(2, '0')}</div>{p.labels && <div className="mt-1 text-xs opacity-80">{l}</div>}</div>
          ))}
        </div>
      )
    }
    case 'discount':
      return (
        <div className="mx-auto rounded-lg border-2 border-dashed px-6 py-3 text-center" style={{ background: p.bg, borderColor: p.border, color: p.textColor }}>
          <div className="text-xs opacity-80">{p.label}</div>
          <div className="font-mono text-xl font-bold tracking-widest">{p.code}</div>
          <div className="text-xs opacity-80">{p.expiry}</div>
        </div>
      )
    case 'products': {
      const list = catalog.filter((c) => c.collection === p.collection && c.inStock).slice(0, p.count)
      return (
        <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${p.perRow}, minmax(0,1fr))` }}>
          {list.length === 0 && Array.from({ length: Math.max(1, Number(p.perRow) || 1) }, (_, i) => (
            <div key={i} className="space-y-1 text-center text-xs">
              <div className="flex aspect-[4/5] w-full items-center justify-center rounded-md border border-dashed bg-muted text-muted-foreground">Product placeholder</div>
              <div className="text-muted-foreground">Product name and price</div>
            </div>
          ))}
          {list.map((c) => (
            <div key={c.id} className="space-y-1 text-center text-xs">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={c.image} alt={c.title} className="aspect-[4/5] w-full rounded-md object-cover" />
              <div className="font-medium">{c.title}</div>
              {p.showPrice && <div>{c.salePrice ? <><s className="opacity-60">{fmtRs(c.price)}</s> {fmtRs(c.salePrice)}</> : fmtRs(c.price)}</div>}
              {p.showButton && <div className="text-xs underline">{p.buttonText}</div>}
            </div>
          ))}
        </div>
      )
    }
    case 'field': {
      const k = p.field as string
      const val = values[el.id]
      if (k === 'consent') {
        return (
          <label className={cn('flex items-start gap-2 text-xs', lock)}>
            <Checkbox checked={!!val} onCheckedChange={(c) => set(!!c)} />
            <span>{p.consentText}{p.required && ' *'}</span>
          </label>
        )
      }
      return (
        <div className={cn('space-y-1', lock)}>
          {p.label && <Label className="text-xs" style={{ color: 'inherit' }}>{p.label}{p.required && ' *'}</Label>}
          {k === 'gender' ? (
            <SelectField value={String(val ?? '')} onChange={set} placeholder="Select" options={[{ value: 'female', label: 'Female' }, { value: 'male', label: 'Male' }, { value: 'other', label: 'Other' }, { value: 'none', label: 'Prefer not to say' }]} />
          ) : (
            <Input type={k === 'email' ? 'email' : k === 'phone' ? 'tel' : k === 'birthday' ? 'date' : 'text'} placeholder={p.placeholder} value={String(val ?? '')} onChange={(e) => set(e.target.value)} className="bg-background text-foreground" />
          )}
        </div>
      )
    }
  }
}
