"use client"

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { Info } from 'lucide-react'
import { AnimatedBarChart } from '@/components/app/charts'
import { EmptyState } from '@/components/app/empty-state'
import { FilterBar } from '@/components/app/filter-bar'
import { PageHeader } from '@/components/app/page-header'
import { StatCard } from '@/components/app/stat-card'
import { ChannelBadge } from '@/components/app/channel'
import { StatusBadge } from '@/components/app/status-badge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { campaigns, fmtNum, fmtRs, journeys } from '@/data/mock'
import type { Channel } from '@/data/types'
import { channelList, channelStats, channelTrend, type ChannelMetric } from './data'
import { ChartCard, DateRangeFilter, defaultRange, ExportButton, pct, ReportBoundary, ReportSkeleton, rsCompact, SampleDataNote, toRows, useReportReady, type Range } from './shared'
import { SimpleSelect } from '@/components/app/simple-select'
import { channelMeta } from '@/components/app/channel'

const metricOptions: { value: ChannelMetric; label: string }[] = [
  { value: 'sent', label: 'Sent' },
  { value: 'delivered', label: 'Delivered' },
  { value: 'opened', label: 'Opened / read' },
  { value: 'clicked', label: 'Clicked' },
  { value: 'converted', label: 'Converted' },
  { value: 'revenue', label: 'Revenue' },
]

const safe = (n: number, d: number) => (d > 0 ? (n / d) * 100 : 0)

export default function ChannelReportPage() {
  return (
    <ReportBoundary title="Channel report" description="Sent, delivered, opened, clicked, converted, revenue and cost per channel">
      <ChannelReport />
    </ReportBoundary>
  )
}

/** Channel series colours by entity, stable when the channel filter changes. */
const channelColor: Record<Channel, string> = { whatsapp: 'var(--chart-1)', sms: 'var(--chart-2)', email: 'var(--chart-3)', push: 'var(--chart-4)', popup: 'var(--chart-5)' }

