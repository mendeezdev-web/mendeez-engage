'use client'

/**
 * Animated recharts wrappers built on the shadcn chart pattern (ChartContainer / ChartTooltip).
 * All of them:
 *  - use only --chart-1..5 tokens (series colour defaults to the series index, or pass `color`),
 *  - draw in once on mount (~800ms ease-out; bars grow in a stagger) and are static under prefers-reduced-motion,
 *  - show a crosshair/hover tooltip, grow the active dot, and fill the parent width (`height` is in px),
 *  - need `ariaLabel` (a short description of what the chart shows),
 *  - have a legend that toggles series when there is more than one.
 *
 * Exports: AnimatedAreaChart, AnimatedLineChart, AnimatedBarChart, DonutChart, FunnelBars,
 * useCountUp, AnimatedNumber, usePrefersReducedMotion.
 */

import { useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, LabelList, Line, LineChart, Pie, PieChart, XAxis, YAxis } from 'recharts'
import { ChartContainer, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart'
import { cn } from '@/lib/utils'

/* ------------------------------ motion helpers ------------------------------ */

const REDUCED = '(prefers-reduced-motion: reduce)'

/** True when the user asked the OS for reduced motion. Server and first render report false. */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(REDUCED)
      m.addEventListener('change', cb)
      return () => m.removeEventListener('change', cb)
    },
    () => window.matchMedia(REDUCED).matches,
    () => false,
  )
}

// Count-up plays only for the first screen of a visit: anything that mounts later (navigation) shows its value at once.
let firstTickAt: number | null = null
const FIRST_LOAD_MS = 2500

/**
 * useCountUp(target, duration = 600) returns a number that ticks from 0 to `target` once,
 * on first load, with ease-out. Later renders, later pages and reduced motion return `target` straight away.
 */
export function useCountUp(target: number, duration = 600): number {
  const reduced = usePrefersReducedMotion()
  const [value, setValue] = useState(target)
  const done = useRef(false)

  useLayoutEffect(() => {
    if (reduced || done.current) {
      setValue(target)
      return
    }
    const start = performance.now()
    if (firstTickAt === null) firstTickAt = start
    if (start - firstTickAt > FIRST_LOAD_MS || target === 0) {
      done.current = true
      setValue(target)
      return
    }
    let raf = 0
    setValue(0)
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration)
      setValue(target * (1 - Math.pow(1 - t, 3)))
      if (t < 1) raf = requestAnimationFrame(tick)
      else done.current = true
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target, duration, reduced])

  return value
}

/** A number that counts up once on first load. `format` receives the in-flight value (default: rounded, en-PK grouping). */
export function AnimatedNumber({ value, format, duration = 600, className }: {
  value: number
  format?: (n: number) => string
  duration?: number
  className?: string
}) {
  const v = useCountUp(value, duration)
  return <span className={cn('tabular-nums', className)}>{format ? format(v) : Math.round(v).toLocaleString('en-PK')}</span>
}

/* --------------------------------- shared bits -------------------------------- */

export type ChartRow = Record<string, string | number | null>
export interface ChartSeries {
  /** Key in each data row. */
  key: string
  /** Legend and tooltip label. */
  label: string
  /** Optional CSS colour; defaults to var(--chart-N) by series order. Use chart tokens only. */
  color?: string
}

const seriesColor = (s: ChartSeries, i: number) => s.color ?? `var(--chart-${(i % 5) + 1})`
const compact = (n: number) => new Intl.NumberFormat('en-PK', { notation: 'compact', maximumFractionDigits: 1 }).format(n)

interface CartesianProps {
  data: ChartRow[]
  /** Row key for the x axis (category or date label). */
  xKey: string
  series: ChartSeries[]
  /** Short description for assistive tech. */
  ariaLabel: string
  /** Height in px (default 260). */
  height?: number
  xFormatter?: (v: string | number) => string
  /** Formats y ticks and tooltip values. */
  valueFormatter?: (v: number) => string
  /** Show the legend (default: when there is more than one series). */
  legend?: boolean
  className?: string
}

function useToggle() {
  const [hidden, setHidden] = useState<string[]>([])
  const toggle = useCallback((k: string) => setHidden((h) => (h.includes(k) ? h.filter((x) => x !== k) : [...h, k])), [])
  return { hidden, toggle }
}

