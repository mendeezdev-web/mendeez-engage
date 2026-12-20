"use client"

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { Check, X, Copy, Download, Pause, Pencil, Play } from 'lucide-react'
import { toast } from 'sonner'
import { AnimatedAreaChart, AnimatedBarChart, AnimatedLineChart, DonutChart, FunnelBars } from '@/components/app/charts'
import { ChannelBadge } from '@/components/app/channel'
import { DataBar } from '@/components/app/data-bar'
import { EmptyState } from '@/components/app/empty-state'
import { ErrorState } from '@/components/app/error-state'
import { PageHeader } from '@/components/app/page-header'
import { SectionCard } from '@/components/app/section-card'
import { StatCard } from '@/components/app/stat-card'
import { StatusBadge } from '@/components/app/status-badge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from '@/components/ui/breadcrumb'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { fmtNum, fmtRs, products } from '@/data/mock'
import type { Campaign, Template } from '@/data/types'
import { approveCampaign, RejectCampaignDialog } from './approval'
import { RULE_DEFAULTS, allTemplatesFor, campaignActions, draftStore, fmtPct, fmtSendAt, getSegment, getTemplate, pct, reachFor, seeded, typeMeta, useCampaign, useCustomSegments } from './data'
import { TemplatePreviewBody } from './previews'
import { SimpleSelect } from '@/components/app/simple-select'
import { downloadCsv } from '@/lib/csv'
import { TODAY_ISO } from '@/lib/dates'
import { hashStr } from '@/lib/hash'

/* ------------------------------------------------------------------ data synthesis (deterministic) */

