import type { ReactNode } from 'react'
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils'

/**
 * Card with a title row. Props: title, description, action (top-right, e.g. a Button or Select),
 * footer, flush (no content padding: use for tables, which then get a divider under the header),
 * className, contentClassName. Do not nest another Card inside: use dividers or plain sections.
 */
export function SectionCard({ title, description, action, footer, flush = false, className, contentClassName, children }: {
  title?: ReactNode
  description?: ReactNode
  action?: ReactNode
  footer?: ReactNode
  flush?: boolean
  className?: string
  contentClassName?: string
  children?: ReactNode
}) {
  return (
    <Card className={className}>
      {(title || description || action) && (
        <CardHeader className={cn(flush && 'border-b')}>
          {title && <CardTitle>{title}</CardTitle>}
          {description && <CardDescription>{description}</CardDescription>}
          {action && <CardAction>{action}</CardAction>}
        </CardHeader>
      )}
      {children != null && <CardContent className={cn(flush && 'px-0', contentClassName)}>{children}</CardContent>}
      {footer && <CardFooter>{footer}</CardFooter>}
    </Card>
  )
}