function NoData({ height, className }: { height: number; className?: string }) {
  return <div className={cn('flex w-full items-center justify-center rounded-md border border-dashed text-sm text-muted-foreground', className)} style={{ height }}>No data yet</div>
}

const hasValues = (data: ChartRow[], series: ChartSeries[]) => data.some((r) => series.some((s) => Number(r[s.key]) > 0))

function ChartFrame({ ariaLabel, height = 260, series, data, legend, hidden, onToggle, className, children }: {
  ariaLabel: string
  data: ChartRow[]
  height?: number
  series: ChartSeries[]
  legend?: boolean
  hidden: string[]
  onToggle: (k: string) => void
  className?: string
  children: React.ComponentProps<typeof ChartContainer>['children']
}) {
  const config = useMemo<ChartConfig>(() => Object.fromEntries(series.map((s, i) => [s.key, { label: s.label, color: seriesColor(s, i) }])), [series])
  const showLegend = legend ?? series.length > 1
  if (!hasValues(data, series)) return <NoData height={height} className={className} />
  return (
    <div className={cn('w-full', className)}>
      <ChartContainer config={config} role="group" aria-label={ariaLabel} className="aspect-auto w-full" style={{ height }}>
        {children}
      </ChartContainer>
      {showLegend && (
        <ChartLegendContent
          hidden={hidden}
          onToggle={onToggle}
          payload={series.map((s, i) => ({ value: s.label, dataKey: s.key, color: seriesColor(s, i) }))}
        />
      )}
    </div>
  )
}

const anim = (reduced: boolean, begin = 0) => ({ isAnimationActive: !reduced, animationDuration: 800, animationEasing: 'ease-out' as const, animationBegin: begin })
const dot = (color: string) => ({ r: 4, fill: color, stroke: 'var(--card)', strokeWidth: 2 })
const crosshair = { stroke: 'var(--muted-foreground)', strokeWidth: 1, strokeDasharray: '3 3' }

function axes(p: Pick<CartesianProps, 'xKey' | 'xFormatter' | 'valueFormatter'>) {
  return (
    <>
      <CartesianGrid vertical={false} stroke="var(--border)" />
      <XAxis dataKey={p.xKey} tickLine={false} axisLine={false} tickMargin={8} minTickGap={16} tickFormatter={p.xFormatter} />
      <YAxis tickLine={false} axisLine={false} tickMargin={4} width="auto" tickFormatter={p.valueFormatter ?? compact} />
    </>
  )
}

const tip = (p: Pick<CartesianProps, 'valueFormatter'>) => <ChartTooltipContent indicator="dot" valueFormatter={p.valueFormatter as ((v: number | string) => string) | undefined} />

/* ----------------------------------- charts ----------------------------------- */

/** Smooth monotone area chart: 2px line over a flat 12% single-colour fill. `stacked` stacks the series. */
export function AnimatedAreaChart(p: CartesianProps & { stacked?: boolean }) {
  const reduced = usePrefersReducedMotion()
  const { hidden, toggle } = useToggle()
  return (
    <ChartFrame {...p} hidden={hidden} onToggle={toggle}>
      <AreaChart data={p.data} accessibilityLayer margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        {axes(p)}
        <ChartTooltip cursor={crosshair} content={tip(p)} />
        {p.series.map((s, i) => {
          const c = seriesColor(s, i)
          return <Area key={s.key} dataKey={s.key} name={s.label} type="monotone" stackId={p.stacked ? 'a' : undefined} hide={hidden.includes(s.key)} stroke={c} strokeWidth={2} fill={c} fillOpacity={0.12} dot={false} activeDot={dot(c)} {...anim(reduced)} />
        })}
      </AreaChart>
    </ChartFrame>
  )
}

/** Smooth monotone line chart, 2px lines, no markers until hover. */
export function AnimatedLineChart(p: CartesianProps) {
  const reduced = usePrefersReducedMotion()
  const { hidden, toggle } = useToggle()
  return (
    <ChartFrame {...p} hidden={hidden} onToggle={toggle}>
      <LineChart data={p.data} accessibilityLayer margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        {axes(p)}
        <ChartTooltip cursor={crosshair} content={tip(p)} />
        {p.series.map((s, i) => {
          const c = seriesColor(s, i)
          return <Line key={s.key} dataKey={s.key} name={s.label} type="monotone" hide={hidden.includes(s.key)} stroke={c} strokeWidth={2} dot={false} activeDot={dot(c)} {...anim(reduced)} />
        })}
      </LineChart>
    </ChartFrame>
  )
}

