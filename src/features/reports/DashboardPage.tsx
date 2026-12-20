"use client"

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { CalendarClock, Mail } from 'lucide-react'
import { toast } from 'sonner'
import { AnimatedAreaChart, AnimatedBarChart, AnimatedLineChart, DonutChart } from '@/components/app/charts'
import { ChannelBadge } from '@/components/app/channel'
import { DataBar } from '@/components/app/data-bar'
import { Field } from '@/components/app/field'
import { FilterBar } from '@/components/app/filter-bar'
import { PageHeader } from '@/components/app/page-header'
import { StatCard } from '@/components/app/stat-card'
import { StatusBadge } from '@/components/app/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { campaigns, fmtNum, fmtRs, journeys } from '@/data/mock'
import { audienceGrowth, channelStats, codStats, lifecycleKeys, lifecycleSeries, monthlyRevenueShare, optStats, revenueSeries } from './data'
import { isEmail } from '@/features/audience/lib'
import { ChartCard, ChartLabel, DateRangeFilter, defaultRange, ExportButton, pct, ReportBoundary, ReportSkeleton, rsCompact, SampleDataNote, toRows, useReportReady, type Range } from './shared'
import { SimpleSelect } from '@/components/app/simple-select'
import { downloadCsv } from '@/lib/csv'
import { channelMeta } from '@/components/app/channel'

// Chart colour roles, kept the same on every chart: platform revenue blue, positive/secondary data teal, warning amber, loss vermilion.
const BLUE = 'var(--chart-1)'
const AMBER = 'var(--chart-2)'
const TEAL = 'var(--chart-3)'
const RED = 'var(--chart-4)'
const SKY = 'var(--chart-5)'

export default function DashboardPage() {
  return (
    <ReportBoundary title="Dashboard" description="Overall results from the platform">
      <Dashboard />
    </ReportBoundary>
  )
}

