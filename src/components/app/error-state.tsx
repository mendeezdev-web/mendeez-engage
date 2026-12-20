import type { ReactNode } from 'react'
import { TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * Error state for a failed load. A failed load must never render as an empty list.
 * Props: title (what failed), description (likely cause), onRetry (renders a "Try again" button),
 * retryLabel, action (replaces the retry button), className.
 */
export function ErrorState({ title = 'Could not load this data', description = 'The request failed, most likely because of a network problem or a server error.', onRetry, retryLabel = 'Try again', action, className }: {
  title?: string
  description?: ReactNode
  onRetry?: () => void
  retryLabel?: string
  action?: ReactNode
  className?: string
}) {
  return (
    <div role="alert" className={cn('flex flex-col items-center gap-1.5 px-4 py-10 text-center', className)}>
      <TriangleAlert className="size-6 text-destructive" aria-hidden />
      <p className="mt-1 text-sm font-medium">{title}</p>
      {description && <p className="max-w-sm text-sm text-muted-foreground">{description}</p>}
      {(action || onRetry) && <div className="mt-3">{action ?? <Button variant="outline" onClick={onRetry}>{retryLabel}</Button>}</div>}
    </div>
  )
}