interface GrowBarProps { x?: number; y?: number; width?: number; height?: number; fill?: string; index?: number; horizontal?: boolean; round?: boolean; step?: number }

/** Bar shape that grows from its baseline; each bar starts `step` ms after the previous one. */
function GrowBar({ x = 0, y = 0, width = 0, height = 0, fill, index = 0, horizontal, round = true, step = 40 }: GrowBarProps) {
  const h = Math.abs(height)
  const w = Math.abs(width)
  if (!w || !h) return null
  return (
    <rect
      x={width < 0 ? x + width : x}
      y={height < 0 ? y + height : y}
      width={w}
      height={h}
      rx={round ? 3 : 0}
      fill={fill}
      style={{
        transformBox: 'fill-box',
        transformOrigin: horizontal ? 'left center' : 'center bottom',
        animation: `${horizontal ? 'bar-grow-x' : 'bar-grow-y'} 600ms cubic-bezier(0.22, 1, 0.36, 1) ${index * step}ms both`,
      }}
    />
  )
}

/** Bar chart; bars grow in sequence. `horizontal` lays categories on the y axis; `stacked` stacks the series. */
export function AnimatedBarChart(p: CartesianProps & { stacked?: boolean; horizontal?: boolean }) {
  const { hidden, toggle } = useToggle()
  const h = !!p.horizontal
  return (
    <ChartFrame {...p} hidden={hidden} onToggle={toggle}>
      <BarChart data={p.data} accessibilityLayer layout={h ? 'vertical' : 'horizontal'} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barCategoryGap="22%">
        <CartesianGrid horizontal={!h} vertical={h} stroke="var(--border)" />
        {h ? (
          <>
            <XAxis type="number" tickLine={false} axisLine={false} tickMargin={4} tickFormatter={p.valueFormatter ?? compact} />
            <YAxis type="category" dataKey={p.xKey} tickLine={false} axisLine={false} tickMargin={8} width="auto" tickFormatter={p.xFormatter} />
          </>
        ) : (
          <>
            <XAxis dataKey={p.xKey} tickLine={false} axisLine={false} tickMargin={8} minTickGap={8} tickFormatter={p.xFormatter} />
            <YAxis tickLine={false} axisLine={false} tickMargin={4} width="auto" tickFormatter={p.valueFormatter ?? compact} />
          </>
        )}
        <ChartTooltip cursor={{ fill: 'var(--muted)', opacity: 0.6 }} content={tip(p)} />
        {p.series.map((s, i) => (
          <Bar key={s.key} dataKey={s.key} name={s.label} stackId={p.stacked ? 'a' : undefined} hide={hidden.includes(s.key)} fill={seriesColor(s, i)} stroke={p.stacked ? 'var(--card)' : undefined} strokeWidth={p.stacked ? 1 : 0} isAnimationActive={false} shape={<GrowBar horizontal={h} round={!p.stacked} />} />
        ))}
      </BarChart>
    </ChartFrame>
  )
}

export interface DonutDatum { name: string; value: number; color?: string }

/**
 * Donut with a centre total and a toggling legend that lists value and share.
 * `centerLabel` names the total (default "Total"); `size` is the donut diameter in px (default 176).
 */