function addDays(dateStr: string, n: number): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + n))
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`
}
function daysBetween(a: string, b: string): number {
  const [y1, m1, d1] = a.split('-').map(Number)
  const [y2, m2, d2] = b.split('-').map(Number)
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000)
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const dayLabel = (s: string) => `${Number(s.slice(8))} ${MONTHS[Number(s.slice(5, 7)) - 1]}`

type DayPoint = {
  date: string
  label: string
  sent: number; delivered: number; opened: number; clicked: number; conversions: number; revenue: number
  ctr: number; cvr: number
}

function buildSeries(c: Campaign): DayPoint[] {
  if (c.sent === 0) return []
  const startStr = c.sendAt && /^\d{4}-\d{2}-\d{2}/.test(c.sendAt) ? c.sendAt.slice(0, 10) : c.createdAt
  let days: number
  let start: string
  if (c.type === 'one-time') {
    start = startStr
    days = Math.max(1, Math.min(14, daysBetween(start, TODAY_ISO) + 1))
  } else {
    days = Math.max(7, Math.min(30, daysBetween(startStr, TODAY_ISO) + 1))
    start = addDays(TODAY_ISO, -(days - 1))
  }
  const rnd = seeded(hashStr(c.id))
  const w = Array.from({ length: days }, (_, i) => (c.type === 'one-time' ? Math.exp(-i * 0.8) : 1 + (i / days) * 0.25) * (0.8 + rnd() * 0.4))
  const wsum = w.reduce((a, b) => a + b, 0)
  const rDeliv = c.sent ? c.delivered / c.sent : 0
  const rOpen = c.sent ? c.opened / c.sent : 0
  const rClick = c.sent ? c.clicked / c.sent : 0
  const rConv = c.sent ? c.conversions / c.sent : 0
  const rRev = c.conversions ? c.revenue / c.conversions : 0
  return w.map((wi, i) => {
    const sent = Math.round((c.sent * wi) / wsum)
    const delivered = Math.round(sent * rDeliv)
    const opened = Math.round(sent * rOpen)
    const clicked = Math.round(sent * rClick)
    const conversions = Math.round(sent * rConv)
    const date = addDays(start, i)
    return {
      date, label: dayLabel(date), sent, delivered, opened, clicked, conversions,
      revenue: Math.round(conversions * rRev),
      ctr: Number(pct(clicked, delivered || sent).toFixed(2)),
      cvr: Number(pct(conversions, delivered || sent).toFixed(2)),
    }
  })
}

const sumOf = (pts: DayPoint[], k: 'sent' | 'delivered' | 'opened' | 'clicked' | 'conversions' | 'revenue') => pts.reduce((a, p) => a + p[k], 0)

const TEMPLATE_BY_CAMPAIGN: Record<string, string> = { cm1: 'tp2', cm2: 'tp4', cm3: 'tp6', cm4: 'tp5', cm5: 'tp14' }

function templateForCampaign(c: Campaign): Template | undefined {
  return getTemplate(TEMPLATE_BY_CAMPAIGN[c.id] ?? '') ?? allTemplatesFor(c.channel)[0]
}

const CATEGORY_WEIGHTS = [['Kurta', 0.38], ['Shawls', 0.24], ['Trousers', 0.22], ['Shirts', 0.16]] as const

/* ------------------------------------------------------------------ page */

function ReportSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading report" className="space-y-6">
      <div className="space-y-2"><Skeleton className="h-6 w-64" /><Skeleton className="h-4 w-96 max-w-full" /></div>
      <Skeleton className="h-16 w-full" />
      <div className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3">
        {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-20" />)}
      </div>
      <div className="grid gap-6 lg:grid-cols-2"><Skeleton className="h-80" /><Skeleton className="h-80" /></div>
    </div>
  )
}

export default function CampaignReportPage() {
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const campaign = useCampaign(params.id)
  const customSegments = useCustomSegments()
  const [range, setRange] = useState('all')
  const [mounted, setMounted] = useState(false)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [rejecting, setRejecting] = useState(false)

  useEffect(() => { setMounted(true) }, [])

  const series = useMemo(() => (campaign ? buildSeries(campaign) : []), [campaign])
  const windowed = useMemo(() => {
    if (range === 'all') return series
    return series.slice(-Number(range))
  }, [series, range])

  if (!mounted) return <ReportSkeleton />

  if (!campaign) {
    return (
      <>
        <PageHeader title="Campaign not found" actions={<Button variant="outline" nativeButton={false} render={<Link href="/campaigns" />}>Back to campaigns</Button>} />
        <SectionCard>
          <ErrorState
            title="This campaign could not be found"
            description={`No campaign has the id "${params.id}". It may have been deleted, or the link is out of date.`}
            action={<Button nativeButton={false} render={<Link href="/campaigns" />}>Open the campaign list</Button>}
          />
        </SectionCard>
      </>
    )
  }

  const c = campaign
  const segment = getSegment(c.segmentId, customSegments)
  const template = templateForCampaign(c)
  const started = c.sent > 0
  const isAll = range === 'all'
  const cut = (k: 'sent' | 'delivered' | 'opened' | 'clicked' | 'conversions' | 'revenue') => (isAll ? c[k] : sumOf(windowed, k))
  const sent = cut('sent')
  const delivered = cut('delivered')
  const opened = cut('opened')
  const clicked = cut('clicked')
  const conversions = cut('conversions')
  const revenue = cut('revenue')
  const audience = c.audience || reachFor(segment, c.channel)
  const base = delivered || sent
  const drop = (from: number, to: number, label: string) => (from > to ? `−${fmtNum(from - to)} ${label}` : undefined)

  type Step = { label: string; value: string; hint?: string }
  const steps: Step[] = []
  const popup = c.channel === 'popup'
  steps.push({ label: popup ? 'Visitors targeted' : 'Segment size', value: fmtNum(audience) })
  steps.push({ label: popup ? 'Impressions' : 'Sent', value: fmtNum(sent), hint: isAll ? drop(audience, sent, 'not sent') ?? (sent > audience ? 'across all runs' : undefined) : undefined })
  if (!popup) steps.push({ label: 'Delivered', value: fmtNum(delivered), hint: drop(sent, delivered, 'not delivered') })
  if (!popup) steps.push({ label: 'Failed', value: fmtNum(Math.max(0, sent - delivered)), hint: sent > 0 ? fmtPct(pct(Math.max(0, sent - delivered), sent)) + ' of sent' : undefined })
  if (c.channel === 'email' || c.channel === 'whatsapp') steps.push({ label: c.channel === 'whatsapp' ? 'Read' : 'Opened', value: fmtNum(opened), hint: drop(delivered, opened, c.channel === 'whatsapp' ? 'not read' : 'not opened') })
  if (c.channel === 'whatsapp') steps.push({ label: 'Replied', value: fmtNum(Math.round(clicked * 0.18)), hint: 'Sample data' })
  if (c.channel === 'push') steps.push({ label: 'Closed', value: fmtNum(Math.round(base * 0.12)), hint: 'Sample data' })
  if (popup) steps.push({ label: 'Closes', value: fmtNum(Math.round(base * 0.52)), hint: 'Sample data' })
  const prev = c.channel === 'email' || c.channel === 'whatsapp' ? opened : base
  steps.push({ label: 'Clicked', value: fmtNum(clicked), hint: drop(prev, clicked, 'not clicked') })
  steps.push({ label: 'CTR', value: fmtPct(pct(clicked, base)) })
  steps.push({ label: popup ? 'Sign-ups' : 'Conversions', value: fmtNum(conversions), hint: drop(clicked, conversions, popup ? 'no sign-up' : 'did not convert') })
  if (popup) steps.push({ label: 'Sign-up rate', value: fmtPct(pct(conversions, base)) })
  steps.push({ label: 'Revenue', value: fmtRs(revenue), hint: conversions ? `${fmtRs(Math.round(revenue / conversions))} per ${popup ? 'sign-up' : 'order'}` : undefined })

  const chartData = windowed
  const cats = CATEGORY_WEIGHTS.map(([name, wgt]) => ({ name, value: Math.round(conversions * wgt) }))
  const productRows = products.map((p, i) => ({ name: p.title, orders: Math.round(conversions * [0.34, 0.24, 0.26, 0.16][i]) }))
  const timeSeries = [
    { key: 'sent', label: 'Sent' },
    { key: 'delivered', label: 'Delivered' },
    ...(c.channel === 'sms' ? [] : [{ key: 'opened', label: popup ? 'Impressions' : c.channel === 'whatsapp' ? 'Read' : 'Opened' }]),
    { key: 'clicked', label: 'Clicks' },
    { key: 'conversions', label: popup ? 'Sign-ups' : 'Conversions' },
  ]
  const funnel = [
    { label: popup ? 'Impressions' : 'Sent', value: sent },
    ...(popup ? [] : [{ label: 'Delivered', value: delivered }]),
    ...(c.channel === 'email' || c.channel === 'whatsapp' ? [{ label: c.channel === 'whatsapp' ? 'Read' : 'Opened', value: opened }] : []),
    { label: 'Clicked', value: clicked },
    { label: popup ? 'Sign-ups' : 'Conversions', value: conversions },
  ]
  const dropOffs = funnel.slice(1).map((f, i) => {
    const lost = Math.max(0, funnel[i].value - f.value)
    return { from: funnel[i].label, to: f.label, lost, share: pct(lost, funnel[i].value) }
  })

  const snap = draftStore.get(c.id)
  const setup = {
    smartSend: snap ? snap.draft.segment.smartSend : true,
    goal: snap ? snap.draft.goals.goals.map((g) => g.event + (g.props.length ? ` (${g.props.map((p) => `${p.name} ${p.op} ${p.value}`).join(', ')})` : ' (any value)')).join(', ') : 'Complete Order (any value)',
    viewDays: snap?.draft.goals.viewDays ?? 1,
    clickDays: snap?.draft.goals.clickDays ?? 7,
    timeZone: snap?.draft.schedule.timeZone ?? 'Asia/Karachi',
    frequencyCap: snap?.draft.schedule.frequencyCap ?? true,
    dnd: snap?.draft.schedule.dnd ?? true,
  }
  const canPause = c.status === 'active' || c.status === 'scheduled'
  const sendingNow = c.status === 'active'

  function download() {
    const rows = [
      ['Campaign', c.name], ['Channel', c.channel], ['Type', typeMeta[c.type].label], ['Status', c.status], [],
      ['Date', 'Sent', 'Delivered', 'Opened', 'Clicked', 'Conversions', 'Revenue'],
      ...chartData.map((d) => [d.date, d.sent, d.delivered, d.opened, d.clicked, d.conversions, d.revenue]),
    ]
    downloadCsv(`${c.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-report.csv`, rows)
    toast.success('Report downloaded')
  }

  return (
    <>
      <Breadcrumb className="mb-3">
        <BreadcrumbList>
          <BreadcrumbItem><BreadcrumbLink render={<Link href="/campaigns" />}>Campaigns</BreadcrumbLink></BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem><BreadcrumbPage>{c.name}</BreadcrumbPage></BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
      <PageHeader
        title={c.name}
        description={`${typeMeta[c.type].label} campaign, created by ${c.createdBy} on ${c.createdAt}`}
        actions={
          <>
            <SimpleSelect
              aria-label="Report period"
              className="w-44"
              value={range}
              onChange={setRange}
              options={[{ value: 'all', label: 'Entire campaign' }, { value: '14', label: 'Last 14 days' }, { value: '7', label: 'Last 7 days' }, { value: '3', label: 'Last 3 days' }]}
            />
            <Button variant="outline" onClick={download} disabled={!started}><Download /> Download CSV</Button>
            <Button nativeButton={false} render={<Link href={`/campaigns/new/${c.channel}?edit=${c.id}`} />}><Pencil /> Edit campaign</Button>
          </>
        }
      />

      <SectionCard className="mb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <StatusBadge status={c.status} />
            <ChannelBadge channel={c.channel} />
            <span className="text-sm text-muted-foreground">{c.sendAt ? fmtSendAt(c.sendAt) : c.type === 'event' ? 'Sends when customers do the trigger event' : 'Not scheduled'}</span>
            {sendingNow && c.type !== 'event' && (
              <div className="w-48">
                <DataBar className="w-full" label="Share of audience sent" value={pct(c.sent, Math.max(c.audience, c.sent))} />
                <p className="mt-1 text-xs text-muted-foreground tabular-nums">{fmtNum(c.sent)} sent so far</p>
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {c.status === 'pending-approval' && (
              <>
                <Button onClick={() => approveCampaign(c)}><Check /> Approve</Button>
                <Button variant="outline" onClick={() => setRejecting(true)}><X /> Reject</Button>
              </>
            )}
            {canPause && <Button variant="outline" onClick={() => { campaignActions.setStatus(c.id, 'paused'); toast.success('Campaign paused. Queued messages will wait until you resume.') }}><Pause /> Pause</Button>}
            {c.status === 'paused' && <Button variant="outline" onClick={() => { campaignActions.resume(c.id); toast.success('Campaign resumed') }}><Play /> Resume</Button>}
            {(canPause || c.status === 'paused') && <Button variant="destructive" onClick={() => setConfirmCancel(true)}>Cancel sending</Button>}
            <Button variant="outline" onClick={() => { const copy = campaignActions.duplicate(c.id); toast.success(`Duplicated as "${copy?.name}" (draft)`); if (copy) router.push('/campaigns') }}><Copy /> Duplicate</Button>
          </div>
        </div>
      </SectionCard>

      {!started && (
        <Alert className="mb-6">
          <AlertTitle>No results yet</AlertTitle>
          <AlertDescription>This campaign has not sent any messages. Numbers and charts appear after the first send.</AlertDescription>
        </Alert>
      )}

      <div className="mb-6 grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3">
        {steps.map((s) => (
          <StatCard key={s.label} label={s.label} value={s.value} hint={s.hint} />
        ))}
      </div>

      <div className="mb-6 grid gap-6 lg:grid-cols-2">
        <SectionCard title="Messages over time" description={`Sent, delivered, ${c.channel === 'sms' ? '' : popup ? 'impressions, ' : 'opened, '}clicks and ${popup ? 'sign-ups' : 'conversions'} per day.`}>
          {chartData.length === 0 ? <EmptyState title="No daily data yet" description="Daily results appear after the first send." /> : (
            <AnimatedAreaChart key={range} data={chartData} xKey="label" series={timeSeries} ariaLabel={`Daily messages for ${c.name}`} height={256} />
          )}
        </SectionCard>
        <SectionCard title="Click-through and conversion rate" description="Per day, as a share of delivered messages.">
          {chartData.length === 0 ? <EmptyState title="No daily data yet" description="Rates appear after the first send." /> : (
            <AnimatedLineChart
              key={range}
              data={chartData}
              xKey="label"
              series={[{ key: 'ctr', label: 'Click-through rate' }, { key: 'cvr', label: 'Conversion rate' }]}
              ariaLabel={`Daily click-through and conversion rate for ${c.name}`}
              height={256}
              valueFormatter={(v) => `${Number(v.toFixed(1))}%`}
            />
          )}
        </SectionCard>
      </div>

      <SectionCard className="mb-6" title="Funnel" description="How many customers made it through each step, and where they dropped off.">
        {!started || sent === 0 ? <EmptyState title="No funnel yet" description="The funnel appears after the first send." /> : (
          <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
            <FunnelBars key={range} steps={funnel} ariaLabel={`Funnel for ${c.name}`} valueFormatter={fmtNum} />
            <dl className="divide-y text-sm">
              {dropOffs.map((d) => (
                <div key={d.to} className="flex items-baseline justify-between gap-3 py-2 first:pt-0">
                  <dt className="text-muted-foreground">{d.from} to {d.to.toLowerCase()}</dt>
                  <dd className="tabular-nums">−{fmtNum(d.lost)} <span className="text-muted-foreground">({fmtPct(d.share)})</span></dd>
                </div>
              ))}
            </dl>
          </div>
        )}
      </SectionCard>

      <div className="mb-6 grid gap-6 lg:grid-cols-2">
        <SectionCard title="Conversions by category" description={`Estimated split of ${fmtNum(conversions)} ${popup ? 'sign-ups' : 'conversions'} in this period.`}>
          {conversions === 0 ? <EmptyState title="No conversions yet" description="Categories appear once customers convert." /> : (
            <DonutChart key={range} data={cats} ariaLabel={`${popup ? 'Sign-ups' : 'Conversions'} by product category`} centerLabel={popup ? 'Sign-ups' : 'Conversions'} valueFormatter={fmtNum} />
          )}
        </SectionCard>
        <SectionCard title="Conversions by product" description="Estimated split of the orders this campaign brought in.">
          {conversions === 0 ? <EmptyState title="No orders yet" description="Products appear once customers order." /> : (
            <AnimatedBarChart
              key={range}
              horizontal
              data={productRows}
              xKey="name"
              series={[{ key: 'orders', label: 'Orders' }]}
              ariaLabel="Orders by product"
              height={256}
              legend={false}
              valueFormatter={fmtNum}
              xFormatter={(v) => (String(v).length > 24 ? `${String(v).slice(0, 23)}…` : String(v))}
            />
          )}
        </SectionCard>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard title="Campaign setup summary" description={snap ? undefined : 'Settings were not stored for this campaign, so the defaults are shown.'}>
          <dl className="text-sm">
            {([
              ['Segment', segment ? <span key="s"><span className="font-medium">{segment.name}</span> · <span className="tabular-nums">{fmtNum(segment.size)}</span> customers<span className="mt-1 flex flex-wrap gap-1">{segment.rules.map((r) => <Badge key={r} variant="outline">{r}</Badge>)}</span></span> : 'Unknown segment'],
              ['Smart Send', setup.smartSend ? 'On: skips customers who recently received a message from us' : 'Off'],
              ['Goal', setup.goal],
              ['Attribution window', `${setup.viewDays} day${setup.viewDays === 1 ? '' : 's'} after view · ${setup.clickDays} day${setup.clickDays === 1 ? '' : 's'} after click`],
              ['How revenue is counted', 'Order total of each Complete Order event inside the attribution window'],
              ['Schedule', c.sendAt ? fmtSendAt(c.sendAt) : c.type === 'event' ? 'Sent when the customer does the trigger event' : 'Not scheduled'],
              ['Time zone', setup.timeZone],
              ['Frequency cap', setup.frequencyCap ? `On: ${RULE_DEFAULTS.capPerWeek} per week, ${RULE_DEFAULTS.capPerDay} per day` : 'Off'],
              ['Do-not-disturb', setup.dnd ? `On: ${RULE_DEFAULTS.quietFrom} to ${RULE_DEFAULTS.quietTo}` : 'Off'],
              ['Cost', c.cost ? `${fmtRs(c.cost)}${c.revenue ? ` · return on spend ${(c.revenue / c.cost).toFixed(1)}x` : ''}` : 'Free channel'],
            ] as [string, React.ReactNode][]).map(([k, v]) => (
              <div key={k} className="grid grid-cols-[150px_1fr] gap-3 border-b py-2 first:pt-0 last:border-0 last:pb-0">
                <dt className="text-muted-foreground">{k}</dt><dd className="min-w-0 break-words">{v}</dd>
              </div>
            ))}
          </dl>
        </SectionCard>
        <SectionCard title="Message preview" description="The message as customers saw it.">
          {template ? <TemplatePreviewBody template={template} channel={c.channel} /> : <p className="text-sm text-muted-foreground">No template is linked to this campaign.</p>}
        </SectionCard>
      </div>

      <RejectCampaignDialog campaign={rejecting ? c : null} onClose={() => setRejecting(false)} />

      <Dialog open={confirmCancel} onOpenChange={setConfirmCancel}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel this campaign?</DialogTitle>
            <DialogDescription>Messages not yet sent will be dropped. Messages already sent are not recalled. The campaign goes back to draft so you can edit and publish it again.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmCancel(false)}>Keep sending</Button>
            <Button variant="destructive" onClick={() => { campaignActions.setStatus(c.id, 'draft'); setConfirmCancel(false); toast.success('Campaign cancelled and moved to draft') }}>Cancel campaign</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
