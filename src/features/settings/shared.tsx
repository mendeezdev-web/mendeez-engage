"use client"

import { cloneElement, isValidElement, useId, type ComponentProps, type ReactElement, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { ErrorState } from '@/components/app/error-state'
import { Field } from '@/components/app/field'
import { Skeleton } from '@/components/ui/skeleton'
import type { GroupForm } from './useSettingsGroup'
import { SimpleSelect } from '@/components/app/simple-select'
import { cn } from '@/lib/utils'

export interface Option { value: string; label: string }

/** Labelled field. A single SimpleSelect child is wired to its label automatically. */
export function FieldRow({ htmlFor, children, ...rest }: ComponentProps<typeof Field>) {
  const auto = useId()
  if (!htmlFor && isValidElement(children) && children.type === SimpleSelect && !(children.props as { id?: string }).id) {
    return <Field {...rest} htmlFor={auto}>{cloneElement(children as ReactElement<{ id?: string }>, { id: auto })}</Field>
  }
  return <Field {...rest} htmlFor={htmlFor}>{children}</Field>
}

/** Row with title/description on the left and a control on the right (switches etc). */
export function ToggleRow({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  const id = useId()
  const control = isValidElement(children)
    ? cloneElement(children as ReactElement<{ 'aria-labelledby'?: string }>, { 'aria-labelledby': id })
    : children
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0 space-y-0.5">
        <p id={id} className="text-sm font-medium">{title}</p>
        {description && <p className="max-w-prose text-xs text-muted-foreground">{description}</p>}
      </div>
      {control}
    </div>
  )
}

/**
 * Settings panel: title, description, optional status chip in `action`, and a save bar
 * (muted footer with the save button on the right) when `onSave` is given.
 */
export function SettingCard({ title, description, action, children, onSave, saveLabel = 'Save changes' }: {
  title: string
  description?: ReactNode
  action?: ReactNode
  children: ReactNode
  onSave?: () => void
  saveLabel?: string
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription className="max-w-prose">{description}</CardDescription>}
        {action && <CardAction>{action}</CardAction>}
      </CardHeader>
      <CardContent className="space-y-4">{children}</CardContent>
      {onSave && (
        <CardFooter className="justify-end">
          <Button onClick={onSave}>{saveLabel}</Button>
        </CardFooter>
      )}
    </Card>
  )
}

type ConnectionState = 'connected' | 'attention' | 'pending' | 'off'
const connectionVariant = { connected: 'success', attention: 'destructive', pending: 'warning', off: 'outline' } as const

/** Connection or health chip. Text only, coloured by state. */
export function ConnectionBadge({ state, children }: { state: ConnectionState; children: ReactNode }) {
  return <Badge variant={connectionVariant[state]}>{children}</Badge>
}

/** Row of read-only figures separated by dividers (not nested cards). */
export function MetricGrid({ children, className }: { children: ReactNode; className?: string }) {
  return <dl className={cn('grid gap-y-3 border-y py-3 sm:auto-cols-fr sm:grid-flow-col sm:divide-x', className)}>{children}</dl>
}

export function Metric({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="min-w-0 sm:px-4 sm:first:pl-0 sm:last:pr-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-sm font-medium tabular-nums">{children}</dd>
      {hint && <dd className="mt-0.5 text-xs text-muted-foreground">{hint}</dd>}
    </div>
  )
}

/** Block of copyable code or an example payload. */
export function CodeBlock({ children, className }: { children: ReactNode; className?: string }) {
  return <pre className={cn('overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-all', className)}>{children}</pre>
}

export const saved = (what: string) => () => toast.success(`${what} saved`)

/** Skeleton while a settings group loads, an error with retry if it fails, otherwise the form. */
export function GroupGate<T>({ form, children }: { form: Pick<GroupForm<T>, 'loading' | 'error' | 'reload' | 'value'>; children: (value: T) => ReactNode }) {
  if (form.loading) {
    return (
      <div className="space-y-6" aria-busy="true" aria-label="Loading settings">
        <Skeleton className="h-56 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    )
  }
  if (form.error || form.value === null) {
    return <Card><ErrorState title="Could not load these settings" description={form.error ?? undefined} onRetry={form.reload} /></Card>
  }
  return <>{children(form.value)}</>
}

/** Save bar for a settings group: unsaved / saving / saved / error feedback and the explicit Save button. */
export function SaveBar({ form }: { form: Pick<GroupForm<unknown>, 'dirty' | 'saving' | 'saveError' | 'savedAt' | 'save' | 'discard'> }) {
  const { dirty, saving, saveError, savedAt } = form
  return (
    <div className="sticky bottom-4 z-10 flex flex-wrap items-center justify-end gap-3 rounded-lg border bg-card px-4 py-3">
      <p role="status" aria-live="polite" className={cn('mr-auto text-sm', saveError ? 'text-destructive' : 'text-muted-foreground')}>
        {saving ? 'Saving…' : saveError ?? (dirty ? 'You have unsaved changes' : savedAt ? 'All changes saved' : 'No changes yet')}
      </p>
      {dirty && <Button variant="ghost" disabled={saving} onClick={form.discard}>Discard</Button>}
      <Button disabled={!dirty || saving} onClick={() => void form.save()}>{saving ? 'Saving…' : 'Save changes'}</Button>
    </div>
  )
}
