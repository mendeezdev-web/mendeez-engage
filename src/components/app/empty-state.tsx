import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Inbox } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * Empty state: say what is missing, give ONE next action.
 * Props: icon (optional lucide icon, plain, no chip), title, description, action (a single Button), className.
 * Put it in a colSpan table cell or inside a SectionCard.
 */
export function EmptyState({ icon: Icon = Inbox, title, description, action, className }: {
  icon?: LucideIcon
  title: string
  description?: ReactNode
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex flex-col items-center gap-1.5 px-4 py-10 text-center', className)}>
      <Icon className="size-6 text-muted-foreground" aria-hidden />
      <p className="mt-1 text-sm font-medium">{title}</p>
      {description && <p className="max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  )
}