export function DonutChart({ data, ariaLabel, valueFormatter, centerLabel = 'Total', size = 176, className }: {
  data: DonutDatum[]
  ariaLabel: string
  valueFormatter?: (v: number) => string
  centerLabel?: string
  size?: number
  className?: string
}) {
  const reduced = usePrefersReducedMotion()
  const { hidden, toggle } = useToggle()
  const fmt = valueFormatter ?? ((v: number) => v.toLocaleString('en-PK'))
  const colored = useMemo(() => data.map((d, i) => ({ ...d, color: d.color ?? `var(--chart-${(i % 5) + 1})` })), [data])
  const visible = colored.filter((d) => !hidden.includes(d.name))
  const total = visible.reduce((a, d) => a + d.value, 0)
  const grand = colored.reduce((a, d) => a + d.value, 0)
  const config = useMemo<ChartConfig>(() => Object.fromEntries(colored.map((d) => [d.name, { label: d.name }])), [colored])
  if (grand <= 0) return <NoData height={size} className={className} />
  return (
    <div className={cn('flex flex-wrap items-center gap-x-8 gap-y-4', className)}>
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <ChartContainer config={config} role="group" aria-label={ariaLabel} className="aspect-square h-full w-full">
          <PieChart>
            <ChartTooltip content={<ChartTooltipContent hideLabel nameKey="name" valueFormatter={fmt as (v: number | string) => string} />} />
            <Pie data={visible} dataKey="value" nameKey="name" innerRadius="64%" outerRadius="94%" paddingAngle={visible.length > 1 ? 2 : 0} stroke="var(--card)" strokeWidth={2} startAngle={90} endAngle={-270} {...anim(reduced)}>
              {visible.map((d) => <Cell key={d.name} fill={d.color} />)}
            </Pie>
          </PieChart>
        </ChartContainer>
        <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
          <p className="text-lg leading-tight font-semibold tabular-nums">{fmt(total)}</p>
          <p className="text-xs text-muted-foreground">{centerLabel}</p>
        </div>
      </div>
      <ul className="min-w-44 flex-1 space-y-0.5">
        {colored.map((d) => {
          const off = hidden.includes(d.name)
          return (
            <li key={d.name}>
              <button type="button" aria-pressed={!off} onClick={() => toggle(d.name)} className="flex min-h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50">
                <span aria-hidden className="size-2 shrink-0 rounded-[2px]" style={{ backgroundColor: off ? 'var(--muted-foreground)' : d.color, opacity: off ? 0.4 : 1 }} />
                <span className={cn('flex-1 truncate', off && 'text-muted-foreground line-through')}>{d.name}</span>
                <span className="tabular-nums text-muted-foreground">{fmt(d.value)}</span>
                <span className="w-10 text-right tabular-nums text-muted-foreground">{grand ? Math.round((d.value / grand) * 100) : 0}%</span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

export interface FunnelStep { label: string; value: number }

/**
 * Funnel as horizontal bars that grow in sequence. Each bar shows its count and its share of the first step.
 * Height is derived from the number of steps.
 */
export function FunnelBars({ steps, ariaLabel, valueFormatter, className }: {
  steps: FunnelStep[]
  ariaLabel: string
  valueFormatter?: (v: number) => string
  className?: string
}) {
  const fmt = valueFormatter ?? ((v: number) => v.toLocaleString('en-PK'))
  const first = steps[0]?.value || 0
  const data = steps.map((s) => ({ ...s, pct: first > 0 ? Math.round((s.value / first) * 100) : 0 }))
  const config: ChartConfig = { value: { label: 'Count', color: 'var(--chart-1)' } }
  if (first <= 0) return <NoData height={steps.length * 44 + 8} className={className} />
  return (
    <ChartContainer config={config} role="group" aria-label={ariaLabel} className={cn('aspect-auto w-full', className)} style={{ height: steps.length * 44 + 8 }}>
      <BarChart data={data} layout="vertical" accessibilityLayer margin={{ top: 0, right: 112, left: 0, bottom: 0 }} barCategoryGap="20%">
        <XAxis type="number" hide domain={[0, 'dataMax']} />
        <YAxis type="category" dataKey="label" tickLine={false} axisLine={false} tickMargin={8} width="auto" />
        <ChartTooltip cursor={{ fill: 'var(--muted)', opacity: 0.6 }} content={<ChartTooltipContent hideLabel nameKey="label" valueFormatter={fmt as (v: number | string) => string} />} />
        <Bar dataKey="value" name="Count" fill="var(--chart-1)" isAnimationActive={false} shape={<GrowBar horizontal step={110} />}>
          <LabelList
            dataKey="value"
            content={(props) => {
              const { x = 0, y = 0, width = 0, height = 0, index = 0 } = props as { x?: number; y?: number; width?: number; height?: number; index?: number }
              const d = data[index]
              if (!d) return null
              return (
                <text x={Number(x) + Number(width) + 8} y={Number(y) + Number(height) / 2} dominantBaseline="middle" className="fill-foreground text-xs tabular-nums" style={{ animation: `chart-fade 300ms ease-out ${index * 110 + 400}ms both` }}>
                  {fmt(d.value)}
                  <tspan className="fill-muted-foreground" dx={6}>{d.pct}%</tspan>
                </text>
              )
            }}
          />
        </Bar>
      </BarChart>
    </ChartContainer>
  )
}

