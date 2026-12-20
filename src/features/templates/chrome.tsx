"use client"

// Small presentation helpers local to the template studio (library, designers, builders).
// Composed only from shadcn primitives and theme tokens.
import { useId, type ReactNode } from 'react'
import { Check, TriangleAlert } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'

const ARABIC_SCRIPT = /[\u0600-\u06FF]/

/** True when the string contains Arabic script (Urdu). */
export const hasUrdu = (s: string | undefined | null) => !!s && ARABIC_SCRIPT.test(s)

/** Inline text with bidi isolation: Urdu strings render in the Urdu font, everything else is untouched. */
export function Bidi({ children }: { children: string | undefined | null }) {
  if (!children) return null
  return hasUrdu(children) ? <bdi lang="ur" className="urdu">{children}</bdi> : <>{children}</>
}

/** Heading for a group of controls inside a side panel. Sentence case, no tracked caps. */
export function PanelHeading({ children, action, className }: { children: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn('mb-2 flex items-center justify-between gap-2', className)}>
      <h3 className="text-sm font-medium">{children}</h3>
      {action}
    </div>
  )
}

/** Label on the left, switch on the right, tied together for assistive tech. */
export function SwitchRow({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const id = useId()
  return (
    <div className="flex min-h-9 items-center justify-between gap-3">
      <Label htmlFor={id} className="text-sm font-normal">{label}</Label>
      <Switch id={id} checked={checked} disabled={disabled} aria-label={label} onCheckedChange={(c) => onChange(!!c)} />
    </div>
  )
}

/** Autosave indicator shown next to the editor actions. */
export function SaveStatus({ at }: { at: string | null }) {
  return (
    <span className="flex items-center gap-1 text-xs text-muted-foreground tabular-nums" role="status">
      {at ? <><Check className="size-3.5" aria-hidden /> Saved at {at}</> : 'Not saved yet'}
    </span>
  )
}

/** Shown when a stored draft could not be read and the original design was loaded instead. */
export function DraftWarning({ what }: { what: string }) {
  return (
    <Alert variant="destructive" className="mb-4">
      <TriangleAlert />
      <AlertTitle>Could not read your saved draft</AlertTitle>
      <AlertDescription>The stored {what} data is damaged, most likely from an interrupted save. The original design is shown instead. Your next change will replace the damaged draft.</AlertDescription>
    </Alert>
  )
}

/** Loading placeholder for the three-panel designers. */
export function EditorSkeleton() {
  return (
    <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)] xl:grid-cols-[280px_minmax(0,1fr)_320px]" aria-busy="true" aria-label="Loading the designer">
      <Skeleton className="h-[560px]" />
      <Skeleton className="h-[560px]" />
      <Skeleton className="hidden h-[560px] xl:block" />
    </div>
  )
}