function Dashboard() {
  const [range, setRange] = useState<Range>(defaultRange)
  const [shareView, setShareView] = useState<'week' | 'month'>('week')
  const ready = useReportReady()
  const d = range.days

  const rev = useMemo(() => revenueSeries(d, range.endAgo), [d, range.endAgo])
  const monthly = useMemo(() => monthlyRevenueShare(), [])
  const channels = useMemo(() => channelStats(d), [d])
  const lifecycle = useMemo(() => lifecycleSeries(d, range.endAgo), [d, range.endAgo])
  const growth = useMemo(() => audienceGrowth(d, range.endAgo), [d, range.endAgo])
  const opt = useMemo(() => optStats(d), [d])
  const cod = useMemo(() => codStats(d), [d])

  const totalPlatform = rev.reduce((s, r) => s + r.platform, 0)
  const totalOther = rev.reduce((s, r) => s + r.other, 0)
  const totalConv = rev.reduce((s, r) => s + r.conversions, 0)
  const totalCost = channels.reduce((s, c) => s + c.cost, 0)
  const share = (totalPlatform / (totalPlatform + totalOther)) * 100
  const newProfiles = growth.reduce((s, g) => s + g.added, 0)
  // Series are daily up to a month and already weekly beyond that; "Per week" sums daily points into weeks.
  const weekly = d <= 31 ? Array.from({ length: Math.ceil(rev.length / 7) }, (_, w) => {
    const chunk = rev.slice(Math.max(0, rev.length - (w + 1) * 7), rev.length - w * 7)
    const platform = chunk.reduce((s, r) => s + r.platform, 0)
    const other = chunk.reduce((s, r) => s + r.other, 0)
    return { label: chunk[chunk.length - 1].label, platform, other, share: Math.round((platform / (platform + other)) * 1000) / 10 }
  }).reverse() : rev
  const shareData = shareView === 'week' ? weekly : monthly

  const topCampaigns = [...campaigns].sort((a, b) => b.revenue - a.revenue).slice(0, 4)
  const topJourneys = [...journeys].sort((a, b) => b.revenue - a.revenue).slice(0, 4)

  const exportAll = () => {
    downloadCsv(`dashboard-${range.key}.csv`, [
      ['Date', 'Platform revenue', 'Other online revenue', 'Share %', 'Conversions'],
      ...rev.map((r) => [r.label, r.platform, r.other, r.share, r.conversions]),
    ])
    toast.success(`Exported dashboard-${range.key}.csv`)
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        description={`Overall results from the platform · ${range.label}`}
        actions={
          <>
            <WeeklySummaryDialog />
            <Button onClick={exportAll}>Export CSV</Button>
          </>
        }
      />
      <FilterBar actions={<SampleDataNote />}>
        <DateRangeFilter value={range} onChange={setRange} />
      </FilterBar>

      {!ready ? (
        <ReportSkeleton kpis={5} panels={4} />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
            <StatCard label="Revenue from platform" value={fmtRs(totalPlatform)} hint={`${pct(share)} of online revenue`} sparkline={rev.map((r) => r.platform)} />
            <StatCard label="Conversions" value={fmtNum(totalConv)} hint={`${fmtRs(Math.round(totalPlatform / Math.max(totalConv, 1)))} per order`} sparkline={rev.map((r) => r.conversions)} />
            <StatCard label="Messaging cost" value={fmtRs(totalCost)} hint="From provider rates" />
            <StatCard label="Return on spend" value={`${(totalPlatform / Math.max(totalCost, 1)).toFixed(1)}x`} hint="Revenue / messaging cost" />
            <StatCard label="New profiles" value={fmtNum(newProfiles)} hint={`${fmtNum(growth[growth.length - 1].total)} total`} sparkline={growth.map((g) => g.added)} />
          </div>

          <div className="grid gap-6 xl:grid-cols-2">
            <ChartCard
              title="Revenue share of online revenue"
              description="Platform revenue next to other online revenue, with the platform share below"
              actions={
                <>
                  <Tabs value={shareView} onValueChange={(v) => setShareView(v as 'week' | 'month')}>
                    <TabsList aria-label="Group by">
                      <TabsTrigger value="week">Per week</TabsTrigger>
                      <TabsTrigger value="month">Per month</TabsTrigger>
                    </TabsList>
                  </Tabs>
                  <ExportButton size="sm" filename={`revenue-share-${shareView}.csv`} rows={() => [['Period', 'Platform revenue', 'Other online revenue', 'Share %'], ...shareData.map((r) => [r.label, r.platform, r.other, r.share])]} />
                </>
              }
            >
              <AnimatedBarChart
                key={shareView}
                stacked
                ariaLabel={`Platform and other online revenue ${shareView === 'week' ? 'per week' : 'per month'}, stacked`}
                data={toRows(shareData)}
                xKey="label"
                height={220}
                valueFormatter={rsCompact}
                series={[{ key: 'platform', label: 'Platform revenue', color: BLUE }, { key: 'other', label: 'Other online revenue', color: SKY }]}
              />
              <div className="mt-4 border-t pt-3">
                <ChartLabel>Platform share of online revenue (%)</ChartLabel>
                <AnimatedLineChart
                  key={`share-${shareView}`}
                  ariaLabel="Platform share of online revenue in percent"
                  data={toRows(shareData)}
                  xKey="label"
                  height={120}
                  valueFormatter={(v) => `${v}%`}
                  series={[{ key: 'share', label: 'Share of online revenue', color: TEAL }]}
                />
              </div>
            </ChartCard>

            <ChartCard
              title="Revenue and conversions"
              description="Attributed to campaigns and journeys"
              actions={<ExportButton size="sm" filename="revenue-conversions.csv" rows={() => [['Date', 'Revenue', 'Conversions'], ...rev.map((r) => [r.label, r.platform, r.conversions])]} />}
            >
              <ChartLabel>Revenue (Rs)</ChartLabel>
              <AnimatedAreaChart
                ariaLabel="Revenue attributed to campaigns and journeys over time"
                data={toRows(rev)}
                xKey="label"
                height={200}
                valueFormatter={rsCompact}
                series={[{ key: 'platform', label: 'Revenue', color: BLUE }]}
              />
              <div className="mt-4 border-t pt-3">
                <ChartLabel>Conversions</ChartLabel>
                <AnimatedLineChart
                  ariaLabel="Conversions attributed to campaigns and journeys over time"
                  data={toRows(rev)}
                  xKey="label"
                  height={120}
                  series={[{ key: 'conversions', label: 'Conversions', color: TEAL }]}
                />
              </div>
            </ChartCard>
          </div>

          <ChartCard
            title="Results by channel"
            description="Sent, clicked, conversions, revenue and return on spend"
            actions={
              <>
                <Link href="/reports/channels" className="text-sm text-primary underline-offset-4 hover:underline">Full channel report</Link>
                <ExportButton size="sm" filename="results-by-channel.csv" rows={() => [['Channel', 'Sent', 'Delivered', 'Clicked', 'Conversions', 'Revenue', 'Cost', 'ROAS'], ...channels.map((c) => [channelMeta[c.channel].label, c.sent, c.delivered, c.clicked, c.converted, c.revenue, c.cost, c.roas.toFixed(1)])]} />
              </>
            }
          >
            <div className="grid gap-6 lg:grid-cols-[1fr_1.3fr]">
              <AnimatedBarChart
                horizontal
                ariaLabel="Revenue by channel"
                data={channels.map((c) => ({ name: channelMeta[c.channel].label, revenue: c.revenue }))}
                xKey="name"
                height={240}
                valueFormatter={rsCompact}
                series={[{ key: 'revenue', label: 'Revenue', color: BLUE }]}
              />
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Channel</TableHead>
                    <TableHead className="text-right">Sent</TableHead>
                    <TableHead className="text-right">Clicked</TableHead>
                    <TableHead className="text-right">Conv.</TableHead>
                    <TableHead className="text-right">Revenue</TableHead>
                    <TableHead className="text-right">ROAS</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {channels.map((c) => (
                    <TableRow key={c.channel}>
                      <TableCell><ChannelBadge channel={c.channel} /></TableCell>
                      <TableCell className="text-right">{fmtNum(c.sent)}</TableCell>
                      <TableCell className="text-right">{fmtNum(c.clicked)}</TableCell>
                      <TableCell className="text-right">{fmtNum(c.converted)}</TableCell>
                      <TableCell className="text-right">{fmtRs(c.revenue)}</TableCell>
                      <TableCell className="text-right">{c.cost > 0 ? `${c.roas.toFixed(0)}x` : 'n/a'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </ChartCard>

          <div className="grid gap-6 xl:grid-cols-2">
            <ChartCard
              title="Customers by lifecycle stage"
              description="Profiles in each stage over time"
              actions={<ExportButton size="sm" filename="lifecycle-stages.csv" rows={() => [['Date', ...lifecycleKeys.map((k) => k.label)], ...lifecycle.map((l) => [l.label, l.new, l.active, l['at-risk'], l.lapsed])]} />}
            >
              <AnimatedAreaChart
                stacked
                ariaLabel="Customers in each lifecycle stage over time, stacked"
                data={toRows(lifecycle)}
                xKey="label"
                height={260}
                series={lifecycleKeys.map((k) => ({ key: k.key, label: k.label, color: { new: TEAL, active: BLUE, 'at-risk': AMBER, lapsed: RED }[k.key] }))}
              />
            </ChartCard>

            <ChartCard
              title="Audience growth"
              description="Total customer profiles and new profiles added"
              actions={<ExportButton size="sm" filename="audience-growth.csv" rows={() => [['Date', 'New profiles', 'Total profiles'], ...growth.map((g) => [g.label, g.added, g.total])]} />}
            >
              <ChartLabel>Total profiles</ChartLabel>
              <AnimatedAreaChart
                ariaLabel="Total customer profiles over time"
                data={toRows(growth)}
                xKey="label"
                height={150}
                series={[{ key: 'total', label: 'Total profiles', color: BLUE }]}
              />
              <div className="mt-4 border-t pt-3">
                <ChartLabel>New profiles added</ChartLabel>
                <AnimatedBarChart
                  ariaLabel="New customer profiles added over time"
                  data={toRows(growth)}
                  xKey="label"
                  height={120}
                  series={[{ key: 'added', label: 'New profiles', color: TEAL }]}
                />
              </div>
            </ChartCard>
          </div>

          <div className="grid gap-6 xl:grid-cols-2">
            <ChartCard
              title="Opt-in and opt-out by channel"
              description="Consent changes in the period and current opted-in base"
              actions={<ExportButton size="sm" filename="opt-in-out.csv" rows={() => [['Channel', 'Opted-in base', 'Opt-in rate %', 'New opt-ins', 'Opt-outs'], ...opt.map((o) => [o.label, o.optedIn, o.optInRate, o.optIns, o.optOuts])]} />}
            >
              <AnimatedBarChart
                ariaLabel="New opt-ins and opt-outs by channel"
                data={toRows(opt)}
                xKey="label"
                height={200}
                series={[{ key: 'optIns', label: 'New opt-ins', color: TEAL }, { key: 'optOuts', label: 'Opt-outs', color: RED }]}
              />
              <Table className="mt-4">
                <TableHeader>
                  <TableRow>
                    <TableHead>Channel</TableHead>
                    <TableHead className="text-right">Opted-in base</TableHead>
                    <TableHead className="text-right">Rate</TableHead>
                    <TableHead className="text-right">Opt-ins</TableHead>
                    <TableHead className="text-right">Opt-outs</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {opt.map((o) => (
                    <TableRow key={o.channel}>
                      <TableCell>{o.label}</TableCell>
                      <TableCell className="text-right">{fmtNum(o.optedIn)}</TableCell>
                      <TableCell className="text-right">{pct(o.optInRate)}</TableCell>
                      <TableCell className="text-right">+{fmtNum(o.optIns)}</TableCell>
                      <TableCell className="text-right">-{fmtNum(o.optOuts)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </ChartCard>

            <ChartCard
              title="COD confirmation"
              description={`${fmtNum(cod.orders)} COD orders · ${fmtNum(cod.prepaidSkipped)} prepaid orders skipped confirmation`}
              actions={
                <ExportButton
                  size="sm"
                  filename="cod-confirmation.csv"
                  rows={() => [['Status', 'Orders', 'Share %'], ...cod.parts.map((p) => [p.label, p.count, p.pct.toFixed(1)]), [], ['Return rate confirmed %', cod.returnConfirmed], ['Return rate unconfirmed %', cod.returnUnconfirmed]]}
                />
              }
            >
              <DonutChart
                ariaLabel="COD orders by confirmation status"
                centerLabel="COD orders"
                data={cod.parts.map((p) => ({ name: p.label, value: p.count, color: { confirmed: TEAL, cancelled: RED, changed: AMBER, unconfirmed: BLUE }[p.key] }))}
              />
              <div className="mt-6 space-y-3 border-t pt-4">
                <h3>Return rate: confirmed vs unconfirmed</h3>
                <div className="grid grid-cols-[9rem_1fr_3rem] items-center gap-3 text-sm">
                  <span>Confirmed orders</span>
                  <DataBar className="w-full" tone="success" value={cod.returnConfirmed} max={40} label="Return rate of confirmed orders" />
                  <span className="text-right tabular-nums">{pct(cod.returnConfirmed)}</span>
                  <span>Unconfirmed orders</span>
                  <DataBar className="w-full" tone="destructive" value={cod.returnUnconfirmed} max={40} label="Return rate of unconfirmed orders" />
                  <span className="text-right tabular-nums">{pct(cod.returnUnconfirmed)}</span>
                </div>
                <p className="text-xs text-muted-foreground">Unconfirmed orders are returned {(cod.returnUnconfirmed / cod.returnConfirmed).toFixed(1)}x more often.</p>
              </div>
            </ChartCard>
          </div>

          <div className="grid gap-6 xl:grid-cols-2">
            <ChartCard
              flush
              title="Top campaigns"
              description="Ranked by revenue earned"
              actions={<ExportButton size="sm" filename="top-campaigns.csv" rows={() => [['Campaign', 'Channel', 'Revenue', 'Cost'], ...topCampaigns.map((c) => [c.name, c.channel, c.revenue, c.cost])]} />}
            >
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Campaign</TableHead>
                    <TableHead>Channel</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Revenue</TableHead>
                    <TableHead className="text-right">Cost</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {topCampaigns.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell><Link href={`/campaigns/${c.id}`} className="font-medium underline-offset-4 hover:underline">{c.name}</Link></TableCell>
                      <TableCell><ChannelBadge channel={c.channel} /></TableCell>
                      <TableCell><StatusBadge status={c.status} /></TableCell>
                      <TableCell className="text-right">{fmtRs(c.revenue)}</TableCell>
                      <TableCell className="text-right">{fmtRs(c.cost)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </ChartCard>

            <ChartCard
              flush
              title="Top journeys"
              description="Ranked by revenue earned"
              actions={<ExportButton size="sm" filename="top-journeys.csv" rows={() => [['Journey', 'Entered', 'Converted', 'Revenue'], ...topJourneys.map((j) => [j.name, j.entered, j.converted, j.revenue])]} />}
            >
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Journey</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Entered</TableHead>
                    <TableHead className="text-right">Converted</TableHead>
                    <TableHead className="text-right">Revenue</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {topJourneys.map((j) => (
                    <TableRow key={j.id}>
                      <TableCell><Link href={`/journeys/${j.id}`} className="font-medium underline-offset-4 hover:underline">{j.name}</Link></TableCell>
                      <TableCell><StatusBadge status={j.status} /></TableCell>
                      <TableCell className="text-right">{fmtNum(j.entered)}</TableCell>
                      <TableCell className="text-right">{fmtNum(j.converted)}</TableCell>
                      <TableCell className="text-right">{j.revenue > 0 ? fmtRs(j.revenue) : 'Transactional'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </ChartCard>
          </div>
        </>
      )}
    </div>
  )
}

const sections = [
  { id: 'revenue', label: 'Revenue and conversions' },
  { id: 'channels', label: 'Results by channel' },
  { id: 'top', label: 'Top campaigns and journeys' },
  { id: 'cod', label: 'COD confirmation stats' },
  { id: 'audience', label: 'Audience growth and opt-outs' },
]

function WeeklySummaryDialog() {
  const [open, setOpen] = useState(false)
  const [enabled, setEnabled] = useState(true)
  const [day, setDay] = useState('monday')
  const [time, setTime] = useState('09:00')
  const [recipients, setRecipients] = useState('manager@mendeez.com, sameer@mendeez.com')
  const [included, setIncluded] = useState<string[]>(sections.map((s) => s.id))
  const [error, setError] = useState('')

  const save = () => {
    const list = recipients.split(',').map((e) => e.trim()).filter(Boolean)
    const bad = enabled ? list.find((e) => !isEmail(e)) : undefined
    if (enabled && list.length === 0) return setError('Add at least one manager email.')
    if (bad) return setError(`"${bad}" is not a valid email address.`)
    setError('')
    setOpen(false)
    toast.success(enabled ? `Preview only: weekly summary set for ${day.charAt(0).toUpperCase() + day.slice(1)} at ${time}, no emails will be sent yet` : 'Weekly summary turned off')
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" />}>
        <Mail /> Weekly email summary
        {enabled && <Badge variant="secondary">On</Badge>}
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Weekly email summary</DialogTitle>
          <DialogDescription>A results summary sent to managers by email every week.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3 border-b pb-4">
            <div>
              <p className="text-sm font-medium">Send weekly summary</p>
              <p className="text-xs text-muted-foreground">Covers the previous 7 days</p>
            </div>
            <Switch checked={enabled} onCheckedChange={setEnabled} aria-label="Send weekly summary" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Day">
              <SimpleSelect
                aria-label="Day of the week"
                className="w-full"
                value={day}
                onChange={setDay}
                options={['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((d) => ({ value: d, label: d.charAt(0).toUpperCase() + d.slice(1) }))}
              />
            </Field>
            <Field label="Time (Pakistan time)">
              <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            </Field>
          </div>
          <Field label="Recipients" error={error} hint="Separate several emails with commas.">
            <Input value={recipients} onChange={(e) => setRecipients(e.target.value)} placeholder="name@company.com, ..." aria-invalid={!!error} />
          </Field>
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium">Include</legend>
            {sections.map((s) => (
              <Label key={s.id} className="font-normal">
                <Checkbox checked={included.includes(s.id)} onCheckedChange={(c) => setIncluded((cur) => (c ? [...cur, s.id] : cur.filter((x) => x !== s.id)))} />
                {s.label}
              </Label>
            ))}
          </fieldset>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => toast.success('Preview only: no test email was sent')}><CalendarClock /> Send test</Button>
          <Button onClick={save}>Save summary</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
