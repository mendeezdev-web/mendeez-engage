"use client"

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { CalendarClock, Mail } from 'lucide-react'
import { toast } from 'sonner'
import { AnimatedAreaChart, AnimatedBarChart, AnimatedLineChart, DonutChart } from '@/components/app/charts'
import { ChannelBadge } from '@/components/app/channel'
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
import { journeys } from '@/data/collections'
import { fmtNum, fmtPct, fmtRs } from '@/lib/format'
import { audienceGrowth, campaignsInRange, channelStats, codStats, hasValues, lifecycleCounts, optStats, revenueSeries } from './data'
import { isEmail } from '@/features/audience/lib'
import { ChartCard, ChartLabel, DateRangeFilter, defaultRange, ExportButton, NoData, pct, ReportBoundary, ReportSkeleton, rsCompact, toRows, useReportReady, type Range } from './shared'
import { SimpleSelect } from '@/components/app/simple-select'
import { downloadCsv } from '@/lib/csv'
import { channelMeta } from '@/components/app/channel'

// Chart colour roles, kept the same on every chart: platform revenue blue, positive/secondary data teal, warning amber, loss vermilion.
const BLUE = 'var(--chart-1)'
const TEAL = 'var(--chart-3)'
const RED = 'var(--chart-4)'

export default function DashboardPage() {
  return (
    <ReportBoundary title="Dashboard" description="Overall results from the platform">
      <Dashboard />
    </ReportBoundary>
  )
}

