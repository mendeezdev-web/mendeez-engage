"use client"

import { useState } from 'react'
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
import type { Template } from '@/data/types'
import { useApiQuery } from '@/lib/api-client'
import { approveCampaign, RejectCampaignDialog } from './approval'
import { CampaignOptionsProvider, campaignAction, fmtCreated, scheduleText, useCampaignOptions, type CampaignDetail, type CampaignReport } from './api'
import { RULE_DEFAULTS, emptyDraft, fmtPct, fmtRate, getSegment, mergeDraft, pct, reachFor, typeMeta, type CampaignDraft } from './data'
import { TemplatePreviewBody } from './previews'
import { downloadCsv } from '@/lib/csv'

/* ------------------------------------------------------------------ report data */

const DAY_LABEL = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
/** Per-day points from the report endpoint, with a short label for the chart axis. */
const toSeries = (r: CampaignReport) => r.daily.map((d) => ({ ...d, label: DAY_LABEL.format(new Date(`${d.date}T00:00:00Z`)) }))

/** The message the campaign sends, as a Template for the preview component (SMS and push live in the campaign, not in a template). */
function previewTemplate(c: CampaignReport['campaign'], dr: CampaignDraft, picked: Template | undefined): Template | undefined {
  const base = { id: c.id, folder: '', language: 'English' as const, updatedAt: c.createdAt }
  if (c.channel === 'sms') return dr.content.sms.text ? { ...base, name: c.name, channel: 'sms', preview: dr.content.sms.text } : undefined
  if (c.channel === 'push') return dr.content.push.title || dr.content.push.message ? { ...base, name: dr.content.push.title || c.name, channel: 'push', preview: dr.content.push.message } : undefined
  if (c.channel === 'email' && picked) return { ...picked, subject: dr.content.email.subject || picked.subject, preview: dr.content.email.preheader || picked.preview }
  return picked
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
  return (
    <CampaignOptionsProvider>
      <Report />
    </CampaignOptionsProvider>
  )
}

