'use client'

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'

export interface Opt { value: string; label: string }

/** Select that shows the option label and never hands back null. Options may be plain strings. */
export function SimpleSelect({ value, onChange, options, placeholder, className, size = 'default', disabled, invalid, id, 'aria-label': ariaLabel }: {
  id?: string
  'aria-label'?: string
  value: string
  onChange: (v: string) => void
  options: ReadonlyArray<string | Opt>
  placeholder?: string
  className?: string
  size?: 'sm' | 'default'
  disabled?: boolean
  invalid?: boolean
}) {
  const items = options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o))
  // An empty value shows the placeholder, unless "" is itself an option.
  const current = value === '' && !items.some((o) => o.value === '') ? null : value
  return (
    <Select value={current} onValueChange={(v) => { if (v !== null) onChange(String(v)) }} items={items} disabled={disabled}>
      <SelectTrigger id={id} aria-label={ariaLabel} size={size} className={cn('w-full', className)} aria-invalid={invalid || undefined}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {items.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}