function ChannelReport() {
  const ready = useReportReady()
  const [range, setRange] = useState<Range>(defaultRange)
  const [channel, setChannel] = useState<string>('all')
  const [metric, setMetric] = useState<ChannelMetric>('sent')
  const d = range.days

  const rows = useMemo(() => channelStats(d), [d])
  const visible = channel === 'all' ? rows : rows.filter((r) => r.channel === channel)
  const trend = useMemo(() => channelTrend(d, metric, range.endAgo), [d, metric, range.endAgo])
  const shown = (channel === 'all' ? channelList : [channel as Channel])

  const tot = visible.reduce(
    (a, r) => ({ sent: a.sent + r.sent, delivered: a.delivered + r.delivered, opened: a.opened + r.opened, clicked: a.clicked + r.clicked, converted: a.converted + r.converted, revenue: a.revenue + r.revenue, cost: a.cost + r.cost }),
    { sent: 0, delivered: 0, opened: 0, clicked: 0, converted: 0, revenue: 0, cost: 0 },
  )

  const campRows = campaigns.filter((c) => channel === 'all' || c.channel === channel)
  const journeyRows = journeys
  const metricLabel = metricOptions.find((m) => m.value === metric)!.label

  return (
    <div className="space-y-6">
      <PageHeader
        title="Channel report"
        description={`Sent, delivered, opened, clicked, converted, revenue and cost per channel · ${range.label}`}
        actions={
          <ExportButton
            filename={`channel-report-${range.key}.csv`}
            rows={() => [
              ['Channel', 'Sent', 'Delivered', 'Opened', 'Clicked', 'Converted', 'Revenue', 'Cost', 'ROAS'],
              ...visible.map((r) => [channelMeta[r.channel].label, r.sent, r.delivered, r.opened, r.clicked, r.converted, r.revenue, r.cost, r.roas.toFixed(1)]),
            ]}
          />
        }
      />
      <FilterBar actions={<SampleDataNote />}>
        <SimpleSelect aria-label="Channel" className="w-40" value={channel} onChange={setChannel} options={[{ value: 'all', label: 'All channels' }, ...channelList.map((c) => ({ value: c, label: channelMeta[c].label }))]} />
        <DateRangeFilter value={range} onChange={setRange} />
      </FilterBar>

      {!ready ? <ReportSkeleton kpis={5} panels={2} /> : <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard label="Sent" value={fmtNum(tot.sent)} hint={`${pct(safe(tot.delivered, tot.sent))} delivered`} />
        <StatCard label="Clicked" value={fmtNum(tot.clicked)} hint={`${pct(safe(tot.clicked, tot.delivered))} of delivered`} />
        <StatCard label="Converted" value={fmtNum(tot.converted)} hint={`${pct(safe(tot.converted, tot.clicked))} of clicks`} />
        <StatCard label="Revenue" value={fmtRs(tot.revenue)} hint={`Cost ${fmtRs(tot.cost)}`} />
        <StatCard label="Return on spend" value={tot.cost > 0 ? `${(tot.revenue / tot.cost).toFixed(1)}x` : 'n/a'} hint="Revenue / messaging cost" />
      </div>

      <Alert>
        <Info />
        <AlertTitle>Attribution window</AlertTitle>
        <AlertDescription>Orders count when placed within 7 days of a click or 1 day of a view or read. Change this per campaign in the Goals step.</AlertDescription>
      </Alert>

      <Tabs defaultValue="channels">
        <TabsList>
          <TabsTrigger value="channels">By channel</TabsTrigger>
          <TabsTrigger value="campaigns">Campaigns</TabsTrigger>
          <TabsTrigger value="journeys">Journeys</TabsTrigger>
        </TabsList>

        <TabsContent value="channels" className="space-y-6">
          <ChartCard title="Channel performance" description="Delivery, engagement, revenue and cost">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Channel</TableHead>
                  <TableHead className="text-right">Sent</TableHead>
                  <TableHead className="text-right">Delivered</TableHead>
                  <TableHead className="text-right">Opened / read</TableHead>
                  <TableHead className="text-right">Clicked</TableHead>
                  <TableHead className="text-right">Converted</TableHead>
                  <TableHead className="text-right">Revenue</TableHead>
                  <TableHead className="text-right">Cost</TableHead>
                  <TableHead className="text-right">ROAS</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map((r) => (
                  <TableRow key={r.channel}>
                    <TableCell><ChannelBadge channel={r.channel} /></TableCell>
                    <TableCell className="text-right tabular-nums">{fmtNum(r.sent)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtNum(r.delivered)} <span className="text-xs text-muted-foreground">({pct(safe(r.delivered, r.sent), 0)})</span></TableCell>
                    <TableCell className="text-right tabular-nums">{r.channel === 'sms' ? <span className="text-muted-foreground">n/a</span> : <>{fmtNum(r.opened)} <span className="text-xs text-muted-foreground">({pct(safe(r.opened, r.delivered), 0)})</span></>}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtNum(r.clicked)} <span className="text-xs text-muted-foreground">({pct(safe(r.clicked, r.delivered))})</span></TableCell>
                    <TableCell className="text-right tabular-nums">{fmtNum(r.converted)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtRs(r.revenue)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtRs(r.cost)}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.cost > 0 ? `${r.roas.toFixed(0)}x` : 'n/a'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell>Total</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtNum(tot.sent)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtNum(tot.delivered)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtNum(tot.opened)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtNum(tot.clicked)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtNum(tot.converted)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtRs(tot.revenue)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtRs(tot.cost)}</TableCell>
                  <TableCell className="text-right tabular-nums">{tot.cost > 0 ? `${(tot.revenue / tot.cost).toFixed(0)}x` : 'n/a'}</TableCell>
                </TableRow>
              </TableFooter>
            </Table>
            <p className="mt-3 text-xs text-muted-foreground">Web pop-up "sent" counts impressions. Cost uses each provider&apos;s rates (WhatsApp Rs 5.20, SMS Rs 1.80 per part, email Rs 0.12 per message).</p>
          </ChartCard>

          <ChartCard
            title={`${metricLabel} over time`}
            description="Split by channel"
            actions={
              <>
                <SimpleSelect aria-label="Metric" className="w-40" value={metric} onChange={(v) => setMetric(v as ChannelMetric)} options={metricOptions} />
                <ExportButton size="sm" filename={`channel-trend-${metric}.csv`} rows={() => [['Date', ...shown.map((c) => channelMeta[c].label)], ...trend.map((t) => [t.label, ...shown.map((c) => t[c])])]} />
              </>
            }
          >
            <AnimatedBarChart
              key={`${metric}-${channel}`}
              stacked
              ariaLabel={`${metricLabel} over time, stacked by channel`}
              data={toRows(trend)}
              xKey="label"
              height={280}
              valueFormatter={metric === 'revenue' ? rsCompact : undefined}
              series={shown.map((c) => ({ key: c, label: channelMeta[c].label, color: channelColor[c] }))}
            />
          </ChartCard>
        </TabsContent>

        <TabsContent value="campaigns">
          <ChartCard
            flush
            title="Campaign results"
            description="Per campaign: delivery, engagement, orders, revenue, cost and return on spend"
            actions={
              <ExportButton
                size="xs"
                filename="campaign-results.csv"
                rows={() => [['Campaign', 'Channel', 'Status', 'Sent', 'Delivered', 'Opened', 'Clicked', 'Conversions', 'Revenue', 'Cost', 'ROAS'], ...campRows.map((c) => [c.name, c.channel, c.status, c.sent, c.delivered, c.opened, c.clicked, c.conversions, c.revenue, c.cost, c.cost > 0 ? (c.revenue / c.cost).toFixed(1) : ''])]}
              />
            }
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Campaign</TableHead>
                  <TableHead>Channel</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Sent</TableHead>
                  <TableHead className="text-right">Delivered</TableHead>
                  <TableHead className="text-right">Clicked</TableHead>
                  <TableHead className="text-right">Orders</TableHead>
                  <TableHead className="text-right">Revenue</TableHead>
                  <TableHead className="text-right">Cost</TableHead>
                  <TableHead className="text-right">ROAS</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {campRows.length === 0 && (
                  <TableRow><TableCell colSpan={10}><EmptyState title="No campaigns on this channel" description="Campaigns sent on this channel appear here. Choose All channels to see every campaign." /></TableCell></TableRow>
                )}
                {campRows.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell><Link href={`/campaigns/${c.id}`} className="font-medium underline-offset-4 hover:underline">{c.name}</Link></TableCell>
                    <TableCell><ChannelBadge channel={c.channel} /></TableCell>
                    <TableCell><StatusBadge status={c.status} /></TableCell>
                    <TableCell className="text-right tabular-nums">{fmtNum(c.sent)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtNum(c.delivered)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtNum(c.clicked)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtNum(c.conversions)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtRs(c.revenue)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtRs(c.cost)}</TableCell>
                    <TableCell className="text-right tabular-nums">{c.cost > 0 ? `${(c.revenue / c.cost).toFixed(0)}x` : 'n/a'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ChartCard>
        </TabsContent>

        <TabsContent value="journeys">
          <ChartCard
            flush
            title="Journey results"
            description="Customers entered, converted and revenue earned"
            actions={<ExportButton size="sm" filename="journey-results.csv" rows={() => [['Journey', 'Status', 'Entered', 'Converted', 'CTR %', 'CVR %', 'Revenue'], ...journeyRows.map((j) => [j.name, j.status, j.entered, j.converted, j.ctr, j.cvr, j.revenue])]} />}
          >
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Journey</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Entered</TableHead>
                  <TableHead className="text-right">Converted</TableHead>
                  <TableHead className="text-right">CTR</TableHead>
                  <TableHead className="text-right">CVR</TableHead>
                  <TableHead className="text-right">Revenue</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {journeyRows.map((j) => (
                  <TableRow key={j.id}>
                    <TableCell><Link href={`/journeys/${j.id}`} className="font-medium underline-offset-4 hover:underline">{j.name}</Link></TableCell>
                    <TableCell><StatusBadge status={j.status} /></TableCell>
                    <TableCell className="text-right tabular-nums">{fmtNum(j.entered)}</TableCell>
                    <TableCell className="text-right tabular-nums">{fmtNum(j.converted)}</TableCell>
                    <TableCell className="text-right tabular-nums">{pct(j.ctr)}</TableCell>
                    <TableCell className="text-right tabular-nums">{pct(j.cvr)}</TableCell>
                    <TableCell className="text-right tabular-nums">{j.revenue > 0 ? fmtRs(j.revenue) : 'Transactional'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ChartCard>
        </TabsContent>
      </Tabs>
      </>}
    </div>
  )
}
