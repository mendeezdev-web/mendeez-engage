"use client"

import { useState } from 'react'
import Link from 'next/link'
import { AnimatedBarChart } from '@/components/app/charts'
import { EmptyState } from '@/components/app/empty-state'
import { FilterBar } from '@/components/app/filter-bar'
import { PageHeader } from '@/components/app/page-header'
import { StatCard } from '@/components/app/stat-card'
import { ChannelBadge, channelMeta } from '@/components/app/channel'
import { SimpleSelect } from '@/components/app/simple-select'
import { StatusBadge } from '@/components/app/status-badge'
import { Button } from '@/components/ui/button'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Info } from 'lucide-react'
import { useApiQuery, withQuery } from '@/lib/api-client'
import { fmtNum, fmtRs } from '@/lib/format'
import { channelList, hasValues, rate, sumCounts, toPoints, type Channel, type ChannelReportData, type Counts } from './data'
import { ChartCard, DateRangeFilter, defaultRange, ExportButton, NoData, pct, QueryView, rangeParams, ReportBoundary, ReportSkeleton, rsCompact, toRows, TruncationNote, type Range } from './shared'

type Metric = 'sent' | 'delivered' | 'read' | 'clicked' | 'replied' | 'failed' | 'conversions' | 'revenue'
const metricOptions: { value: Metric; label: string }[] = [
  { value: 'sent', label: 'Sent' },
  { value: 'delivered', label: 'Delivered' },
  { value: 'read', label: 'Opened / read' },
  { value: 'clicked', label: 'Clicked' },
  { value: 'replied', label: 'Replied' },
  { value: 'failed', label: 'Failed' },
  { value: 'conversions', label: 'Converted' },
  { value: 'revenue', label: 'Revenue' },
]

/** Channel series colours by entity, stable when the channel filter changes. */
const channelColor: Record<Channel, string> = { whatsapp: 'var(--chart-1)', sms: 'var(--chart-2)', email: 'var(--chart-3)', push: 'var(--chart-4)', popup: 'var(--chart-5)' }

export default function ChannelReportPage() {
  return (
    <ReportBoundary title="Channel report" description="Sent, delivered, read, clicked, replied and failed per channel">
      <ChannelReport />
    </ReportBoundary>
  )
}

function ChannelReport() {
  const [range, setRange] = useState<Range>(defaultRange)
  const [channel, setChannel] = useState<string>('all')
  const query = useApiQuery<ChannelReportData>(withQuery('/api/admin/reports/channels', rangeParams(range)))

  return (
    <div className="space-y-6">
      <PageHeader
        title="Channel report"
        description={`Sent, delivered, read, clicked, replied and failed per channel · ${range.label}`}
        actions={
          <ExportButton
            filename={`channel-report-${range.key}.csv`}
            rows={() => [
              ['Channel', 'Sent', 'Delivered', 'Read', 'Clicked', 'Replied', 'Failed', 'Converted', 'Revenue'],
              ...(query.data?.channels ?? []).filter((r) => channel === 'all' || r.channel === channel).map((r) => [channelMeta[r.channel].label, r.sent, r.delivered, r.read, r.clicked, r.replied, r.failed, r.conversions, r.revenue]),
            ]}
          />
        }
      />
      <FilterBar>
        <SimpleSelect aria-label="Channel" className="w-40" value={channel} onChange={setChannel} options={[{ value: 'all', label: 'All channels' }, ...channelList.map((c) => ({ value: c, label: channelMeta[c].label }))]} />
        <DateRangeFilter value={range} onChange={setRange} />
      </FilterBar>
      <QueryView query={query} title="the channel report" skeleton={<ReportSkeleton kpis={5} panels={2} />}>
        {(d) => <ChannelBody d={d} channel={channel} />}
      </QueryView>
    </div>
  )
}

const ratio = (n: number, d: number) => rate(n, d)

