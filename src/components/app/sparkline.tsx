import { cn } from '@/lib/utils'

/**
 * Tiny trend line in plain SVG (no recharts). Props: data (numbers, oldest first), width/height in px
 * (default 96x28), color (CSS colour, default var(--chart-1): use chart tokens only), ariaLabel
 * (omit to hide it from assistive tech when a number beside it says the same thing), className.
 * The line draws in once (~700ms); reduced motion shows it complete.
 */
export function Sparkline({ data, width = 96, height = 28, color = 'var(--chart-1)', ariaLabel, className }: {
  data: number[]
  width?: number
  height?: number
  color?: string
  ariaLabel?: string
  className?: string
}) {
  if (data.length < 2) return <svg width={width} height={height} aria-hidden className={className} />
  const pad = 3
  const min = Math.min(...data)
  const max = Math.max(...data)
  const span = max - min || 1
  const pts = data.map((v, i) => [pad + (i / (data.length - 1)) * (width - pad * 2), max === min ? height / 2 : height - pad - ((v - min) / span) * (height - pad * 2)] as const)
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ')
  const [lx, ly] = pts[pts.length - 1]
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role={ariaLabel ? 'img' : undefined} aria-label={ariaLabel} aria-hidden={ariaLabel ? undefined : true} className={cn('shrink-0 overflow-visible', className)}>
      <path d={d} fill="none" stroke={color} strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" pathLength={1} strokeDasharray={1} style={{ animation: 'spark-draw 700ms ease-out both' }} />
      <circle cx={lx} cy={ly} r={2.25} fill={color} style={{ animation: 'chart-fade 200ms ease-out 600ms both' }} />
    </svg>
  )
}
