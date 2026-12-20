import { cn } from '@/lib/utils'

const tones = { primary: 'bg-primary', success: 'bg-success', warning: 'bg-chart-2', destructive: 'bg-destructive' } as const

/**
 * Small inline progress bar for table rows (e.g. delivered share of a campaign).
 * Props: value, max (default 100), tone (primary | success | warning | destructive), label (accessible name),
 * showValue (prints the percentage to the right), className (set the width, default w-24).
 * The fill grows once on mount with a transform (no layout animation).
 */
export function DataBar({ value, max = 100, tone = 'primary', label, showValue = false, className }: {
  value: number
  max?: number
  tone?: keyof typeof tones
  label?: string
  showValue?: boolean
  className?: string
}) {
  const ratio = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0
  const pct = Math.round(ratio * 100)
  return (
    <div className={cn('inline-flex items-center gap-2 align-middle', showValue ? '' : 'w-24', className)}>
      <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} className="h-1.5 min-w-12 flex-1 overflow-hidden rounded-full bg-muted">
        <div className={cn('h-full w-full origin-left rounded-full', tones[tone])} style={{ transform: `scaleX(${ratio})`, animation: 'bar-grow-x 600ms cubic-bezier(0.22, 1, 0.36, 1) both' }} />
      </div>
      {showValue && <span className="w-9 text-right text-xs text-muted-foreground tabular-nums">{pct}%</span>}
    </div>
  )
}
