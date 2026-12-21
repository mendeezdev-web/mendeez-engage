"use client"

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { Check, X, Copy, Download, Pause, Pencil, Play } from 'lucide-react'
import { toast } from 'sonner'
import { AnimatedAreaChart, AnimatedLineChart, FunnelBars } from '@/components/app/charts'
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
import { fmtNum, fmtRs } from '@/lib/format'
import type { Campaign, Template } from '@/data/types'
import { approveCampaign, RejectCampaignDialog } from './approval'
import { RULE_DEFAULTS, allTemplatesFor, campaignActions, draftStore, fmtPct, fmtRate, fmtSendAt, getSegment, pct, reachFor, typeMeta, useCampaign, useCustomSegments } from './data'
import { TemplatePreviewBody } from './previews'
import { downloadCsv } from '@/lib/csv'

/* ------------------------------------------------------------------ report data */

type DayPoint = {
  date: string
  label: string
  sent: number; delivered: number; opened: number; clicked: number; conversions: number; revenue: number
  ctr: number; cvr: number
}

/** Per-day results come from message events, which are not connected yet, so there are no daily points. */
function buildSeries(_c: Campaign): DayPoint[] {
  return []
}

function templateForCampaign(c: Campaign): Template | undefined {
  return allTemplatesFor(c.channel)[0]
}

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
  const [mounted, setMounted] = useState(false)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [rejecting, setRejecting] = useState(false)

  useEffect(() => { setMounted(true) }, [])

  const chartData = buildSeries(campaign ?? ({} as Campaign))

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
  const sent = c.sent
  const delivered = c.delivered
  const opened = c.opened
  const clicked = c.clicked
  const conversions = c.conversions
  const revenue = c.revenue
  const audience = c.audience || reachFor(segment, c.channel)
  const base = delivered || sent
  const drop = (from: number, to: number, label: string) => (from > to ? `−${fmtNum(from - to)} ${label}` : undefined)

  type Step = { label: string; value: string; hint?: string }
  const steps: Step[] = []
  const popup = c.channel === 'popup'
  steps.push({ label: popup ? 'Visitors targeted' : 'Segment size', value: fmtNum(audience) })
  steps.push({ label: popup ? 'Impressions' : 'Sent', value: fmtNum(sent), hint: drop(audience, sent, 'not sent') ?? (sent > audience ? 'across all runs' : undefined) })
  if (!popup) steps.push({ label: 'Delivered', value: fmtNum(delivered), hint: drop(sent, delivered, 'not delivered') })
  if (!popup) steps.push({ label: 'Failed', value: fmtNum(Math.max(0, sent - delivered)), hint: sent > 0 ? fmtPct(pct(Math.max(0, sent - delivered), sent)) + ' of sent' : undefined })
  if (c.channel === 'email' || c.channel === 'whatsapp') steps.push({ label: c.channel === 'whatsapp' ? 'Read' : 'Opened', value: fmtNum(opened), hint: drop(delivered, opened, c.channel === 'whatsapp' ? 'not read' : 'not opened') })
  const prev = c.channel === 'email' || c.channel === 'whatsapp' ? opened : base
  steps.push({ label: 'Clicked', value: fmtNum(clicked), hint: drop(prev, clicked, 'not clicked') })
  steps.push({ label: 'CTR', value: fmtRate(clicked, base) })
  steps.push({ label: popup ? 'Sign-ups' : 'Conversions', value: fmtNum(conversions), hint: drop(clicked, conversions, popup ? 'no sign-up' : 'did not convert') })
  if (popup) steps.push({ label: 'Sign-up rate', value: fmtRate(conversions, base) })
  steps.push({ label: 'Revenue', value: fmtRs(revenue), hint: conversions ? `${fmtRs(Math.round(revenue / conversions))} per ${popup ? 'sign-up' : 'order'}` : undefined })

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
    goal: snap ? snap.draft.goals.goals.map((g) => g.event + (g.props.length ? ` (${g.props.map((p) => `${p.name} ${p.op} ${p.value}`).join(', ')})` : ' (any value)')).join(', ') : 'Not stored for this campaign',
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
            <AnimatedAreaChart data={chartData} xKey="label" series={timeSeries} ariaLabel={`Daily messages for ${c.name}`} height={256} />
          )}
        </SectionCard>
        <SectionCard title="Click-through and conversion rate" description="Per day, as a share of delivered messages.">
          {chartData.length === 0 ? <EmptyState title="No daily data yet" description="Rates appear after the first send." /> : (
            <AnimatedLineChart
             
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
            <FunnelBars steps={funnel} ariaLabel={`Funnel for ${c.name}`} valueFormatter={fmtNum} />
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
