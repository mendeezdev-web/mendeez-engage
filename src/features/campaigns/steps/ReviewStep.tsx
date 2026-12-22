"use client"

import { Pencil } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { SectionCard } from '@/components/app/section-card'
import { channelMeta } from '@/components/app/channel'
import { fmtNum, fmtRs } from '@/lib/format'
import { RULE_DEFAULTS } from '@/data/rates'
import { useCampaignOptions } from '../api'
import { SENDER_ID, STEPS, costEstimate, getSegment, reachFor, scheduleLine, smsStats, typeMeta } from '../data'
import { Panel, urduProps } from '../kit'
import { WarmupPanel } from './ScheduleStep'
import PreviewTestDialog from './PreviewTest'
import type { StepProps } from './types'

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[160px_1fr] gap-3 border-b py-2 text-sm last:border-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  )
}

const onOff = (v: boolean) => (v ? 'On' : 'Off')

export default function ReviewStep({ draft, segments, audience, goToStep, saved, onPublish, issues, publishing }: StepProps & {
  saved: boolean[]
  onPublish: () => void
  issues: { step: number; message: string }[]
  publishing: boolean
}) {
  const { getTemplate, approvalThreshold } = useCampaignOptions()
  const segment = getSegment(draft.segment.segmentId, segments)
  const c = draft.content
  const s = draft.schedule
  const template = getTemplate(draft.channel === 'whatsapp' ? c.whatsapp.templateId : c.templateId)
  const limit = Math.min(s.approvalThreshold, approvalThreshold)
  const needsApproval = audience > limit
  const cost = costEstimate(draft, audience, template?.folder === 'Orders')
  const sms = smsStats(c.sms.text, c.sms.optOut)
  const ChannelIcon = channelMeta[draft.channel].icon
  const unsaved = STEPS.slice(0, 4).filter((_, i) => !saved[i])

  const edit = (i: number) => (
    <div className="flex items-center gap-2">
      <span className={saved[i] ? 'text-xs text-success' : 'text-xs text-warning'}>{saved[i] ? 'Saved' : 'Not saved'}</span>
      <Button variant="ghost" aria-label={`Edit ${STEPS[i].toLowerCase()}`} onClick={() => goToStep(i)}><Pencil /> Edit</Button>
    </div>
  )

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <div className="space-y-6">
        <Panel title="1. Segment" actions={edit(0)}>
          <dl>
            <Row label="Segment">{segment ? <span className="font-medium">{segment.name}</span> : <span className="text-destructive">No segment chosen</span>}</Row>
            {segment && (
              <>
                <Row label="Rules"><div className="flex flex-wrap gap-1">{segment.rules.map((r) => <Badge key={r} variant="outline">{r}</Badge>)}</div></Row>
                <Row label="Reachable audience">
                  <span className="font-medium tabular-nums">{fmtNum(reachFor(segment, draft.channel))}</span> on {channelMeta[draft.channel].label} (of {fmtNum(segment.size)} customers)
                  <span className="block text-xs text-muted-foreground">Email {fmtNum(segment.reach.email)} · SMS {fmtNum(segment.reach.sms)} · WhatsApp {fmtNum(segment.reach.whatsapp)} · Web Push {fmtNum(segment.reach.push)}</span>
                </Row>
              </>
            )}
            <Row label="Smart Send">{onOff(draft.segment.smartSend)}</Row>
          </dl>
        </Panel>

        <Panel title="2. Goals" actions={edit(1)}>
          <dl>
            {draft.goals.goals.map((g, i) => (
              <Row key={g.id} label={i === 0 ? 'Conversion goal' : `Goal ${i + 1}`}>
                {g.event}
                {g.props.length > 0 && <span className="text-muted-foreground"> where {g.props.map((p) => `${p.name} ${p.op} ${p.value}`).join(' and ')}</span>}
                {g.revenueField && <span className="block text-xs text-muted-foreground">Revenue field: {g.revenueField}</span>}
              </Row>
            ))}
            <Row label="Attribution window">{draft.goals.viewDays} day(s) after view · {draft.goals.clickDays} day(s) after click</Row>
          </dl>
        </Panel>

        <Panel title="3. Content" actions={edit(2)}>
          <dl>
            <Row label="Channel"><span className="flex items-center gap-1.5"><ChannelIcon className="size-4 text-muted-foreground" aria-hidden /> {channelMeta[draft.channel].label}</span></Row>
            {draft.channel === 'email' && (
              <>
                <Row label="Sender details">{c.email.fromName} &lt;{c.email.fromLocal}@mendeez.com&gt;</Row>
                <Row label="Subject">{c.email.subject || <span className="text-destructive">Subject should not be empty</span>}</Row>
                <Row label="Pre-header">{c.email.preheader || <span className="text-muted-foreground">None</span>}</Row>
                <Row label="Voucher">{c.email.voucher ? `Unique code per customer, expires after ${c.email.voucherExpiryDays} days` : 'Off'}</Row>
                <Row label="Design">{template?.name ?? <span className="text-destructive">No design chosen</span>}</Row>
              </>
            )}
            {draft.channel === 'sms' && (
              <>
                <Row label="Sender ID">{SENDER_ID}</Row>
                <Row label="Message"><span className="whitespace-pre-wrap" {...urduProps(c.sms.text)}>{c.sms.text || <span className="text-destructive">Message should not be empty</span>}</span></Row>
                <Row label="Length">{sms.chars} characters · {sms.parts} SMS part(s) · opt-out line {onOff(c.sms.optOut).toLowerCase()}</Row>
              </>
            )}
            {draft.channel === 'whatsapp' && (
              <>
                <Row label="Template">{template ? <>{template.name} <Badge variant="secondary">{template.status}</Badge></> : <span className="text-destructive">No template chosen</span>}</Row>
                <Row label="Variables">{Object.entries(c.whatsapp.vars).map(([k, v]) => `${k} → ${v.field || '?'}${v.fallback ? ` (fallback "${v.fallback}")` : ''}`).join(', ') || 'None'}</Row>
                <Row label="SMS fallback">{onOff(c.whatsapp.smsFallback)}</Row>
              </>
            )}
            {draft.channel === 'push' && (
              <>
                <Row label="Title">{c.push.title || <span className="text-destructive">Title should not be empty</span>}</Row>
                <Row label="Message">{c.push.message}</Row>
                <Row label="Click link">{c.push.link}</Row>
                <Row label="Buttons">{c.push.actions.map((a) => a.label).join(', ') || 'None'}</Row>
                <Row label="Expiry">{c.push.expiryHours} hours</Row>
                <Row label="Soft prompt">{c.push.softPrompt ? `"${c.push.promptText}" on ${c.push.promptPages}, after ${c.push.promptDelay}s` : 'Off'}</Row>
              </>
            )}
            {draft.channel === 'popup' && (
              <>
                <Row label="Pop-up">{c.popup.popupName || <span className="text-destructive">Pop-up name should not be empty</span>} · {c.popup.format}</Row>
                <Row label="Design">{template?.name ?? <span className="text-destructive">No design chosen</span>}</Row>
                <Row label="Trigger">{c.popup.trigger}{['seconds', 'scroll', 'pages'].includes(c.popup.trigger) ? ` (${c.popup.triggerValue})` : ''}</Row>
                <Row label="Pages">{c.popup.pages === 'Specific URLs' ? c.popup.pageUrls : c.popup.pages}</Row>
                <Row label="Visitors">{c.popup.visitors.newOrReturning} · {c.popup.visitors.device} device · {c.popup.visitors.source} source</Row>
                <Row label="Frequency">{c.popup.frequency}{c.popup.frequency === 'Every X days' ? ` (${c.popup.frequencyDays} days)` : ''}</Row>
              </>
            )}
          </dl>
        </Panel>

        <Panel title="4. Schedule" actions={edit(3)}>
          <dl>
            <Row label="Type">{typeMeta[draft.type!].label}</Row>
            <Row label="Runs">{scheduleLine(draft)}</Row>
            <Row label="Time zone">{s.timeZone}</Row>
            <Row label="Frequency cap">{onOff(s.frequencyCap)}</Row>
            <Row label="Do-not-disturb">{s.dnd ? `On (${RULE_DEFAULTS.quietFrom} to ${RULE_DEFAULTS.quietTo} Pakistan time)` : 'Off'}</Row>
            <Row label="Throttling">{s.throttle ? `${fmtNum(s.throttlePerHour)} per hour` : 'Off'}</Row>
            <Row label="A/B testing">{s.abEnabled ? `${s.abVersions} versions on ${s.abSplit}% of the audience, winner by ${s.abWinner}` : 'Off'}</Row>
            <Row label="Approval">{needsApproval ? `Needed (audience above ${fmtNum(limit)})` : 'Not needed'}</Row>
          </dl>
        </Panel>
        {draft.channel === 'email' && <WarmupPanel audience={audience} />}
      </div>

      <div className="space-y-6 lg:sticky lg:top-0 lg:self-start">
        <SectionCard title="Ready to publish" description={needsApproval ? 'Your audience is above the approval limit, so a manager will review this campaign before it sends.' : draft.type === 'one-time' ? 'Publish to schedule this campaign.' : 'Publish to start this campaign.'} contentClassName="space-y-4">
          <dl className="divide-y text-sm">
            <div className="flex justify-between gap-3 pb-2"><dt className="text-muted-foreground">Audience</dt><dd className="font-medium tabular-nums">{fmtNum(audience)}</dd></div>
            <div className="flex justify-between gap-3 py-2"><dt className="text-muted-foreground">Estimated cost</dt><dd className="font-medium tabular-nums">{fmtRs(cost)}</dd></div>
            <div className="flex justify-between gap-3 pt-2"><dt className="text-muted-foreground">Approval</dt><dd className="font-medium">{needsApproval ? 'Needed' : 'Not needed'}</dd></div>
          </dl>
          {unsaved.length > 0 && (
            <Alert variant="destructive">
              <AlertTitle>Save every step first</AlertTitle>
              <AlertDescription>Not saved yet: {unsaved.join(', ')}.</AlertDescription>
            </Alert>
          )}
          {issues.length > 0 && (
            <Alert variant="destructive">
              <AlertTitle>{issues.length} thing{issues.length === 1 ? '' : 's'} to fix</AlertTitle>
              <AlertDescription>
                <ul className="space-y-1">
                  {issues.map((i, k) => (
                    <li key={k}><Button type="button" variant="link" size="sm" className="h-auto p-0 text-left whitespace-normal" onClick={() => goToStep(i.step)}>{STEPS[i.step]}: {i.message}</Button></li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          )}
          <PreviewTestDialog draft={draft} trigger={<Button variant="outline" className="w-full" />} />
          <Button className="w-full" size="lg" onClick={onPublish} disabled={publishing}>
            {needsApproval ? 'Send for approval' : draft.type === 'event' ? 'Publish campaign' : 'Schedule campaign'}
          </Button>
          <p className="text-xs text-muted-foreground">Nothing sends until a person publishes it. Any setting can be fixed by going back to its step.</p>
        </SectionCard>
      </div>
    </div>
  )
}

