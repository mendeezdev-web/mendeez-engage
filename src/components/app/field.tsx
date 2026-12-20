"use client"

import { Children, cloneElement, Fragment, isValidElement, useId, type ReactElement, type ReactNode } from 'react'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'

const NATIVE_CONTROLS = new Set(['input', 'textarea', 'select', 'button'])

/**
 * The one form-field wrapper for the whole app: label, control, hint or error.
 * The label is tied to the control automatically: the single child gets an `id`
 * (unless it already has one or `htmlFor` is given) and the Label points at it.
 */
export function Field({ label, htmlFor, hint, error, action, children, className }: {
  label?: ReactNode
  htmlFor?: string
  hint?: ReactNode
  error?: string
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  const auto = useId()
  const only = Children.count(children) === 1 ? Children.toArray(children)[0] : null
  const injectable =
    isValidElement(only) && only.type !== Fragment && (typeof only.type !== 'string' || NATIVE_CONTROLS.has(only.type))
  const existing = injectable ? (only as ReactElement<{ id?: string }>).props.id : undefined
  const controlId = htmlFor ?? existing ?? auto
  const control = injectable && !htmlFor && !existing ? cloneElement(only as ReactElement<{ id?: string }>, { id: auto }) : children
  return (
    <div className={cn('space-y-1.5', className)}>
      {(label || action) && (
        <div className="flex items-center justify-between gap-2">
          {label ? <Label htmlFor={controlId}>{label}</Label> : <span />}
          {action}
        </div>
      )}
      {control}
      {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  )
}
