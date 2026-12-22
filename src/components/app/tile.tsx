import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

/** The one selectable card/list-row button. Same radius, padding, hover, focus ring and selected style everywhere. */
export function Tile({ selected, className, type = 'button', ...props }: ComponentProps<'button'> & { selected?: boolean }) {
  return (
    <button
      type={type}
      data-selected={selected ? 'true' : undefined}
      className={cn(
        'w-full rounded-lg border bg-card p-3 text-left text-sm transition-[color,background-color,border-color,box-shadow,transform] duration-150 outline-none hover:bg-muted hover:shadow-xs active:scale-[0.99] focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 data-[selected=true]:border-primary data-[selected=true]:bg-accent',
        className,
      )}
      {...props}
    />
  )
}