function Report() {
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const { segments, getTemplate } = useCampaignOptions()
  const rq = useApiQuery<CampaignReport>(`/api/admin/campaigns/${params.id}/report`)
  const dq = useApiQuery<CampaignDetail>(`/api/admin/campaigns/${params.id}`)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [rejecting, setRejecting] = useState(false)
  const [busy, setBusy] = useState(false)
  const reload = () => { rq.reload(); dq.reload() }

  if (!rq.data && rq.loading) return <ReportSkeleton />

  if (!rq.data) {
    const missing = /not found/i.test(rq.error ?? '')
    return (
      <>
        <PageHeader title={missing ? 'Campaign not found' : 'Campaign report'} actions={<Button variant="outline" nativeButton={false} render={<Link href="/campaigns" />}>Back to campaigns</Button>} />
        <SectionCard>
          {missing ? (
            <ErrorState
              title="This campaign could not be found"
              description={`No campaign has the id "${params.id}". It may have been deleted, or the link is out of date.`}
              action={<Button nativeButton={false} render={<Link href="/campaigns" />}>Open the campaign list</Button>}
            />
          ) : (
            <ErrorState title="Could not load this report" description={rq.error ?? undefined} onRetry={reload} />
          )}
        </SectionCard>
      </>
    )
  }

  const report = rq.data
  const campaign = report.campaign
  const chartData = toSeries(report)
  const c = campaign
  const segment = getSegment(c.segmentId, segments)
  const dr = dq.data ? mergeDraft(emptyDraft(c.channel), dq.data.draft) : null
  const template = dr ? previewTemplate(c, dr, getTemplate(c.channel === 'whatsapp' ? dr.content.whatsapp.templateId : dr.content.templateId)) : undefined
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
  if (!popup) steps.push({ label: 'Failed', value: fmtNum(report.stats.failed), hint: sent > 0 ? fmtPct(pct(report.stats.failed, sent)) + ' of sent' : undefined })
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

  const setup = {
    smartSend: dr ? dr.segment.smartSend : true,
    goal: dr ? dr.goals.goals.map((g) => g.event + (g.props.length ? ` (${g.props.map((p) => `${p.name} ${p.op} ${p.value}`).join(', ')})` : ' (any value)')).join(', ') : 'Not available',
    viewDays: dr?.goals.viewDays ?? 1,
    clickDays: dr?.goals.clickDays ?? 7,
    timeZone: dr?.schedule.timeZone ?? 'Asia/Karachi',
    frequencyCap: dr?.schedule.frequencyCap ?? true,
    dnd: dr?.schedule.dnd ?? true,
  }
  const canPause = c.status === 'active' || c.status === 'scheduled' || c.status === 'sending'
  const sendingNow = c.status === 'sending'
  const editable = ['draft', 'pending-approval', 'scheduled'].includes(c.status)

  async function act(action: 'pause' | 'resume' | 'cancel' | 'duplicate', done: string) {
    setBusy(true)
    const r = await campaignAction<{ id?: string; name?: string }>(c.id, action)
    setBusy(false)
    if (!r.ok) { toast.error(r.error); return }
    toast.success(action === 'duplicate' ? `Duplicated as "${r.data.name}" (draft)` : done)
    if (action === 'duplicate') router.push('/campaigns')
    else reload()
  }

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
        description={`${typeMeta[c.type].label} campaign, created by ${c.createdBy} on ${fmtCreated(c.createdAt)}`}
        actions={
          <>
            <Button variant="outline" onClick={download} disabled={!started}><Download /> Download CSV</Button>
            {editable && <Button nativeButton={false} render={<Link href={`/campaigns/new/${c.channel}?edit=${c.id}`} />}><Pencil /> Edit campaign</Button>}
          </>
        }
      />

      <SectionCard className="mb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <StatusBadge status={c.status} />
            <ChannelBadge channel={c.channel} />
            <span className="text-sm text-muted-foreground">{c.scheduleLabel || (c.type === 'event' ? 'Sends when customers do the trigger event' : 'Not scheduled')}</span>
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
                <Button onClick={() => approveCampaign(c, reload)}><Check /> Approve</Button>
                <Button variant="outline" onClick={() => setRejecting(true)}><X /> Reject</Button>
              </>
            )}
            {canPause && <Button variant="outline" disabled={busy} onClick={() => act('pause', 'Campaign paused. Queued messages will wait until you resume.')}><Pause /> Pause</Button>}
            {c.status === 'paused' && <Button variant="outline" disabled={busy} onClick={() => act('resume', 'Campaign resumed')}><Play /> Resume</Button>}
            {(canPause || c.status === 'paused') && <Button variant="destructive" onClick={() => setConfirmCancel(true)}>Cancel sending</Button>}
            <Button variant="outline" disabled={busy} onClick={() => act('duplicate', '')}><Copy /> Duplicate</Button>
          </div>
        </div>
      </SectionCard>

      {!started && (
        <Alert className="mb-6">
          <AlertTitle>No results yet</AlertTitle>
          <AlertDescription>{popup ? 'This pop-up has not been shown yet.' : 'This campaign has not sent any messages.'} Numbers and charts appear after the first {popup ? 'impression' : 'send'}.</AlertDescription>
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
        <SectionCard title="Campaign setup summary" description={dr ? undefined : 'The saved settings could not be loaded, so defaults are shown.'}>
          <dl className="text-sm">
            {([
              ['Segment', segment ? <span key="s"><span className="font-medium">{segment.name}</span> · <span className="tabular-nums">{fmtNum(segment.size)}</span> customers<span className="mt-1 flex flex-wrap gap-1">{segment.rules.map((r) => <Badge key={r} variant="outline">{r}</Badge>)}</span></span> : 'No segment chosen'],
              ['Smart Send', setup.smartSend ? 'On: skips customers who recently received a message from us' : 'Off'],
              ['Goal', setup.goal],
              ['Attribution window', `${setup.viewDays} day${setup.viewDays === 1 ? '' : 's'} after view · ${setup.clickDays} day${setup.clickDays === 1 ? '' : 's'} after click`],
              ['How revenue is counted', 'Order total of each Complete Order event inside the attribution window'],
              ['Schedule', c.type === 'event' ? (c.scheduleLabel || 'Sent when the customer does the trigger event') : scheduleText(c)],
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

      <RejectCampaignDialog campaign={rejecting ? c : null} onClose={() => setRejecting(false)} onDone={reload} />

      <Dialog open={confirmCancel} onOpenChange={setConfirmCancel}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel this campaign?</DialogTitle>
            <DialogDescription>Messages not yet sent will be dropped. Messages already sent are not recalled. A cancelled campaign cannot be restarted: duplicate it to send it again.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmCancel(false)}>Keep sending</Button>
            <Button variant="destructive" disabled={busy} onClick={() => { setConfirmCancel(false); void act('cancel', 'Campaign cancelled') }}>Cancel campaign</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
