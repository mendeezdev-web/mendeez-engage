"use client"

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { DataBar } from '@/components/app/data-bar'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { fmtNum } from '@/data/mock'
import { RULE_DEFAULTS } from '@/data/rates'
import { ORDER_STAGES, TIME_ZONES, TRIGGER_EVENTS, WARMUP, scheduleLine, typeMeta } from '../data'
import { Field, Panel, Setting } from '../kit'
import type { StepProps } from './types'
import { SimpleSelect } from '@/components/app/simple-select'

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

export function WarmupPanel({ audience }: { audience: number }) {
  const w = WARMUP
  const minutes = Math.ceil(audience / w.perMinute)
  const progress = 100 - (w.remaining / (w.remaining + 1_200_000)) * 100
  return (
    <Panel
      title="Spam protection"
      description="Our sending IP is warming up. Volume is raised step by step so Gmail and Outlook do not send us to spam."
      actions={<Badge variant="secondary">{w.label}</Badge>}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <div><p className="text-xs text-muted-foreground">Current stage</p><p className="font-medium">{w.stage}: {w.label}</p></div>
        <div><p className="text-xs text-muted-foreground">Current limit</p><p className="font-medium">up to {fmtNum(w.perMinute)} emails a minute</p></div>
        <div><p className="text-xs text-muted-foreground">Until the next step</p><p className="font-medium tabular-nums">{fmtNum(w.remaining)} more until {w.nextPerMinute}/min</p></div>
      </div>
      <DataBar className="w-full" label="Warm-up progress" value={progress} />
      <p className="text-sm text-muted-foreground">
        {audience > 0
          ? `Your audience of ${fmtNum(audience)} will be queued and sent at the allowed speed, taking about ${minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`}. No action needed.`
          : 'Pick a segment to see how long sending will take at the current speed.'}
      </p>
    </Panel>
  )
}

export default function ScheduleStep({ draft, errors, patch, audience }: StepProps) {
  const s = draft.schedule
  const set = (p: Partial<typeof s>) => patch('schedule', p)
  const type = draft.type!
  const versionLabel = draft.channel === 'email' ? 'subject line' : 'opening line'
  const needsApproval = audience > s.approvalThreshold
  const remaining = Math.round(audience * (1 - s.abSplit / 100))

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
      <div className="space-y-6">
        <Panel title="Schedule" description={typeMeta[type].description}>
          {type === 'one-time' && (
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="When will the campaign run?" htmlFor="sched-date" error={errors.date}>
                <Input id="sched-date" type="date" min="2026-12-20" value={s.date} onChange={(e) => set({ date: e.target.value })} aria-invalid={!!errors.date || undefined} />
              </Field>
              <Field label="What time will the campaign be active?" htmlFor="sched-time" error={errors.time}>
                <Input id="sched-time" type="time" value={s.time} onChange={(e) => set({ time: e.target.value })} aria-invalid={!!errors.time || undefined} />
              </Field>
            </div>
          )}
          {type === 'periodic' && (
            <div className="space-y-4">
              <div className="grid gap-4 md:grid-cols-3">
                <Field label="How often">
                  <SimpleSelect value={s.repeat} onChange={(v) => set({ repeat: v as typeof s.repeat })} options={[{ value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }, { value: 'custom', label: 'Custom (every N days)' }]} />
                </Field>
                {s.repeat === 'weekly' && <Field label="On"><SimpleSelect value={s.weekday} onChange={(v) => set({ weekday: v })} options={WEEKDAYS} /></Field>}
                {s.repeat === 'custom' && (
                  <Field label="Every N days" htmlFor="custom-days" error={errors.customEveryDays}>
                    <Input id="custom-days" type="number" min={1} value={s.customEveryDays} onChange={(e) => set({ customEveryDays: Number(e.target.value) })} aria-invalid={!!errors.customEveryDays || undefined} />
                  </Field>
                )}
                <Field label="Time of day" htmlFor="sched-time" error={errors.time}>
                  <Input id="sched-time" type="time" value={s.time} onChange={(e) => set({ time: e.target.value })} aria-invalid={!!errors.time || undefined} />
                </Field>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                <Field label="Start date" htmlFor="start-date" error={errors.startDate}>
                  <Input id="start-date" type="date" min="2026-12-20" value={s.startDate} onChange={(e) => set({ startDate: e.target.value })} aria-invalid={!!errors.startDate || undefined} />
                </Field>
                <Field label="End date (optional)" htmlFor="end-date" error={errors.endDate}>
                  <Input id="end-date" type="date" value={s.endDate} onChange={(e) => set({ endDate: e.target.value })} aria-invalid={!!errors.endDate || undefined} />
                </Field>
              </div>
            </div>
          )}
          {type === 'event' && (
            <div className="space-y-4">
              {draft.channel !== 'popup' && (
                <div className="grid gap-4 md:grid-cols-2">
                  <Field label="Trigger event" error={errors.triggerEvent} hint="The campaign is sent to each customer when this happens.">
                    <SimpleSelect value={s.triggerEvent} onChange={(v) => set({ triggerEvent: v })} options={[...TRIGGER_EVENTS]} placeholder="Choose an event" invalid={!!errors.triggerEvent} />
                  </Field>
                  {s.triggerEvent === 'Order Stage Changed' && (
                    <Field label="When the order moves to">
                      <SimpleSelect value={s.triggerStage} onChange={(v) => set({ triggerStage: v })} options={ORDER_STAGES} />
                    </Field>
                  )}
                </div>
              )}
              <Field label="Delay after the trigger (minutes)" htmlFor="delay" error={errors.delayMinutes} hint="0 sends as soon as the customer does the trigger event.">
                <Input id="delay" type="number" min={0} className="w-28" value={s.delayMinutes} onChange={(e) => set({ delayMinutes: Number(e.target.value) })} aria-invalid={!!errors.delayMinutes || undefined} />
              </Field>
              <div className="grid gap-4 md:grid-cols-2">
                <Field label="Active from (optional)" htmlFor="start-date" error={errors.startDate}>
                  <Input id="start-date" type="date" value={s.startDate} onChange={(e) => set({ startDate: e.target.value })} aria-invalid={!!errors.startDate || undefined} />
                </Field>
                <Field label="Active until (optional)" htmlFor="end-date" error={errors.endDate}>
                  <Input id="end-date" type="date" value={s.endDate} onChange={(e) => set({ endDate: e.target.value })} aria-invalid={!!errors.endDate || undefined} />
                </Field>
              </div>
            </div>
          )}
          <Field label="Time zone">
            <SimpleSelect className="max-w-xs" value={s.timeZone} onChange={(v) => set({ timeZone: v })} options={TIME_ZONES} />
          </Field>
          <Alert>
            <AlertTitle>Confirmation</AlertTitle>
            <AlertDescription>{scheduleLine(draft)}</AlertDescription>
          </Alert>
        </Panel>

        <Panel title="Sending rules" description="Protect your customers and your sender reputation.">
          <Setting title="Apply frequency capping" description={`No more than ${RULE_DEFAULTS.capPerWeek} marketing messages per customer per week and ${RULE_DEFAULTS.capPerDay} per day, across all channels.`}>
            <Switch checked={s.frequencyCap} onCheckedChange={(v) => set({ frequencyCap: v })} aria-label="Frequency capping" />
          </Setting>
          <Setting title="Apply do-not-disturb (quiet hours)" description={`Marketing messages are held between ${RULE_DEFAULTS.quietFrom} and ${RULE_DEFAULTS.quietTo} Pakistan time and sent when quiet hours end.`}>
            <Switch checked={s.dnd} onCheckedChange={(v) => set({ dnd: v })} aria-label="Do not disturb" />
          </Setting>
          <Setting title="Throttle sending" description="Send in batches so the website and support team are not overloaded.">
            <Switch checked={s.throttle} onCheckedChange={(v) => set({ throttle: v })} aria-label="Throttling" />
          </Setting>
          {s.throttle && (
            <Field label="Messages per hour" htmlFor="throttle" error={errors.throttlePerHour} hint={audience > 0 ? `${fmtNum(audience)} customers will take about ${Math.max(1, Math.ceil(audience / Math.max(1, s.throttlePerHour)))} hour(s) to send.` : undefined}>
              <Input id="throttle" type="number" min={100} step={500} className="w-32" value={s.throttlePerHour} onChange={(e) => set({ throttlePerHour: Number(e.target.value) })} aria-invalid={!!errors.throttlePerHour || undefined} />
            </Field>
          )}
        </Panel>

        <Panel
          title="A/B testing"
          description="Split the audience between 2 to 4 message versions, then send the winner to the rest automatically."
          actions={<Switch checked={s.abEnabled} onCheckedChange={(v) => set({ abEnabled: v })} aria-label="A/B testing" />}
        >
          {s.abEnabled ? (
            <div className="space-y-4">
              <div className="grid gap-4 md:grid-cols-3">
                <Field label="Number of versions">
                  <SimpleSelect value={String(s.abVersions)} onChange={(v) => set({ abVersions: Number(v) })} options={['2', '3', '4']} />
                </Field>
                <Field label="Winner chosen by">
                  <SimpleSelect value={s.abWinner} onChange={(v) => set({ abWinner: v as typeof s.abWinner })} options={[{ value: 'clicks', label: 'Most clicks' }, { value: 'revenue', label: 'Most revenue' }]} />
                </Field>
                <Field label={`Test on ${s.abSplit}% of the audience`}>
                  <Slider value={[s.abSplit]} min={10} max={50} step={5} onValueChange={(v) => set({ abSplit: Array.isArray(v) ? v[0] : v })} aria-label="Test audience size" />
                </Field>
              </div>
              {Array.from({ length: s.abVersions }).map((_, i) => (
                <Field key={i} label={`Version ${String.fromCharCode(65 + i)}: ${versionLabel}`} htmlFor={`ab-${i}`} error={errors[`abVariant-${i}`]}>
                  <Input id={`ab-${i}`} value={s.abVariants[i] ?? ''} placeholder={draft.channel === 'email' ? 'White Friday starts now' : 'Hi {{name}}, our biggest sale is here'} onChange={(e) => set({ abVariants: s.abVariants.map((x, j) => (j === i ? e.target.value : x)) })} aria-invalid={!!errors[`abVariant-${i}`] || undefined} />
                </Field>
              ))}
              <p className="text-xs text-muted-foreground">
                Each version goes to {s.abSplit / s.abVersions}% of the audience. After the test, the version with the {s.abWinner === 'clicks' ? 'most clicks' : 'most revenue'} is sent to the remaining {fmtNum(remaining)} customers.
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">A/B testing is off, so everyone gets the same message.</p>
          )}
        </Panel>
      </div>

      <div className="space-y-6">
        {draft.channel === 'email' && <WarmupPanel audience={audience} />}
        <Panel title="Manager approval" description="Large sends need a manager's approval before they go out.">
          <Field label="Approval needed above (customers)" htmlFor="approval" error={errors.approvalThreshold}>
            <Input id="approval" type="number" min={1} className="w-36" value={s.approvalThreshold} onChange={(e) => set({ approvalThreshold: Number(e.target.value) })} aria-invalid={!!errors.approvalThreshold || undefined} />
          </Field>
          {needsApproval ? (
            <Alert>
              <AlertTitle>Approval required</AlertTitle>
              <AlertDescription>Your audience of {fmtNum(audience)} is above {fmtNum(s.approvalThreshold)}. Publishing will send this campaign to a manager for approval.</AlertDescription>
            </Alert>
          ) : (
            <p className="text-sm text-muted-foreground">Your audience of {fmtNum(audience)} is within the limit, so it sends without approval.</p>
          )}
        </Panel>
      </div>
    </div>
  )
}