function Dashboard() {
  const [range, setRange] = useState<Range>(defaultRange)
  const ready = useReportReady()
  const d = range.days

  const rev = useMemo(() => revenueSeries(d, range.endAgo), [d, range.endAgo])
  const channels = useMemo(() => channelStats(d, range.endAgo), [d, range.endAgo])
  const lifecycle = useMemo(() => lifecycleCounts(), [])
  const growth = useMemo(() => audienceGrowth(d, range.endAgo), [d, range.endAgo])
  const opt = useMemo(() => optStats(d, range.endAgo), [d, range.endAgo])
  const cod = useMemo(() => codStats(), [])

  const totalPlatform = rev.reduce((s, r) => s + r.platform, 0)
  const totalConv = rev.reduce((s, r) => s + r.conversions, 0)
  const totalCost = channels.reduce((s, c) => s + c.cost, 0)
  const newProfiles = growth.reduce((s, g) => s + g.added, 0)
  const totalProfiles = growth.length > 0 ? growth[growth.length - 1].total : 0
  const hasRevenue = hasValues(rev)
  const hasChannels = channels.some((c) => c.sent > 0 || c.revenue > 0)
  const hasGrowth = hasValues(growth)
  const hasLifecycle = lifecycle.some((l) => l.count > 0)
  const hasOpt = opt.some((o) => o.optedIn > 0 || o.optIns > 0 || o.optOuts > 0)

  const inRange = campaignsInRange(d, range.endAgo)
  const topCampaigns = [...inRange].sort((a, b) => b.revenue - a.revenue).slice(0, 4)
  const topJourneys = [...journeys].sort((a, b) => b.revenue - a.revenue).slice(0, 4)

  const exportAll = () => {
    downloadCsv(`dashboard-${range.key}.csv`, [
      ['Date', 'Platform revenue', 'Conversions'],
      ...rev.map((r) => [r.label, r.platform, r.conversions]),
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
      <FilterBar>
        <DateRangeFilter value={range} onChange={setRange} />
      </FilterBar>

      {!ready ? (
        <ReportSkeleton kpis={5} panels={4} />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
            <StatCard label="Revenue from platform" value={fmtRs(totalPlatform)} hint="Attributed to campaigns" sparkline={hasRevenue ? rev.map((r) => r.platform) : undefined} />
            <StatCard label="Conversions" value={fmtNum(totalConv)} hint={`${totalConv > 0 ? fmtRs(Math.round(totalPlatform / totalConv)) : '\u2013'} per order`} sparkline={hasRevenue ? rev.map((r) => r.conversions) : undefined} />
            <StatCard label="Messaging cost" value={fmtRs(totalCost)} hint="From provider rates" />
            <StatCard label="Return on spend" value={totalCost > 0 ? `${(totalPlatform / totalCost).toFixed(1)}x` : '\u2013'} hint="Revenue / messaging cost" />
            <StatCard label="New profiles" value={fmtNum(newProfiles)} hint={`${fmtNum(totalProfiles)} total`} sparkline={hasGrowth ? growth.map((g) => g.added) : undefined} />
          </div>

          <ChartCard
            title="Revenue and conversions"
            description="Attributed to campaigns and journeys"
            actions={<ExportButton size="sm" filename="revenue-conversions.csv" rows={() => [['Date', 'Revenue', 'Conversions'], ...rev.map((r) => [r.label, r.platform, r.conversions])]} />}
          >
            {!hasRevenue ? (
              <NoData description="Revenue and conversions appear here once a campaign or journey has orders attributed to it." action={<Button variant="outline" nativeButton={false} render={<Link href="/campaigns" />}>Go to campaigns</Button>} />
            ) : (
              <>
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
              </>
            )}
          </ChartCard>

          <ChartCard
            title="Results by channel"
            description="Sent, clicked, conversions, revenue and return on spend"
            actions={
              <>
                <Link href="/reports/channels" className="text-sm text-primary underline-offset-4 hover:underline">Full channel report</Link>
                <ExportButton size="sm" filename="results-by-channel.csv" rows={() => [['Channel', 'Sent', 'Delivered', 'Clicked', 'Conversions', 'Revenue', 'Cost', 'ROAS'], ...channels.map((c) => [channelMeta[c.channel].label, c.sent, c.delivered, c.clicked, c.converted, c.revenue, c.cost, c.cost > 0 ? c.roas.toFixed(1) : ''])]} />
              </>
            }
          >
            {!hasChannels ? (
              <NoData description="Send a campaign and its results show up here by channel." action={<Button variant="outline" nativeButton={false} render={<Link href="/campaigns" />}>Go to campaigns</Button>} />
            ) : (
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
                        <TableCell className="text-right">{c.cost > 0 ? `${c.roas.toFixed(0)}x` : '\u2013'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </ChartCard>

          <div className="grid gap-6 xl:grid-cols-2">
            <ChartCard
              title="Customers by lifecycle stage"
              description="Profiles in each stage today"
              actions={<ExportButton size="sm" filename="lifecycle-stages.csv" rows={() => [['Stage', 'Customers'], ...lifecycle.map((l) => [l.label, l.count])]} />}
            >
              {!hasLifecycle ? (
                <NoData description="Customers appear here once you import a CSV or connect Shopify." action={<Button variant="outline" nativeButton={false} render={<Link href="/audience/upload" />}>Import customers</Button>} />
              ) : (
                <AnimatedBarChart
                  horizontal
                  ariaLabel="Customers in each lifecycle stage"
                  data={lifecycle.map((l) => ({ name: l.label, count: l.count }))}
                  xKey="name"
                  height={220}
                  series={[{ key: 'count', label: 'Customers', color: BLUE }]}
                />
              )}
            </ChartCard>

            <ChartCard
              title="Audience growth"
              description="Total customer profiles and new profiles added"
              actions={<ExportButton size="sm" filename="audience-growth.csv" rows={() => [['Date', 'New profiles', 'Total profiles'], ...growth.map((g) => [g.label, g.added, g.total])]} />}
            >
              {!hasGrowth ? (
                <NoData description="Profile growth appears here once customers are imported or synced." action={<Button variant="outline" nativeButton={false} render={<Link href="/audience/upload" />}>Import customers</Button>} />
              ) : (
                <>
                  <ChartLabel>Total profiles</ChartLabel>
                  <AnimatedAreaChart ariaLabel="Total customer profiles over time" data={toRows(growth)} xKey="label" height={150} series={[{ key: 'total', label: 'Total profiles', color: BLUE }]} />
                  <div className="mt-4 border-t pt-3">
                    <ChartLabel>New profiles added</ChartLabel>
                    <AnimatedBarChart ariaLabel="New customer profiles added over time" data={toRows(growth)} xKey="label" height={120} series={[{ key: 'added', label: 'New profiles', color: TEAL }]} />
                  </div>
                </>
              )}
            </ChartCard>
          </div>

          <div className="grid gap-6 xl:grid-cols-2">
            <ChartCard
              title="Opt-in and opt-out by channel"
              description="Consent changes in the period and current opted-in base"
              actions={<ExportButton size="sm" filename="opt-in-out.csv" rows={() => [['Channel', 'Opted-in base', 'Opt-in rate %', 'New opt-ins', 'Opt-outs'], ...opt.map((o) => [o.label, o.optedIn, o.optInRate.toFixed(1), o.optIns, o.optOuts])]} />}
            >
              {!hasOpt ? (
                <NoData description="Consent is recorded per customer. Import customers with their consent to see it here." action={<Button variant="outline" nativeButton={false} render={<Link href="/audience/upload" />}>Import customers</Button>} />
              ) : (
                <>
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
                </>
              )}
            </ChartCard>

            <ChartCard
              title="COD history"
              description={`${fmtNum(cod.orders)} COD orders from ${fmtNum(cod.customers)} customers`}
              actions={<ExportButton size="sm" filename="cod-history.csv" rows={() => [['Status', 'Orders'], ['Accepted', cod.accepted], ['Refused', cod.refused]]} />}
            >
              {cod.orders === 0 ? (
                <NoData description="COD orders appear here once orders are synced from Shopify or your OMS." action={<Button variant="outline" nativeButton={false} render={<Link href="/settings/store" />}>Connect Shopify</Button>} />
              ) : (
                <>
                  <DonutChart
                    ariaLabel="COD orders accepted and refused"
                    centerLabel="COD orders"
                    data={[{ name: 'Accepted', value: cod.accepted, color: TEAL }, { name: 'Refused', value: cod.refused, color: RED }]}
                  />
                  <p className="mt-4 border-t pt-3 text-sm text-muted-foreground">Refusal rate <span className="font-medium text-foreground tabular-nums">{fmtPct(cod.refused, cod.orders)}</span></p>
                </>
              )}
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
                  {topCampaigns.length === 0 && (
                    <TableRow><TableCell colSpan={5}><NoData title="No campaigns yet" description="Create and send a campaign to see how it ranks." action={<Button variant="outline" nativeButton={false} render={<Link href="/campaigns" />}>Go to campaigns</Button>} /></TableCell></TableRow>
                  )}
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
                  {topJourneys.length === 0 && (
                    <TableRow><TableCell colSpan={5}><NoData title="No journeys yet" description="Publish a journey to see how it ranks." action={<Button variant="outline" nativeButton={false} render={<Link href="/journeys" />}>Go to journeys</Button>} /></TableCell></TableRow>
                  )}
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
  const [enabled, setEnabled] = useState(false)
  const [day, setDay] = useState('monday')
  const [time, setTime] = useState('09:00')
  const [recipients, setRecipients] = useState('')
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
