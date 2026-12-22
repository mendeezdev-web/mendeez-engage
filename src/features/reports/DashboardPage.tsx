"use client"

import { useState } from 'react'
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
import { useApiQuery, withQuery } from '@/lib/api-client'
import { fmtNum, fmtPct, fmtRs } from '@/lib/format'
import { cumulative, hasValues, toPoints, type DashboardData } from './data'
import { isEmail } from '@/features/audience/lib'
import { ChartCard, ChartLabel, DateRangeFilter, defaultRange, ExportButton, NoData, pct, QueryView, rangeParams, ReportBoundary, ReportSkeleton, rsCompact, toRows, TruncationNote, type Range } from './shared'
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
  const query = useApiQuery<DashboardData>(withQuery('/api/admin/reports/dashboard', rangeParams(range)))

  const exportAll = () => {
    const d = query.data
    if (!d) return
    downloadCsv(`dashboard-${range.key}.csv`, [
      ['Date', 'Platform revenue', 'Conversions', 'Messages sent'],
      ...d.series.map((r) => [r.day, r.revenue, r.conversions, r.messagesSent]),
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
            <Button onClick={exportAll} disabled={!query.data}>Export CSV</Button>
          </>
        }
      />
      <FilterBar>
        <DateRangeFilter value={range} onChange={setRange} />
      </FilterBar>

      <QueryView query={query} title="the dashboard" skeleton={<ReportSkeleton kpis={5} panels={4} />}>
        {(d) => <DashboardBody d={d} />}
      </QueryView>
    </div>
  )
}

const COD_LABELS: Array<[keyof DashboardData['cod'], string, string]> = [
  ['confirmed', 'Confirmed', TEAL],
  ['unconfirmed', 'Unconfirmed', 'var(--chart-2)'],
  ['addressChanged', 'Address change requested', 'var(--chart-5)'],
  ['cancelled', 'Cancelled', RED],
]

