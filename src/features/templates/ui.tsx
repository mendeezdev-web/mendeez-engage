"use client"

// Small form helpers composed ONLY from shadcn primitives, shared by all designers in this folder.
import { useState, type ReactNode } from 'react'
import { Braces } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { cn } from '@/lib/utils'
import { mergeTags } from './data'

export { Field } from '@/components/app/field'

export interface Opt { value: string; label: string }

export const FONTS: Opt[] = [
  { value: '', label: 'Email default' }, { value: 'Arial, Helvetica, sans-serif', label: 'Arial' }, { value: 'Georgia, serif', label: 'Georgia' },
  { value: "'Trebuchet MS', sans-serif", label: 'Trebuchet MS' }, { value: "'Times New Roman', serif", label: 'Times New Roman' }, { value: "'Courier New', monospace", label: 'Courier New' },
  { value: 'Verdana, sans-serif', label: 'Verdana' }, { value: "'Noto Nastaliq Urdu', serif", label: 'Noto Nastaliq (Urdu)' },
]

export function SelectField({ value, onChange, options, className, size = 'default', placeholder, id, 'aria-label': ariaLabel }: { id?: string; 'aria-label'?: string; value: string; onChange: (v: string) => void; options: Opt[]; className?: string; size?: 'sm' | 'default'; placeholder?: string }) {
  return (
    <Select value={(value === "" && placeholder ? null : value) as string} onValueChange={(v) => v != null && onChange(v)} items={options}>
      <SelectTrigger id={id} aria-label={ariaLabel} size={size} className={cn('w-full', className)}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function NumField({ value, onChange, min, max, step = 1, className, 'aria-label': ariaLabel }: { 'aria-label'?: string; value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; className?: string }) {
  return (
    <Input
      type="number"
      aria-label={ariaLabel}
      value={Number.isFinite(value) ? value : 0}
      min={min}
      max={max}
      step={step}
      className={className}
      onBlur={(e) => { if (min != null && Number(e.target.value) < min) onChange(min) }}
      onChange={(e) => {
        const n = Number(e.target.value)
        if (Number.isFinite(n)) onChange(max != null ? Math.min(max, n) : n)
      }}
    />
  )
}

const COLOUR = /^(#[0-9a-f]{3,8}|[a-z]+|rgba?\([\d\s.,%]+\))$/i

export function ColorField({ value, onChange, allowEmpty }: { value: string; onChange: (v: string) => void; allowEmpty?: boolean }) {
  const [text, setText] = useState(value)
  const [prev, setPrev] = useState(value)
  if (value !== prev) { setPrev(value); setText(value) } // follow outside changes (picker, undo)
  const valid = text === '' ? !!allowEmpty : COLOUR.test(text)
  return (
    <div className="flex items-center gap-2">
      <Input type="color" aria-label="Colour picker" value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#ffffff'} onChange={(e) => onChange(e.target.value)} className="h-9 w-10 shrink-0 p-1" />
      <Input aria-label="Colour hex value" value={text} placeholder={allowEmpty ? 'transparent' : '#000000'} aria-invalid={!valid} onChange={(e) => { const v = e.target.value.trim(); setText(v); if (v === '' ? allowEmpty : COLOUR.test(v)) onChange(v) }} className="font-mono text-xs" />
    </div>
  )
}

export function SegField({ value, onChange, options, className, 'aria-label': ariaLabel }: { value: string; onChange: (v: string) => void; options: { value: string; label: ReactNode }[]; className?: string; 'aria-label'?: string }) {
  return (
    <ToggleGroup
      variant="outline"
      size="sm"
      spacing={0}
      value={[value]}
      onValueChange={(v) => v[0] && onChange(v[0])}
      aria-label={ariaLabel}
      className={className}
    >
      {options.map((o) => (
        <ToggleGroupItem key={o.value} value={o.value}>{o.label}</ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}

export function SliderField({ value, onChange, min, max, step = 1, suffix = '' }: { value: number; onChange: (v: number) => void; min: number; max: number; step?: number; suffix?: string }) {
  return (
    <div className="flex items-center gap-3">
      <Slider value={[value]} min={min} max={max} step={step} onValueChange={(v) => onChange(Array.isArray(v) ? v[0] : v)} />
      <span className="w-12 shrink-0 text-right text-xs tabular-nums text-muted-foreground" aria-hidden>{value}{suffix}</span>
    </div>
  )
}

export function MergeTagMenu({ onPick, label = 'Merge tag', size = 'sm' }: { onPick: (tag: string) => void; label?: string; size?: 'xs' | 'sm' | 'icon-xs' | 'icon-sm' }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button type="button" variant="outline" size={size} />}>
        <Braces />
        {size.startsWith('icon') ? <span className="sr-only">{label}</span> : label}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuLabel>Insert personalisation</DropdownMenuLabel>
        {mergeTags.map((t) => (
          <DropdownMenuItem key={t.tag} onClick={() => onPick(t.tag)}>
            <span className="flex-1">{t.label}</span>
            <code className="text-xs text-muted-foreground">{`{{${t.tag}}}`}</code>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function readDataUrl(file: File, done: (url: string) => void) {
  const r = new FileReader()
  r.onload = () => done(String(r.result))
  r.readAsDataURL(file)
}

/** "HH:MM:SS" clock for autosave labels. Call only from effects / handlers. */
export function clockNow() {
  return new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}
