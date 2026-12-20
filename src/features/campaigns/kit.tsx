'use client'

// Small shared building blocks for the campaigns area. Built only from shadcn components + theme tokens.
import { Children, cloneElement, isValidElement, useId, type ComponentProps, type ReactElement, type ReactNode } from 'react'
import { Braces } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SectionCard } from '@/components/app/section-card'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { SimpleSelect } from '@/components/app/simple-select'
import { MERGE_TAGS, isUrdu } from './data'

/** Props that give Urdu-script text the Urdu font, right-to-left direction and the right language tag. */
export function urduProps(text: string) {
  return isUrdu(text) ? { dir: 'rtl' as const, lang: 'ur', className: 'urdu' } : {}
}

import { Field as BaseField } from '@/components/app/field'

/** Shared Field, plus: a lone SimpleSelect child gets an id so its label is announced for the select. */
export function Field(props: ComponentProps<typeof BaseField>) {
  const auto = useId()
  const only = Children.count(props.children) === 1 ? Children.toArray(props.children)[0] : null
  if (props.label && !props.htmlFor && isValidElement(only) && only.type === SimpleSelect) {
    const el = only as ReactElement<{ id?: string }>
    const id = el.props.id ?? auto
    return <BaseField {...props} htmlFor={id}>{el.props.id ? el : cloneElement(el, { id })}</BaseField>
  }
  return <BaseField {...props} />
}

export function MergeTagMenu({ onInsert, label = 'Merge tag' }: { onInsert: (tag: string) => void; label?: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button type="button" variant="outline" />}>
        <Braces /> {label}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {MERGE_TAGS.map((m) => (
          <DropdownMenuItem key={m.tag} onClick={() => onInsert(m.tag)}>
            <span className="font-mono text-xs">{m.tag}</span>
            <span className="ml-2 text-xs text-muted-foreground">{m.label}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Titled section card (shared SectionCard) with a vertical rhythm for form content. */
export function Panel({ title, description, actions, children, className }: {
  title?: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string
}) {
  return (
    <SectionCard title={title} description={description} action={actions} className={className} contentClassName="space-y-4">
      {children}
    </SectionCard>
  )
}

/** A row of label and control inside a Panel, separated by a divider instead of a nested card. */
export function Setting({ title, description, children }: { title: ReactNode; description?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-t pt-4 first:border-t-0 first:pt-0">
      <div className="min-w-0">
        <p className="text-sm font-medium">{title}</p>
        {description && <p className="mt-0.5 max-w-prose text-xs text-muted-foreground">{description}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

/** Insert text at the caret of an input/textarea (falls back to appending). */
export function insertAtCaret(el: HTMLInputElement | HTMLTextAreaElement | null, current: string, text: string): { value: string; caret: number } {
  const start = el?.selectionStart ?? current.length
  const end = el?.selectionEnd ?? current.length
  const value = current.slice(0, start) + text + current.slice(end)
  return { value, caret: start + text.length }
}
