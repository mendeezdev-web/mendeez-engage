"use client"

import { Suspense, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { Calendar, Check, FilePlus2, Info, Loader2, MousePointerClick, Repeat } from 'lucide-react'
import { toast } from 'sonner'
import { EmptyState } from '@/components/app/empty-state'
import { ErrorState } from '@/components/app/error-state'
import { Stepper } from '@/components/app/stepper'
import { PageHeader } from '@/components/app/page-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { AiDialog, TemplateDialog } from './CreateDialogs'
import { entryLine, fmtDate, fmtTime, reentryLine, todayIso } from './format'
import { JourneyEditor } from './JourneyEditor'
import { SegmentRules } from './SegmentRules'
import { journeyApi, useEventOptions, useJourneyOptions, useJourneyRecord } from './store'
import { blankFlow } from './templates'
import { UnsavedGuard } from './UnsavedGuard'
import { defaultSettings, ENTRY_LABEL, TIME_UNITS, TIMEZONES } from './types'
import type { EntryType, JourneyRecord, JourneySettings } from './types'
import { Field, FieldSelect } from './ui-bits'
import { cn } from '@/lib/utils'

const STEPS = ['Entry criteria', 'Segment', 'Goals', 'Exit criteria', 'Schedule', 'Builder'] as const
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const MONTH_DAYS = Array.from({ length: 28 }, (_, i) => String(i + 1))

const TYPE_CARDS: { type: EntryType; icon: typeof Calendar; text: string }[] = [
  { type: 'event', icon: MousePointerClick, text: 'Each customer enters the moment they do something (add to cart, place an order, a status change in the OMS).' },
  { type: 'one-time', icon: Calendar, text: 'The segment enters once, at a set date and time.' },
  { type: 'periodic', icon: Repeat, text: 'Runs on a schedule you set (for example every day at 12:00 PM) and takes in whoever matches the segment at that moment.' },
]

type Errors = Record<string, string>

function validate(step: number, s: JourneySettings): Errors {
  const e: Errors = {}
  if (step === 1) {
    if (s.entryType === 'event' && !s.event) e.event = 'Choose the event that makes customers enter.'
    if (s.entryType === 'one-time') {
      if (!s.oneTimeDate) e.oneTimeDate = 'Pick the date customers enter.'
      else if (s.oneTimeDate < todayIso()) e.oneTimeDate = 'The date cannot be in the past.'
      if (!s.oneTimeTime) e.oneTimeTime = 'Pick the time customers enter.'
    }
    if (s.entryType === 'periodic' && !s.periodicTime) e.periodicTime = 'Pick the time of day the journey runs.'
    if (s.allowReentry && !(s.reentryAmount > 0)) e.reentry = 'Enter how soon customers can re-enter (1 or more).'
  }
  if (step === 2) {
    if (s.segmentMode === 'saved' && !s.segmentId) e.segment = 'Pick a segment, or choose Everyone.'
    if (s.segmentMode === 'rules' && !s.ruleGroups.some((g) => g.rows.length)) e.segment = 'Add at least one condition.'
    if (s.segmentMode === 'rules' && s.ruleGroups.some((g) => g.rows.some((r) => r.kind === 'attr' && !r.value.trim()))) e.segment = 'Fill in the value for every attribute condition.'
    if (s.entryType !== 'event' && s.segmentMode === 'everyone') e.segment = 'Scheduled journeys need a segment so you know who enters.'
  }
  if (step === 3) {
    if (!s.goalEvent) e.goalEvent = 'Choose the conversion goal.'
    if (!(s.goalWindowAmount > 0)) e.goalWindow = 'Enter how long customers have to convert (1 or more).'
  }
  if (step === 5) {
    if (!s.startDate) e.startDate = 'Pick a start date.'
    if (s.endDate && s.startDate && s.endDate < s.startDate) e.endDate = 'The end date must be after the start date.'
    if (s.quietHoursOn && (!s.quietStart || !s.quietEnd)) e.quiet = 'Set both quiet hour times.'
  }
  return e
}

/** Loads the draft named in ?draft=, then hands it to the wizard. Loading, error and not-found are handled here. */
function Wizard() {
  const params = useSearchParams()
  const draftParam = params.get('draft')
  const q = useJourneyRecord(draftParam ?? undefined)
  useJourneyOptions() // segments / templates / events for the steps and the builder
  if (!draftParam) return <WizardBody />
  if (!q.data) {
    return (
      <div>
        <PageHeader title="Create journey" />
        {q.loading ? <Skeleton className="h-96 w-full" /> : (
          <Card>
            {q.error && !/not found/i.test(q.error)
              ? <ErrorState title="Could not load this draft" description={q.error} onRetry={q.reload} />
              : <EmptyState title="Draft not found" description="It may have been deleted, or the link is wrong." action={<Button nativeButton={false} render={<Link href="/journeys" />}>Back to journeys</Button>} />}
          </Card>
        )}
      </div>
    )
  }
  return <WizardBody key={q.data.id} existing={q.data} />
}

function WizardBody({ existing }: { existing?: JourneyRecord }) {
  const router = useRouter()
  const params = useSearchParams()
  const [journeyId, setJourneyId] = useState<string | undefined>(existing?.id)
  const stepParam = Number(params.get('step'))
  const [step, setStep] = useState<number>(() =>
    stepParam >= 1 && stepParam <= 6 && existing ? stepParam : existing ? Math.min(Math.max(existing.wizardStep + 1, 1), 6) : 0)
  const [name, setName] = useState(existing?.name ?? '')
  const [type, setType] = useState<EntryType>(existing?.type ?? 'event')
  const [settings, setSettings] = useState<JourneySettings>(() => existing?.settings ?? defaultSettings('event'))
  const [errors, setErrors] = useState<Errors>({})
  const [templateOpen, setTemplateOpen] = useState(false)
  const [aiOpen, setAiOpen] = useState(false)
  const [saved, setSaved] = useState(existing?.wizardStep ?? 0)
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  const builder = useJourneyRecord(step === 6 ? journeyId : undefined) // re-read when the builder opens: step 1 may have changed the trigger block
  const EVENT_OPTIONS = useEventOptions()

  const patch = (p: Partial<JourneySettings>) => { setSettings((s) => ({ ...s, ...p })); setErrors({}); setDirty(true) }

  const startJourney = async () => {
    if (!name.trim()) { setErrors({ name: 'Give the journey a name.' }); return }
    const s = defaultSettings(type)
    setBusy(true)
    const r = await journeyApi.create({ name: name.trim(), entryType: type, settings: s, graph: blankFlow(type, s.event), wizardStep: 0 })
    setBusy(false)
    if (!r.ok) { toast.error(r.error); return }
    setSettings(r.data.settings)
    setJourneyId(r.data.id)
    router.replace(`/journeys/new?draft=${r.data.id}`)
    toast.success('Journey draft created')
    setStep(1)
  }

  const saveStep = async (n: number, goNext = true) => {
    const errs = validate(n, settings)
    if (Object.keys(errs).length) { setErrors(errs); toast.error('Fix the highlighted fields to continue.'); return }
    if (!journeyId) return
    setBusy(true)
    const r = await journeyApi.update(journeyId, { name: name.trim() || undefined, settings: { ...settings, entryType: settings.entryType }, wizardStep: n })
    setBusy(false)
    if (!r.ok) { toast.error(r.error); return }
    setSaved((x) => Math.max(x, n))
    setDirty(false)
    toast.success(`Step ${n} saved: ${STEPS[n - 1]}`)
    setErrors({})
    if (goNext) setStep(n + 1)
  }

  /* ---------- step 0: choose type ---------- */
  if (step === 0) {
    return (
      <div>
        <PageHeader
          title="Create journey"
          description="Choose how customers enter. The six-step setup saves after every step."
          actions={
            <>
              <Button variant="outline" onClick={() => setAiOpen(true)}>Draft with assistant</Button>
              <Button variant="outline" onClick={() => setTemplateOpen(true)}><FilePlus2 className="size-4" /> Start from template</Button>
            </>
          }
        />
        <div role="group" aria-label="How customers enter" className="grid gap-4 md:grid-cols-3">
          {TYPE_CARDS.map((c) => (
            <Button
              key={c.type}
              variant="outline"
              aria-pressed={type === c.type}
              onClick={() => setType(c.type)}
              className={cn('h-auto flex-col items-start gap-1.5 whitespace-normal p-4 text-left', type === c.type && 'border-primary bg-accent ring-1 ring-primary')}
            >
              <span className="flex w-full items-center justify-between">
                <c.icon className="size-4 text-muted-foreground" aria-hidden />
                {type === c.type && <Check className="size-4 text-primary" aria-hidden />}
              </span>
              <span className="text-sm font-semibold">{ENTRY_LABEL[c.type]}</span>
              <span className="text-sm font-normal text-muted-foreground">{c.text}</span>
            </Button>
          ))}
        </div>
        <div className="mt-6 max-w-xl space-y-4">
          <Field label="Journey name" error={errors.name}>
            <Input value={name} onChange={(e) => { setName(e.target.value); setErrors({}) }} placeholder="e.g. Abandoned cart recovery" />
          </Field>
          <Button onClick={startJourney} disabled={busy}>{busy ? 'Creating…' : 'Continue'}</Button>
        </div>
        <TemplateDialog open={templateOpen} onOpenChange={setTemplateOpen} />
        <AiDialog open={aiOpen} onOpenChange={setAiOpen} />
      </div>
    )
  }

  /* ---------- stepper ---------- */
  const stepper = (
    <Stepper label="Journey steps" current={step - 1} steps={STEPS.map((label, i) => ({ label, done: i + 1 <= saved, disabled: i + 1 > saved + 1 }))} onSelect={(i) => { setErrors({}); setStep(i + 1) }} />
  )

  const footer = (n: number) => (
    <CardFooter className="justify-between">
      <Button variant="outline" onClick={() => { setErrors({}); setStep(n - 1 || 0) }} disabled={n === 1 || busy}>Back</Button>
      <div className="flex items-center gap-2">
        {busy && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Saving" />}
        <Button variant="outline" disabled={busy} onClick={() => { void saveStep(n, false) }}>Save step</Button>
        <Button disabled={busy} onClick={() => { void saveStep(n) }}>Save and continue</Button>
      </div>
    </CardFooter>
  )

  const summaryLine = (text: string) => (
    <div className="flex items-start gap-2 rounded-md bg-muted p-3 text-sm">
      <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span>{text}</span>
    </div>
  )

  const typeBadge = <Badge variant="secondary">{ENTRY_LABEL[settings.entryType]}</Badge>

  return (
    <div>
      <UnsavedGuard dirty={dirty} />
      <PageHeader
        title={name || 'Create journey'}
        description="Each step is saved before the next one opens."
        actions={<>{typeBadge}<Button variant="outline" nativeButton={false} render={<Link href="/journeys" />}>Save and exit</Button></>}
      />
      {stepper}

      {step === 1 && (
        <Card className="max-w-3xl">
          <CardHeader>
            <CardTitle>Entry criteria</CardTitle>
            <CardDescription>
              {settings.entryType === 'event' ? 'Customers enter the moment they do the event.' : settings.entryType === 'one-time' ? 'The segment enters once, at a set date and time.' : 'The journey runs on a schedule and takes in whoever matches the segment at that moment.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <Field label="Journey name"><Input value={name} onChange={(e) => { setName(e.target.value); setDirty(true) }} /></Field>
            {settings.entryType === 'event' && (
              <Field label="Event" error={errors.event}>
                <FieldSelect value={settings.event} onChange={(v) => patch({ event: v })} options={EVENT_OPTIONS} placeholder="Choose an event" />
              </Field>
            )}
            {settings.entryType === 'one-time' && (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Date" error={errors.oneTimeDate}><Input type="date" min={todayIso()} value={settings.oneTimeDate} onChange={(e) => patch({ oneTimeDate: e.target.value })} /></Field>
                <Field label="Time" error={errors.oneTimeTime}><Input type="time" value={settings.oneTimeTime} onChange={(e) => patch({ oneTimeTime: e.target.value })} /></Field>
              </div>
            )}
            {settings.entryType === 'periodic' && (
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="How often">
                  <FieldSelect value={settings.periodicFreq} onChange={(v) => patch({ periodicFreq: v as JourneySettings['periodicFreq'], periodicDay: v === 'weekly' ? 'Monday' : '1' })} options={[{ value: 'daily', label: 'Every day' }, { value: 'weekly', label: 'Every week' }, { value: 'monthly', label: 'Every month' }]} />
                </Field>
                {settings.periodicFreq !== 'daily' && (
                  <Field label={settings.periodicFreq === 'weekly' ? 'On' : 'Day of month'}>
                    <FieldSelect value={settings.periodicDay} onChange={(v) => patch({ periodicDay: v })} options={settings.periodicFreq === 'weekly' ? WEEKDAYS : MONTH_DAYS} />
                  </Field>
                )}
                <Field label="At" error={errors.periodicTime}><Input type="time" value={settings.periodicTime} onChange={(e) => patch({ periodicTime: e.target.value })} /></Field>
              </div>
            )}
            <div className="space-y-4 border-t pt-5">
              <div className="flex items-center justify-between gap-4">
                <div><Label htmlFor="sw-other">Allow customers to enter while in another journey</Label><p className="text-xs text-muted-foreground">Off: customers already inside any other journey are skipped.</p></div>
                <Switch id="sw-other" checked={settings.allowWhileInOther} onCheckedChange={(v) => patch({ allowWhileInOther: v })} />
              </div>
              <div className="flex items-center justify-between gap-4">
                <div><Label htmlFor="sw-reentry">Allow re-entry after exiting</Label><p className="text-xs text-muted-foreground">Off: each customer can go through this journey only once.</p></div>
                <Switch id="sw-reentry" checked={settings.allowReentry} onCheckedChange={(v) => patch({ allowReentry: v })} />
              </div>
              {settings.allowReentry && (
                <Field label="Customers can re-enter after" error={errors.reentry}>
                  <div className="flex max-w-xs gap-2">
                    <Input type="number" min={1} aria-label="Re-entry amount" value={settings.reentryAmount} onChange={(e) => patch({ reentryAmount: Number(e.target.value) })} />
                    <FieldSelect aria-label="Re-entry unit" value={settings.reentryUnit} onChange={(v) => patch({ reentryUnit: v })} options={[...TIME_UNITS.filter((u) => u.value !== 'minutes'), { value: 'weeks', label: 'weeks' }]} />
                  </div>
                </Field>
              )}
            </div>
            {summaryLine(entryLine(settings))}
            {summaryLine(reentryLine(settings))}
          </CardContent>
          {footer(1)}
        </Card>
      )}

      {step === 2 && (
        <Card className="max-w-3xl">
          <CardHeader>
            <CardTitle>Segment</CardTitle>
            <CardDescription>Who can enter the journey. Use a saved segment or build one with the rule builder.</CardDescription>
          </CardHeader>
          <CardContent><SegmentRules settings={settings} onChange={patch} error={errors.segment} /></CardContent>
          {footer(2)}
        </Card>
      )}

      {step === 3 && (
        <Card className="max-w-3xl">
          <CardHeader>
            <CardTitle>Goals</CardTitle>
            <CardDescription>What counts as a conversion, and how long customers have to do it after entering.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <Field label="Conversion goal" error={errors.goalEvent}>
              <FieldSelect value={settings.goalEvent} onChange={(v) => patch({ goalEvent: v })} options={EVENT_OPTIONS} placeholder="Choose the goal event" />
            </Field>
            <Field label="Conversion window" error={errors.goalWindow}>
              <div className="flex max-w-xs gap-2">
                <Input type="number" min={1} aria-label="Conversion window amount" value={settings.goalWindowAmount} onChange={(e) => patch({ goalWindowAmount: Number(e.target.value) })} />
                <FieldSelect aria-label="Conversion window unit" value={settings.goalWindowUnit} onChange={(v) => patch({ goalWindowUnit: v })} options={TIME_UNITS} />
              </div>
            </Field>
            {summaryLine(`A customer converts when they do "${settings.goalEvent || '…'}" within ${settings.goalWindowAmount} ${settings.goalWindowUnit} of entering. Revenue from those orders is attributed to this journey.`)}
          </CardContent>
          {footer(3)}
        </Card>
      )}

      {step === 4 && (
        <Card className="max-w-3xl">
          <CardHeader>
            <CardTitle>Exit criteria</CardTitle>
            <CardDescription>When a customer leaves the journey early, for example as soon as they place an order.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="space-y-2">
              <Label id="exit-events-label">Exit the journey when the customer does</Label>
              <div role="group" aria-labelledby="exit-events-label" className="grid gap-x-2 sm:grid-cols-2">
                {EVENT_OPTIONS.map((ev) => (
                  <Label key={ev} className="flex min-h-9 items-center gap-2 rounded-md px-2 font-normal hover:bg-muted">
                    <Checkbox
                      checked={settings.exitEvents.includes(ev)}
                      onCheckedChange={(c) => patch({ exitEvents: c ? [...settings.exitEvents, ev] : settings.exitEvents.filter((x) => x !== ev) })}
                    />
                    {ev}
                  </Label>
                ))}
              </div>
            </div>
            <div className="flex items-center justify-between gap-4 border-t pt-5">
              <div><Label htmlFor="sw-exit-goal">Exit when the goal is reached</Label><p className="text-xs text-muted-foreground">Customers who convert stop receiving messages.</p></div>
              <Switch id="sw-exit-goal" checked={settings.exitOnGoal} onCheckedChange={(v) => patch({ exitOnGoal: v })} />
            </div>
            {summaryLine(settings.exitEvents.length || settings.exitOnGoal
              ? `Customers leave as soon as they ${[...settings.exitEvents.map((e) => `do "${e}"`), ...(settings.exitOnGoal ? [`reach the goal "${settings.goalEvent}"`] : [])].join(' or ')}.`
              : 'No early exit. Customers leave when they reach an Exit block or the end of a path.')}
          </CardContent>
          {footer(4)}
        </Card>
      )}

      {step === 5 && (
        <Card className="max-w-3xl">
          <CardHeader>
            <CardTitle>Schedule</CardTitle>
            <CardDescription>When the journey runs, in which time zone, and when messages are held back.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Start date" error={errors.startDate}><Input type="date" value={settings.startDate} onChange={(e) => patch({ startDate: e.target.value })} /></Field>
              <Field label="End date (optional)" error={errors.endDate} hint="Leave empty to run until you pause it."><Input type="date" value={settings.endDate} onChange={(e) => patch({ endDate: e.target.value })} /></Field>
            </div>
            <Field label="Time zone"><FieldSelect value={settings.timezone} onChange={(v) => patch({ timezone: v })} options={TIMEZONES} /></Field>
            <div className="space-y-4 border-t pt-5">
              <div className="flex items-center justify-between gap-4">
                <div><Label htmlFor="sw-quiet">Quiet hours</Label><p className="text-xs text-muted-foreground">No marketing messages in this window. They wait until morning. Order updates are not held.</p></div>
                <Switch id="sw-quiet" checked={settings.quietHoursOn} onCheckedChange={(v) => patch({ quietHoursOn: v })} />
              </div>
              {settings.quietHoursOn && (
                <div className="grid max-w-sm grid-cols-2 gap-3">
                  <Field label="From" error={errors.quiet}><Input type="time" value={settings.quietStart} onChange={(e) => patch({ quietStart: e.target.value })} /></Field>
                  <Field label="Until"><Input type="time" value={settings.quietEnd} onChange={(e) => patch({ quietEnd: e.target.value })} /></Field>
                </div>
              )}
            </div>
            {summaryLine(`Runs from ${fmtDate(settings.startDate)} ${settings.endDate ? `to ${fmtDate(settings.endDate)}` : 'with no end date'} (${TIMEZONES.find((t) => t.value === settings.timezone)?.label}). ${settings.quietHoursOn ? `Marketing messages are held between ${fmtTime(settings.quietStart)} and ${fmtTime(settings.quietEnd)}.` : 'Quiet hours are off.'}`)}
          </CardContent>
          {footer(5)}
        </Card>
      )}

      {step === 6 && journeyId && (
        !builder.data ? (builder.error ? <ErrorState title="Could not load the builder" description={builder.error} onRetry={builder.reload} /> : <Skeleton className="h-96 w-full" />) : (
          <div className="space-y-4">
            <JourneyEditor rec={builder.data} onReload={builder.reload} heightClass="h-[640px]" onPublished={() => router.push(`/journeys/${journeyId}`)} />
            <div className="flex justify-between">
              <Button variant="outline" onClick={() => setStep(5)}>Back</Button>
              <Button variant="outline" nativeButton={false} render={<Link href="/journeys" />}>Done, back to journeys</Button>
            </div>
          </div>
        )
      )}
    </div>
  )
}

export default function JourneyWizardPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <Wizard />
    </Suspense>
  )
}