function DashboardBody({ d }: { d: DashboardData }) {
  const rev = toPoints(d.series, ['revenue', 'conversions'])
  const totals = cumulative(d.audience.totalBeforeRange, d.audience.growth.map((x) => x.added))
  const growth = toPoints(d.audience.growth.map((g, i) => ({ ...g, total: totals[i] })), ['added'], ['total'])
  const hasRevenue = hasValues(rev)
  const hasChannels = d.channels.some((c) => c.sent > 0 || c.revenue > 0)
  const hasGrowth = d.audience.newProfiles > 0
  const hasLifecycle = d.audience.lifecycle.some((l) => l.count > 0)
  const consent = d.audience.consent.map((o) => ({ ...o, label: channelMeta[o.channel].label, optInRate: d.audience.total > 0 ? (o.optedIn / d.audience.total) * 100 : NaN }))
  const hasOpt = consent.some((o) => o.optedIn > 0 || o.optInsInRange > 0 || o.optOutsInRange > 0)
  const codData = COD_LABELS.map(([k, name, color]) => ({ name, value: d.cod[k], color })).filter((x) => x.value > 0)
  const confirmedRate = d.cod.orders > 0 ? fmtPct(d.cod.confirmed, d.cod.orders) : '\u2013'
  const perOrder = d.totals.conversions > 0 ? fmtRs(Math.round(d.totals.revenue / d.totals.conversions)) : '\u2013'

  return (
    <div className="space-y-6">
      <TruncationNote show={d.truncated} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard label="Revenue from platform" value={fmtRs(d.totals.revenue)} hint="Attributed to campaigns" sparkline={hasRevenue ? rev.map((r) => Number(r.revenue)) : undefined} />
        <StatCard label="Conversions" value={fmtNum(d.totals.conversions)} hint={`${perOrder} per order`} sparkline={hasRevenue ? rev.map((r) => Number(r.conversions)) : undefined} />
        <StatCard label="Messages sent" value={fmtNum(d.totals.messagesSent)} hint="Test sends excluded" />
        <StatCard label="Share of online revenue" value={d.totals.platformSharePct === null ? '\u2013' : `${d.totals.platformSharePct}%`} hint={d.totals.platformSharePct === null ? 'No online orders in this range' : `of ${fmtRs(d.totals.onlineRevenue)} online`} />
        <StatCard label="New profiles" value={fmtNum(d.audience.newProfiles)} hint={`${fmtNum(d.audience.total)} total`} sparkline={hasGrowth ? growth.map((g) => Number(g.added)) : undefined} />
      </div>

      <ChartCard
        title="Revenue and conversions"
        description="Attributed to campaigns and journeys"
        actions={<ExportButton size="sm" filename="revenue-conversions.csv" rows={() => [['Date', 'Revenue', 'Conversions'], ...d.series.map((r) => [r.day, r.revenue, r.conversions])]} />}
      >
        {!hasRevenue ? (
          <NoData description="Revenue and conversions appear here once a campaign or journey has orders attributed to it." action={<Button variant="outline" nativeButton={false} render={<Link href="/campaigns" />}>Go to campaigns</Button>} />
        ) : (
          <>
            <ChartLabel>Revenue (Rs)</ChartLabel>
            <AnimatedAreaChart ariaLabel="Revenue attributed to campaigns and journeys over time" data={toRows(rev)} xKey="label" height={200} valueFormatter={rsCompact} series={[{ key: 'revenue', label: 'Revenue', color: BLUE }]} />
            <div className="mt-4 border-t pt-3">
              <ChartLabel>Conversions</ChartLabel>
              <AnimatedLineChart ariaLabel="Conversions attributed to campaigns and journeys over time" data={toRows(rev)} xKey="label" height={120} series={[{ key: 'conversions', label: 'Conversions', color: TEAL }]} />
            </div>
          </>
        )}
      </ChartCard>

      <ChartCard
        title="Results by channel"
        description="Sent, delivered, clicked, conversions and revenue"
        actions={
          <>
            <Link href="/reports/channels" className="text-sm text-primary underline-offset-4 hover:underline">Full channel report</Link>
            <ExportButton size="sm" filename="results-by-channel.csv" rows={() => [['Channel', 'Sent', 'Delivered', 'Clicked', 'Conversions', 'Revenue'], ...d.channels.map((c) => [channelMeta[c.channel].label, c.sent, c.delivered, c.clicked, c.conversions, c.revenue])]} />
          </>
        }
      >
        {!hasChannels ? (
          <NoData description="Send a campaign and its results show up here by channel." action={<Button variant="outline" nativeButton={false} render={<Link href="/campaigns" />}>Go to campaigns</Button>} />
        ) : (
          <div className="grid gap-6 lg:grid-cols-[1fr_1.3fr]">
            <AnimatedBarChart horizontal ariaLabel="Revenue by channel" data={d.channels.map((c) => ({ name: channelMeta[c.channel].label, revenue: c.revenue }))} xKey="name" height={240} valueFormatter={rsCompact} series={[{ key: 'revenue', label: 'Revenue', color: BLUE }]} />
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Channel</TableHead>
                  <TableHead className="text-right">Sent</TableHead>
                  <TableHead className="text-right">Delivered</TableHead>
                  <TableHead className="text-right">Clicked</TableHead>
                  <TableHead className="text-right">Conv.</TableHead>
                  <TableHead className="text-right">Revenue</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {d.channels.map((c) => (
                  <TableRow key={c.channel}>
                    <TableCell><ChannelBadge channel={c.channel} /></TableCell>
                    <TableCell className="text-right">{fmtNum(c.sent)}</TableCell>
                    <TableCell className="text-right">{fmtNum(c.delivered)}</TableCell>
                    <TableCell className="text-right">{fmtNum(c.clicked)}</TableCell>
                    <TableCell className="text-right">{fmtNum(c.conversions)}</TableCell>
                    <TableCell className="text-right">{fmtRs(c.revenue)}</TableCell>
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
          actions={<ExportButton size="sm" filename="lifecycle-stages.csv" rows={() => [['Stage', 'Customers'], ...d.audience.lifecycle.map((l) => [l.key, l.count])]} />}
        >
          {!hasLifecycle ? (
            <NoData description="Customers appear here once you import a CSV or connect Shopify." action={<Button variant="outline" nativeButton={false} render={<Link href="/audience/upload" />}>Import customers</Button>} />
          ) : (
            <AnimatedBarChart horizontal ariaLabel="Customers in each lifecycle stage" data={d.audience.lifecycle.map((l) => ({ name: { new: 'New', active: 'Active', 'at-risk': 'At risk', lapsed: 'Lapsed' }[l.key], count: l.count }))} xKey="name" height={220} series={[{ key: 'count', label: 'Customers', color: BLUE }]} />
          )}
        </ChartCard>

        <ChartCard
          title="Audience growth"
          description="Total customer profiles and new profiles added"
          actions={<ExportButton size="sm" filename="audience-growth.csv" rows={() => [['Date', 'New profiles', 'Total profiles'], ...d.audience.growth.map((g, i) => [g.day, g.added, totals[i]])]} />}
        >
          {!hasGrowth ? (
            <NoData description="Profile growth appears here once customers are imported or synced in this range." action={<Button variant="outline" nativeButton={false} render={<Link href="/audience/upload" />}>Import customers</Button>} />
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
          actions={<ExportButton size="sm" filename="opt-in-out.csv" rows={() => [['Channel', 'Opted-in base', 'Opt-in rate %', 'New opt-ins', 'Opt-outs'], ...consent.map((o) => [o.label, o.optedIn, Number.isFinite(o.optInRate) ? o.optInRate.toFixed(1) : '', o.optInsInRange, o.optOutsInRange])]} />}
        >
          {!hasOpt ? (
            <NoData description="Consent is recorded per customer. Import customers with their consent to see it here." action={<Button variant="outline" nativeButton={false} render={<Link href="/audience/upload" />}>Import customers</Button>} />
          ) : (
            <>
              <AnimatedBarChart ariaLabel="New opt-ins and opt-outs by channel" data={consent.map((o) => ({ label: o.label, optIns: o.optInsInRange, optOuts: o.optOutsInRange }))} xKey="label" height={200} series={[{ key: 'optIns', label: 'New opt-ins', color: TEAL }, { key: 'optOuts', label: 'Opt-outs', color: RED }]} />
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
                  {consent.map((o) => (
                    <TableRow key={o.channel}>
                      <TableCell>{o.label}</TableCell>
                      <TableCell className="text-right">{fmtNum(o.optedIn)}</TableCell>
                      <TableCell className="text-right">{pct(o.optInRate)}</TableCell>
                      <TableCell className="text-right">+{fmtNum(o.optInsInRange)}</TableCell>
                      <TableCell className="text-right">-{fmtNum(o.optOutsInRange)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </>
          )}
        </ChartCard>

        <ChartCard
          title="COD confirmation"
          description={`${fmtNum(d.cod.orders)} COD orders placed in this range`}
          actions={<ExportButton size="sm" filename="cod-confirmation.csv" rows={() => [['Status', 'Orders'], ...COD_LABELS.map(([k, name]) => [name, d.cod[k]])]} />}
        >
          {d.cod.orders === 0 ? (
            <NoData description="COD orders appear here once orders are synced from Shopify or your OMS." action={<Button variant="outline" nativeButton={false} render={<Link href="/settings/store" />}>Connect Shopify</Button>} />
          ) : (
            <>
              <DonutChart ariaLabel="COD orders by confirmation status" centerLabel="COD orders" data={codData} />
              <p className="mt-4 border-t pt-3 text-sm text-muted-foreground">Confirmed <span className="font-medium text-foreground tabular-nums">{confirmedRate}</span></p>
            </>
          )}
        </ChartCard>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <ChartCard
          flush
          title="Top campaigns"
          description="Ranked by revenue earned in this range"
          actions={<ExportButton size="sm" filename="top-campaigns.csv" rows={() => [['Campaign', 'Channel', 'Sent', 'Conversions', 'Revenue'], ...d.topCampaigns.map((c) => [c.name, c.channel ?? '', c.sent, c.conversions, c.revenue])]} />}
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Campaign</TableHead>
                <TableHead>Channel</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Sent</TableHead>
                <TableHead className="text-right">Revenue</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {d.topCampaigns.length === 0 && (
                <TableRow><TableCell colSpan={5}><NoData title="No campaigns sent in this range" description="Send a campaign to see how it ranks." action={<Button variant="outline" nativeButton={false} render={<Link href="/campaigns" />}>Go to campaigns</Button>} /></TableCell></TableRow>
              )}
              {d.topCampaigns.map((c) => (
                <TableRow key={c.id}>
                  <TableCell><Link href={`/campaigns/${c.id}`} className="font-medium underline-offset-4 hover:underline">{c.name}</Link></TableCell>
                  <TableCell>{c.channel ? <ChannelBadge channel={c.channel} /> : '\u2013'}</TableCell>
                  <TableCell><StatusBadge status={c.status} /></TableCell>
                  <TableCell className="text-right">{fmtNum(c.sent)}</TableCell>
                  <TableCell className="text-right">{fmtRs(c.revenue)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </ChartCard>

        <ChartCard
          flush
          title="Top journeys"
          description="Ranked by revenue earned in this range"
          actions={<ExportButton size="sm" filename="top-journeys.csv" rows={() => [['Journey', 'Sent', 'Conversions', 'Revenue'], ...d.topJourneys.map((j) => [j.name, j.sent, j.conversions, j.revenue])]} />}
        >
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Journey</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Sent</TableHead>
                <TableHead className="text-right">Conversions</TableHead>
                <TableHead className="text-right">Revenue</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {d.topJourneys.length === 0 && (
                <TableRow><TableCell colSpan={5}><NoData title="No journey messages in this range" description="Publish a journey to see how it ranks." action={<Button variant="outline" nativeButton={false} render={<Link href="/journeys" />}>Go to journeys</Button>} /></TableCell></TableRow>
              )}
              {d.topJourneys.map((j) => (
                <TableRow key={j.id}>
                  <TableCell><Link href={`/journeys/${j.id}`} className="font-medium underline-offset-4 hover:underline">{j.name}</Link></TableCell>
                  <TableCell><StatusBadge status={j.status} /></TableCell>
                  <TableCell className="text-right">{fmtNum(j.sent)}</TableCell>
                  <TableCell className="text-right">{fmtNum(j.conversions)}</TableCell>
                  <TableCell className="text-right">{j.revenue > 0 ? fmtRs(j.revenue) : '\u2013'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </ChartCard>
      </div>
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
