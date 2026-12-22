"use client"

// Small presentation helpers local to the template studio (library, designers, builders).
// Composed only from shadcn primitives and theme tokens.
import { useId, type ReactNode } from 'react'
import Link from 'next/link'
import { Check, Loader2, ShoppingBag, TriangleAlert } from 'lucide-react'
import { EmptyState } from '@/components/app/empty-state'
import { ErrorState } from '@/components/app/error-state'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import { useApiQuery } from '@/lib/api-client'
import { isNewId, templateUrl, type TemplateChannel, type TemplateFull } from './api'
import type { SaveInfo } from './save'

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

/** Autosave indicator shown next to the editor actions: saving, saved at, or the error with a retry. */
export function SaveStatus({ info, onRetry }: { info: SaveInfo; onRetry?: () => void }) {
  return (
    <span className="flex items-center gap-1 text-xs text-muted-foreground tabular-nums" role="status" aria-live="polite">
      {info.state === 'saving' ? <><Loader2 className="size-3.5 animate-spin" aria-hidden /> Saving...</>
        : info.state === 'error' ? <><TriangleAlert className="size-3.5 text-destructive" aria-hidden /> <span className="text-destructive">Not saved: {info.error}</span>{onRetry && <Button size="xs" variant="outline" className="ml-1" onClick={onRetry}>Retry</Button>}</>
        : info.at ? <><Check className="size-3.5" aria-hidden /> Saved at {info.at}</>
        : 'No changes yet'}
    </span>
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

/** Shown wherever a picker needs Shopify products and none are connected yet. */
export function ConnectShopify({ className }: { className?: string }) {
  return (
    <EmptyState
      icon={ShoppingBag}
      title="Connect Shopify to pick products"
      description="Products and collections come from your store. Until it is connected, product blocks show a labelled placeholder."
      action={<Button size="sm" nativeButton={false} render={<Link href="/settings/store" />}>Connect Shopify</Button>}
      className={cn('py-6', className)}
    />
  )
}

/**
 * Loads the template a designer was opened for. A new template ("new-...") opens straight away with no row; an existing one is fetched
 * (loading skeleton, error with retry, not-found when the id is unknown or belongs to another channel).
 */
export function TemplateLoader({ id, channel, children }: { id: string; channel: TemplateChannel; children: (row: TemplateFull | null) => ReactNode }) {
  const isNew = isNewId(id)
  const q = useApiQuery<TemplateFull>(isNew ? null : templateUrl(id))
  const notFound = <EmptyState title="Template not found" description="It may have been deleted, or the link is wrong." action={<Button nativeButton={false} render={<Link href="/templates" />}>Back to templates</Button>} />
  if (isNew) return <>{children(null)}</>
  if (q.loading && !q.data) return <EditorSkeleton />
  if (q.error) return /not found|guid/i.test(q.error) ? notFound : <ErrorState title="Could not load this template" description={q.error} onRetry={q.reload} />
  if (!q.data || q.data.channel !== channel) return notFound
  return <>{children(q.data)}</>
}
