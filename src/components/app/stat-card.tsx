'use client'

import type { ReactNode } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { AnimatedNumber } from './charts'
import { Sparkline } from './sparkline'

/** Splits "Rs 4,820,000" / "62.4%" / "1,284" into prefix, number and suffix; null when the string is not a plain number. */
function parseNumeric(v: string) {
  const m = v.match(/^(\D*?)(\d[\d,]*(?:\.\d+)?)(\D*)$/)
  if (!m) return null
  const [, prefix, num, suffix] = m
  const decimals = num.includes('.') ? num.split('.')[1].length : 0
  const grouped = num.includes(',')
  const n = Number(num.replace(/,/g, ''))
  const fmt = (x: number) => (grouped ? x.toLocaleString('en-PK', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) : x.toFixed(decimals))
  return fmt(n) === num ? { prefix, suffix, n, fmt } : null
}

function Value({ value }: { value: ReactNode }) {
  if (typeof value === 'number') return <AnimatedNumber value={value} />
  if (typeof value === 'string') {
    const p = parseNumeric(value)
    if (p) return <AnimatedNumber value={p.n} format={(x) => `${p.prefix}${p.fmt(x)}${p.suffix}`} />
  }
  return <>{value}</>
}

/**
 * KPI tile. Props: label, value (number, string or node; numbers count up once ~600ms on first load),
 * hint (small muted line, e.g. the comparison period), delta (text such as "4.2%") with trend ('up' | 'down' | 'flat')
 * and goodWhen ('up' | 'down', default 'up': which direction is good; it picks green or red),
 * sparkline (number[]), icon (optional plain icon, no chip), loading (shows a Skeleton), className.
 */
export function StatCard({ label, value, hint, icon, delta, trend = 'flat', goodWhen = 'up', sparkline, loading = false, className }: {
  label: string
  value: ReactNode
  hint?: ReactNode
  icon?: ReactNode
  delta?: string
  trend?: 'up' | 'down' | 'flat'
  goodWhen?: 'up' | 'down'
  sparkline?: number[]
  loading?: boolean
  className?: string
}) {
  const deltaTone = trend === 'flat' ? 'text-muted-foreground' : trend === goodWhen ? 'text-success' : 'text-destructive'
  return (
    <Card size="sm" className={className}>
      <CardContent className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">{label}</p>
          {loading ? (
            <Skeleton className="mt-2 h-7 w-24" />
          ) : (
            <p className="mt-1 text-2xl leading-tight font-semibold tabular-nums">
              <Value value={value} />
            </p>
          )}
          {!loading && (delta || hint) && (
            <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
              {delta && (
                <span className={cn('font-medium tabular-nums', deltaTone)}>
                  <span aria-hidden>{trend === 'up' ? '▲' : trend === 'down' ? '▼' : '–'}</span>{' '}
                  <span className="sr-only">{trend === 'up' ? 'Up ' : trend === 'down' ? 'Down ' : 'No change '}</span>
                  {delta}
                </span>
              )}
              {hint}
            </p>
          )}
        </div>
        {!loading && sparkline && sparkline.length > 1 ? <Sparkline data={sparkline} className="mt-1" /> : icon ? <div className="text-muted-foreground">{icon}</div> : null}
      </CardContent>
    </Card>
  )
}