function ChannelBody({ d, channel }: { d: ChannelReportData; channel: string }) {
  const [metric, setMetric] = useState<Metric>('sent')
  const visible = channel === 'all' ? d.channels : d.channels.filter((r) => r.channel === channel)
  const shown: Channel[] = channel === 'all' ? channelList : [channel as Channel]
  const tot = sumCounts(visible)
  const hasAny = d.channels.some((c) => c.sent > 0 || c.failed > 0 || c.conversions > 0)
  const trend = toPoints(d.daily.map((row) => ({ day: row.day, ...Object.fromEntries(shown.map((c) => [c, row[c][metric]])) } as { day: string } & Record<Channel, number>)), shown)
  const hasTrend = hasValues(trend)
  const metricLabel = metricOptions.find((m) => m.value === metric)!.label
  const campRows = d.campaigns.filter((c) => channel === 'all' || c.channel === channel)

  return (
    <div className="space-y-6">
      <TruncationNote show={d.truncated} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard label="Sent" value={fmtNum(tot.sent)} hint={`${pct(ratio(tot.delivered, tot.sent))} delivered`} />
        <StatCard label="Read" value={fmtNum(tot.read)} hint={`${pct(ratio(tot.read, tot.delivered))} of delivered`} />
        <StatCard label="Clicked" value={fmtNum(tot.clicked)} hint={`${pct(ratio(tot.clicked, tot.delivered))} of delivered`} />
        <StatCard label="Replied" value={fmtNum(tot.replied)} hint={`${pct(ratio(tot.replied, tot.delivered))} of delivered`} />
        <StatCard label="Failed" value={fmtNum(tot.failed)} hint={tot.sent + tot.failed > 0 ? `${pct(ratio(tot.failed, tot.sent + tot.failed))} of attempts` : 'No attempts yet'} />
      </div>

      <Alert>
        <Info />
        <AlertTitle>How these are counted</AlertTitle>
        <AlertDescription>Messages are grouped by the day they were sent, and delivered, read, clicked and replied are what happened to them afterwards. Delivered includes read. Test sends are excluded. Orders count when placed within 7 days of a click or 1 day of a view or read.</AlertDescription>
      </Alert>

      <Tabs defaultValue="channels">
        <TabsList>
          <TabsTrigger value="channels">By channel</TabsTrigger>
          <TabsTrigger value="campaigns">Campaigns</TabsTrigger>
          <TabsTrigger value="journeys">Journeys</TabsTrigger>
        </TabsList>

        <TabsContent value="channels" className="space-y-6">
          <ChartCard title="Channel performance" description="Delivery and engagement, with orders and revenue attributed to each channel">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Channel</TableHead>
                  <TableHead className="text-right">Sent</TableHead>
                  <TableHead className="text-right">Delivered</TableHead>
                  <TableHead className="text-right">Opened / read</TableHead>
                  <TableHead className="text-right">Clicked</TableHead>
                  <TableHead className="text-right">Replied</TableHead>
                  <TableHead className="text-right">Failed</TableHead>
                  <TableHead className="text-right">Converted</TableHead>
                  <TableHead className="text-right">Revenue</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {!hasAny && (
                  <TableRow><TableCell colSpan={9}><NoData title="No messages sent in this range" description="Channel results appear here after your first campaign or journey sends." action={<Button variant="outline" nativeButton={false} render={<Link href="/campaigns" />}>Go to campaigns</Button>} /></TableCell></TableRow>
                )}
                {hasAny && visible.map((r) => (
                  <TableRow key={r.channel}>
                    <TableCell><ChannelBadge channel={r.channel} /></TableCell>
                    <TableCell className="text-right tabular-nums">{fmtNum(r.sent)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtNum(r.delivered)} <span className="text-xs text-muted-foreground">({pct(ratio(r.delivered, r.sent), 0)})</span></TableCell>
                    <TableCell className="text-right tabular-nums">{r.channel === 'sms' ? <span className="text-muted-foreground">{'\u2013'}</span> : <>{fmtNum(r.read)} <span className="text-xs text-muted-foreground">({pct(ratio(r.read, r.delivered), 0)})</span></>}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtNum(r.clicked)} <span className="text-xs text-muted-foreground">({pct(ratio(r.clicked, r.delivered))})</span></TableCell>
                    <TableCell className="text-right tabular-nums">{fmtNum(r.replied)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtNum(r.failed)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtNum(r.conversions)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtRs(r.revenue)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell>Total</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtNum(tot.sent)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtNum(tot.delivered)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtNum(tot.read)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtNum(tot.clicked)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtNum(tot.replied)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtNum(tot.failed)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtNum(tot.conversions)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtRs(tot.revenue)}</TableCell>
                </TableRow>
              </TableFooter>
            </Table>
            <p className="mt-3 text-xs text-muted-foreground">Web pop-up {'"sent"'} counts impressions. Messaging cost is not shown: provider rates are not recorded per message yet.</p>
          </ChartCard>

          <ChartCard
            title={`${metricLabel} over time`}
            description="Split by channel"
            actions={
              <>
                <SimpleSelect aria-label="Metric" className="w-40" value={metric} onChange={(v) => setMetric(v as Metric)} options={metricOptions} />
                <ExportButton size="sm" filename={`channel-trend-${metric}.csv`} rows={() => [['Date', ...shown.map((c) => channelMeta[c].label)], ...trend.map((t) => [t.label, ...shown.map((c) => t[c])])]} />
              </>
            }
          >
            {!hasTrend ? <NoData description="This chart fills in once messages are sent in the selected range." /> : <AnimatedBarChart
              key={`${metric}-${channel}`}
              stacked
              ariaLabel={`${metricLabel} over time, stacked by channel`}
              data={toRows(trend)}
              xKey="label"
              height={280}
              valueFormatter={metric === 'revenue' ? rsCompact : undefined}
              series={shown.map((c) => ({ key: c, label: channelMeta[c].label, color: channelColor[c] }))}
            />}
          </ChartCard>
        </TabsContent>

        <TabsContent value="campaigns">
          <ChartCard
            flush
            title="Campaign results"
            description="Per campaign sent in this range: delivery, engagement, orders and revenue"
            actions={<ExportButton size="xs" filename="campaign-results.csv" rows={() => [['Campaign', 'Channel', 'Status', 'Sent', 'Delivered', 'Read', 'Clicked', 'Replied', 'Failed', 'Conversions', 'Revenue'], ...campRows.map((c) => [c.name, c.channel ?? '', c.status, c.sent, c.delivered, c.read, c.clicked, c.replied, c.failed, c.conversions, c.revenue])]} />}
          >
            <CountsTable
              empty={<EmptyState title="No campaigns sent in this range" description="Choose a longer date range or another channel. Campaigns appear here after they send." action={<Button variant="outline" nativeButton={false} render={<Link href="/campaigns" />}>Go to campaigns</Button>} />}
              rows={campRows.map((c) => ({ key: c.id, name: c.name, href: `/campaigns/${c.id}`, channel: c.channel, status: c.status, c }))}
              first="Campaign"
              withChannel
            />
            {d.moreCampaigns > 0 && <p className="px-4 py-2 text-xs text-muted-foreground">Showing the top 100 by revenue. {fmtNum(d.moreCampaigns)} more not shown.</p>}
          </ChartCard>
        </TabsContent>

        <TabsContent value="journeys">
          <ChartCard
            flush
            title="Journey results"
            description="Messages sent by each journey in this range, with orders and revenue"
            actions={<ExportButton size="sm" filename="journey-results.csv" rows={() => [['Journey', 'Status', 'Sent', 'Delivered', 'Read', 'Clicked', 'Replied', 'Failed', 'Conversions', 'Revenue'], ...d.journeys.map((j) => [j.name, j.status, j.sent, j.delivered, j.read, j.clicked, j.replied, j.failed, j.conversions, j.revenue])]} />}
          >
            <CountsTable
              empty={<NoData title="No journey messages in this range" description="Journeys appear here once they have sent messages." action={<Button variant="outline" nativeButton={false} render={<Link href="/journeys" />}>Go to journeys</Button>} />}
              rows={d.journeys.map((j) => ({ key: j.id, name: j.name, href: `/journeys/${j.id}`, channel: null, status: j.status, c: j }))}
              first="Journey"
            />
            {d.moreJourneys > 0 && <p className="px-4 py-2 text-xs text-muted-foreground">Showing the top 100 by revenue. {fmtNum(d.moreJourneys)} more not shown.</p>}
          </ChartCard>
        </TabsContent>
      </Tabs>
    </div>
  )
}

function CountsTable({ rows, first, empty, withChannel }: { rows: Array<{ key: string; name: string; href: string; channel: Channel | null; status: string; c: Counts }>; first: string; empty: React.ReactNode; withChannel?: boolean }) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{first}</TableHead>
          {withChannel && <TableHead>Channel</TableHead>}
          <TableHead>Status</TableHead>
          <TableHead className="text-right">Sent</TableHead>
          <TableHead className="text-right">Delivered</TableHead>
          <TableHead className="text-right">Clicked</TableHead>
          <TableHead className="text-right">Replied</TableHead>
          <TableHead className="text-right">Failed</TableHead>
          <TableHead className="text-right">Orders</TableHead>
          <TableHead className="text-right">Revenue</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 && <TableRow><TableCell colSpan={withChannel ? 10 : 9}>{empty}</TableCell></TableRow>}
        {rows.map((r) => (
          <TableRow key={r.key}>
            <TableCell><Link href={r.href} className="font-medium underline-offset-4 hover:underline">{r.name}</Link></TableCell>
            {withChannel && <TableCell>{r.channel ? <ChannelBadge channel={r.channel} /> : '\u2013'}</TableCell>}
            <TableCell><StatusBadge status={r.status} /></TableCell>
            <TableCell className="text-right tabular-nums">{fmtNum(r.c.sent)}</TableCell>
            <TableCell className="text-right tabular-nums">{fmtNum(r.c.delivered)}</TableCell>
            <TableCell className="text-right tabular-nums">{fmtNum(r.c.clicked)}</TableCell>
            <TableCell className="text-right tabular-nums">{fmtNum(r.c.replied)}</TableCell>
            <TableCell className="text-right tabular-nums">{fmtNum(r.c.failed)}</TableCell>
            <TableCell className="text-right tabular-nums">{fmtNum(r.c.conversions)}</TableCell>
            <TableCell className="text-right tabular-nums">{fmtRs(r.c.revenue)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
