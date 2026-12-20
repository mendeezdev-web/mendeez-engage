'use client'

import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * Top of every page. Props: title (the page h1), description (one plain sentence, kept to a readable measure),
 * actions (buttons on the right: one primary at most), className.
 */
export function PageHeader({ title, description, actions, className }: { title: string; description?: string; actions?: ReactNode; className?: string }) {
  return (
    <div className={cn('mb-6 flex flex-wrap items-start justify-between gap-x-4 gap-y-3', className)}>
      <div className="min-w-0">
        <h1>{title}</h1>
        {description && <p className="mt-1 max-w-prose text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}
