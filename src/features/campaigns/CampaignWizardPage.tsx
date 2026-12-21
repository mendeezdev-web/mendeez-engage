"use client"

import { Suspense, useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import { ArrowLeft, CalendarClock, Repeat, Zap } from 'lucide-react'
import { toast } from 'sonner'
import { ErrorState } from '@/components/app/error-state'
import { PageHeader } from '@/components/app/page-header'
import { SectionCard } from '@/components/app/section-card'
import { Stepper } from '@/components/app/stepper'
import { Tile } from '@/components/app/tile'
import { ChannelBadge, channelMeta } from '@/components/app/channel'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import type { Campaign, CampaignType, Channel } from '@/data/types'
import { TODAY_ISO } from '@/lib/dates'
import {
  STEPS, campaignActions, draftStore, emptyDraft, triggerLabel, getSegment, newCampaignId, reachFor, typeMeta, validateStep, fmtTime,
  useCampaigns, useCustomSegments, type CampaignDraft, type Errors,
} from './data'
import { Field } from './kit'
import ContentStep from './steps/ContentStep'
import GoalsStep from './steps/GoalsStep'
import ReviewStep from './steps/ReviewStep'
import ScheduleStep from './steps/ScheduleStep'
import SegmentStep from './steps/SegmentStep'
import type { StepProps } from './steps/types'

const TYPE_ICONS = { 'one-time': CalendarClock, event: Zap, periodic: Repeat }
const PATCH_STEP = { segment: 0, goals: 1, content: 2, schedule: 3 } as const

function isChannel(v: string): v is Channel {
  return v in channelMeta
}

function firstErrors(step: number, errors: Errors) {
  return Object.values(errors).map((message) => ({ step, message }))
}

function Wizard({ channel }: { channel: Channel }) {
  const router = useRouter()
  const search = useSearchParams()
  const editId = search.get('edit')
  const presetSegment = search.get('segment')
  const all = useCampaigns()
  const customSegments = useCustomSegments()
  const editing = editId ? all.find((c) => c.id === editId) : undefined

  const snapshot = useState(() => (editId ? draftStore.get(editId) : search.get('ai') ? draftStore.takePending(channel) : undefined))[0]

  const [draft, setDraft] = useState<CampaignDraft>(() => {
    if (snapshot) return snapshot.draft
    const d = emptyDraft(channel)
    if (editing) {
      d.name = editing.name
      d.type = editing.type
      d.segment.segmentId = editing.segmentId
    } else if (presetSegment && getSegment(presetSegment, customSegments)) {
      d.segment.segmentId = presetSegment
    }
    return d
  })
  const [saved, setSaved] = useState<boolean[]>(snapshot?.saved ?? [false, false, false, false, false])
  const [step, setStep] = useState(snapshot?.step ?? 0)
  const [errors, setErrors] = useState<Errors>({})
  const [nameError, setNameError] = useState('')
  const [issues, setIssues] = useState<{ step: number; message: string }[]>([])
  const [publishing, setPublishing] = useState(false)
  const [attempted, setAttempted] = useState(false)

  const segment = getSegment(draft.segment.segmentId, customSegments)
  const audience = reachFor(segment, channel)

  // Scroll to top when the step changes.
  useEffect(() => { window.scrollTo?.({ top: 0 }); document.querySelector('main')?.scrollTo?.({ top: 0 }) }, [step])

  // After a failed save, keep validation live so messages clear as fields are fixed.
  useEffect(() => {
    if (attempted) setErrors(validateStep(step, draft, customSegments))
  }, [attempted, draft, step, customSegments])

  const patch: StepProps['patch'] = (key, value) => {
    setDraft((d) => ({ ...d, [key]: { ...(d[key] as object), ...value } }))
    setSaved((s) => s.map((v, i) => (i === PATCH_STEP[key] || i === 4 ? false : v)))
    setIssues([])
  }

  function canOpen(i: number) {
    for (let k = 0; k < i; k++) if (!saved[k]) return false
    return true
  }
  function goTo(i: number) {
    if (i <= step || canOpen(i)) { setStep(i); setErrors({}); setAttempted(false) }
    else toast.error(`Save the ${STEPS[step].toLowerCase()} step first.`)
  }

  function saveAndContinue() {
    if (!draft.name.trim()) { setNameError('Campaign name should not be empty.'); return }
    const e = validateStep(step, draft, customSegments)
    if (Object.keys(e).length) {
      setErrors(e)
      setAttempted(true)
      toast.error(`${STEPS[step]} step was not saved. Fix ${Object.keys(e).length} field${Object.keys(e).length === 1 ? '' : 's'} marked in red.`)
      return
    }
    setErrors({})
    setAttempted(false)
    setSaved((s) => s.map((v, i) => (i === step ? true : v)))
    toast.success(`${STEPS[step]} step saved`)
    setStep(step + 1)
  }

  function buildCampaign(status: Campaign['status']): Campaign {
    const s = draft.schedule
    let sendAt: string | undefined
    if (draft.type === 'one-time' && s.date && s.time) sendAt = `${s.date} ${s.time}`
    if (draft.type === 'event' && s.triggerEvent) sendAt = `When: ${triggerLabel(s)}`
    if (draft.type === 'periodic') sendAt = `${s.repeat === 'daily' ? 'Every day' : s.repeat === 'weekly' ? `Every ${s.weekday}` : `Every ${s.customEveryDays} days`} ${fmtTime(s.time)}`
    return {
      id: editing?.id ?? newCampaignId(),
      name: draft.name.trim() || 'Untitled campaign',
      channel,
      type: (draft.type ?? 'one-time') as CampaignType,
      status,
      sendAt,
      createdBy: editing?.createdBy ?? 'You',
      createdAt: editing?.createdAt ?? TODAY_ISO,
      segmentId: draft.segment.segmentId,
      audience,
      sent: editing?.sent ?? 0, delivered: editing?.delivered ?? 0, opened: editing?.opened ?? 0, clicked: editing?.clicked ?? 0,
      conversions: editing?.conversions ?? 0, revenue: editing?.revenue ?? 0, cost: editing?.cost ?? 0,
    }
  }

  function persist(c: Campaign, done = false) {
    if (editing) campaignActions.update(c.id, c)
    else campaignActions.add(c)
    draftStore.save(c.id, { draft, saved: done ? [true, true, true, true, true] : saved, step: done ? 4 : step, aiPrompt: snapshot?.aiPrompt })
  }

  function saveDraftAndExit() {
    if (!draft.name.trim()) { setNameError('Campaign name should not be empty.'); return }
    persist(buildCampaign('draft'))
    toast.success('Draft saved with all steps. Pick it up from the Campaigns list. This preview forgets drafts when you reload.')
    router.push('/campaigns')
  }

  function publish() {
    const found: { step: number; message: string }[] = []
    for (let i = 0; i < 4; i++) found.push(...firstErrors(i, validateStep(i, draft, customSegments)))
    if (!draft.name.trim()) found.unshift({ step: 0, message: 'Campaign name should not be empty.' })
    setIssues(found)
    if (found.length || saved.slice(0, 4).some((v) => !v)) return
    setPublishing(true)
    const needsApproval = audience > draft.schedule.approvalThreshold
    const status: Campaign['status'] = needsApproval ? 'pending-approval' : draft.type === 'event' ? 'active' : 'scheduled'
    persist(buildCampaign(status), true)
    toast.success(needsApproval ? 'Sent for manager approval. It will send once approved.' : draft.type === 'event' ? 'Campaign published and live.' : 'Campaign published and scheduled.')
    router.push('/campaigns')
  }

  const stepProps: StepProps = { draft, errors, patch, customSegments, audience, goToStep: goTo }
  const errorCount = Object.keys(errors).length
  const label = channelMeta[channel].label

  /* ---- type chooser ---- */
  if (!draft.type) {
    return (
      <>
        <PageHeader
          title={`New ${label} campaign`}
          description="Choose how this campaign sends. The same three types exist for every channel."
          actions={<Button variant="outline" nativeButton={false} render={<Link href="/campaigns" />}><ArrowLeft /> Back to campaigns</Button>}
        />
        <div className="grid gap-4 md:grid-cols-3">
          {(Object.keys(typeMeta) as CampaignType[]).map((t) => {
            const Icon = TYPE_ICONS[t]
            const recommended = channel === 'popup' && t === 'event'
            return (
              <Tile key={t} selected={draft.type === t} onClick={() => setDraft((d) => ({ ...d, type: t }))} className="flex h-full flex-col gap-1 p-4">
                <Icon className="mb-1 size-5 text-muted-foreground" aria-hidden />
                <span className="flex items-center gap-2 text-sm font-medium">{typeMeta[t].label}{recommended && <Badge>Recommended</Badge>}</span>
                <span className="text-muted-foreground">{typeMeta[t].description}</span>
                <span className="mt-2 text-xs text-muted-foreground">
                  {t === 'one-time' && 'For example: a launch announcement on Friday at 7 pm.'}
                  {t === 'event' && (channel === 'popup' ? 'For example: the new-customer acquisition pop-up.' : 'For example: a thank-you after each order.')}
                  {t === 'periodic' && 'For example: weekly bestsellers every Friday.'}
                </span>
              </Tile>
            )
          })}
        </div>
      </>
    )
  }

  return (
    <>
      <PageHeader
        title={`${editing ? 'Edit' : 'Create'} ${label} campaign`}
        description="Complete each step and save it. Drafts can be left and finished later."
        actions={
          <>
            <Button variant="outline" onClick={saveDraftAndExit}>Save draft and exit</Button>
          </>
        }
      />

      <SectionCard className="mb-6">
        <div className="flex flex-wrap items-start gap-4">
          <Field label="Campaign name" htmlFor="campaign-name" error={nameError} className="min-w-64 flex-1">
            <Input id="campaign-name" value={draft.name} onChange={(e) => { setDraft((d) => ({ ...d, name: e.target.value })); setNameError('') }} aria-invalid={!!nameError || undefined} />
          </Field>
          <div className="flex flex-wrap items-center gap-2 pt-6">
            <Badge variant="outline">Draft</Badge>
            <ChannelBadge channel={channel} />
            <Badge variant="secondary">{typeMeta[draft.type].label}</Badge>
            {snapshot?.aiPrompt && <Badge variant="outline" title={snapshot.aiPrompt}>Written by the Assistant</Badge>}
            <Button variant="ghost" onClick={() => { setDraft((d) => ({ ...d, type: null })); setSaved([false, false, false, false, false]); setStep(0) }}>Change type</Button>
          </div>
        </div>
      </SectionCard>

      <Stepper label="Campaign steps" current={step} steps={STEPS.map((label, i) => ({ label, done: saved[i], disabled: !(i <= step || canOpen(i)) }))} onSelect={goTo} />

      {errorCount > 0 && (
        <Alert variant="destructive" className="mb-6">
          <AlertTitle>This step was not saved</AlertTitle>
          <AlertDescription>Fix the {errorCount} field{errorCount === 1 ? '' : 's'} marked in red, then save again.</AlertDescription>
        </Alert>
      )}

      {step === 0 && <SegmentStep {...stepProps} />}
      {step === 1 && <GoalsStep {...stepProps} />}
      {step === 2 && <ContentStep {...stepProps} />}
      {step === 3 && <ScheduleStep {...stepProps} />}
      {step === 4 && <ReviewStep {...stepProps} saved={saved} onPublish={publish} issues={issues} publishing={publishing} />}

      <div className="mt-6 flex items-center justify-between border-t pt-4">
        <Button variant="outline" disabled={step === 0} onClick={() => goTo(step - 1)}><ArrowLeft /> Back</Button>
        {step < 4 ? (
          <Button onClick={saveAndContinue}>Save and continue</Button>
        ) : (
          <p className="text-sm text-muted-foreground">Publish from the summary panel when you are ready.</p>
        )}
      </div>
    </>
  )
}

export default function CampaignWizardPage() {
  const params = useParams<{ channel: string }>()
  const channel = params.channel
  if (!isChannel(channel)) {
    return (
      <>
        <PageHeader title="Create campaign" />
        <SectionCard>
          <ErrorState
            title="This channel does not exist"
            description={`"${channel}" is not a channel. Open the campaign list and choose Email, SMS, WhatsApp, Web push or Web pop-up.`}
            action={<Button nativeButton={false} render={<Link href="/campaigns" />}>Open campaigns</Button>}
          />
        </SectionCard>
      </>
    )
  }
  return (
    <Suspense fallback={<div aria-busy="true" aria-label="Loading campaign form" className="space-y-4"><Skeleton className="h-8 w-64" /><Skeleton className="h-24 w-full" /><Skeleton className="h-80 w-full" /></div>}>
      <Wizard key={channel} channel={channel} />
    </Suspense>
  )
}
