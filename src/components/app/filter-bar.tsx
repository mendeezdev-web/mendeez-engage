import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * Row of filters above a list: search input, selects, date range on the left; `actions` on the right.
 * `sticky` pins the bar under the top of the scrolling page for long lists (solid background, 1px divider, no blur).
 * Give every control an accessible name (Field label or aria-label).
 */
export function FilterBar({ children, actions, sticky = false, className }: {
  children: ReactNode
  actions?: ReactNode
  sticky?: boolean
  className?: string
}) {
  return (
    <div
      role="search"
      className={cn(
        'mb-4 flex flex-wrap items-center gap-2',
        sticky && 'sticky top-0 z-20 -mx-6 -mt-6 mb-4 border-b bg-background px-6 py-3',
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">{children}</div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  )
}
