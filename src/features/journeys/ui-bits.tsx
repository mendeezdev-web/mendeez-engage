"use client"

import { addDays, format } from 'date-fns'
import type { DateRange } from 'react-day-picker'
import { CalendarIcon, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { TODAY } from './format'


export type Opt = { value: string; label: string }
const toOpts = (o: (string | Opt)[]): Opt[] => o.map((x) => (typeof x === 'string' ? { value: x, label: x } : x))

export function FieldSelect({ value, onChange, options, placeholder = 'Select', className, size, id, 'aria-label': ariaLabel }: {
  value: string
  onChange: (v: string) => void
  options: (string | Opt)[]
  placeholder?: string
  className?: string
  size?: 'sm' | 'default'
  id?: string
  'aria-label'?: string
}) {
  const opts = toOpts(options)
  return (
    <Select value={value || null} onValueChange={(v) => { if (v != null) onChange(v as string) }} items={opts}>
      <SelectTrigger id={id} aria-label={ariaLabel} className={cn('w-full', className)} size={size}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {opts.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}

export { Field } from '@/components/app/field'

export const DATE_PRESETS: { label: string; days: number }[] = [
  { label: 'Last 7 days', days: 7 },
  { label: 'Last 14 days', days: 14 },
  { label: 'Last 30 days', days: 30 },
  { label: 'Last 90 days', days: 90 },
]

export function DateRangeFilter({ value, onChange, placeholder = 'Date range', size = 'default' }: {
  value?: DateRange
  onChange: (v?: DateRange) => void
  placeholder?: string
  size?: 'default' | 'sm'
}) {
  const label = value?.from ? `${format(value.from, 'd MMM yyyy')}${value.to ? ` – ${format(value.to, 'd MMM yyyy')}` : ''}` : placeholder
  return (
    <div className="flex items-center gap-1">
      <Popover>
        <PopoverTrigger render={<Button variant="outline" size={size} className="justify-start font-normal" />}>
          <CalendarIcon className="size-4" />
          <span className={value?.from ? '' : 'text-muted-foreground'}>{label}</span>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-auto p-0">
          <div className="flex flex-col gap-1 border-b p-2 sm:flex-row">
            {DATE_PRESETS.map((p) => (
              <Button key={p.days} variant="ghost" size="xs" onClick={() => onChange({ from: addDays(TODAY, -(p.days - 1)), to: TODAY })}>{p.label}</Button>
            ))}
          </div>
          <Calendar mode="range" numberOfMonths={2} defaultMonth={value?.from ?? addDays(TODAY, -30)} selected={value} onSelect={onChange} />
        </PopoverContent>
      </Popover>
      {value?.from && (
        <Button variant="ghost" size="icon-sm" aria-label="Clear date filter" onClick={() => onChange(undefined)}><X className="size-4" /></Button>
      )}
    </div>
  )
}
