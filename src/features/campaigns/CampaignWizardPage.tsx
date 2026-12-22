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
import { ChannelBadge, channelMeta, SHOWN_CHANNELS } from '@/components/app/channel'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { CampaignType, Channel } from '@/data/types'
import { api, useApiQuery } from '@/lib/api-client'
import { CampaignOptionsProvider, FormSkeleton, problemStep, publishRequest, useCampaignOptions, type CampaignDetail } from './api'
import {
  STEPS, draftStore, emptyDraft, getSegment, mergeDraft, reachFor, typeMeta, validateStep, type CampaignDraft, type Errors,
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

interface Initial { draft: CampaignDraft; saved: boolean[]; step: number; aiPrompt?: string; campaignId: string | null; rejection?: string }

function Wizard({ channel, initial }: { channel: Channel; initial: Initial }) {
  const router = useRouter()
  const { segments, templates } = useCampaignOptions()
  const [campaignId, setCampaignId] = useState<string | null>(initial.campaignId)
  const [draft, setDraft] = useState<CampaignDraft>(initial.draft)
  const [saved, setSaved] = useState<boolean[]>(initial.saved)
  const [step, setStep] = useState(initial.step)
  const [saving, setSaving] = useState(false)
  const [errors, setErrors] = useState<Errors>({})
  const [nameError, setNameError] = useState('')
  const [issues, setIssues] = useState<{ step: number; message: string }[]>([])
  const [publishing, setPublishing] = useState(false)
  const [attempted, setAttempted] = useState(false)

  const segment = getSegment(draft.segment.segmentId, segments)
  const audience = reachFor(segment, channel)

  // Scroll to top when the step changes.
  useEffect(() => { window.scrollTo?.({ top: 0 }); document.querySelector('main')?.scrollTo?.({ top: 0 }) }, [step])

  // After a failed save, keep validation live so messages clear as fields are fixed.
  useEffect(() => {
    if (attempted) setErrors(validateStep(step, draft, segments, templates))
  }, [attempted, draft, step, segments, templates])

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

  /** Saves the wizard state (creates the campaign on the first save). Returns the campaign id, or null after showing the error. */
  async function persist(nextSaved: boolean[], nextStep: number): Promise<string | null> {
    const body = { draft, saved: nextSaved, step: nextStep, ...(initial.aiPrompt ? { aiPrompt: initial.aiPrompt } : {}) }
    if (campaignId) {
      const r = await api.patch<unknown>(`/api/admin/campaigns/${campaignId}`, body)
      if (!r.ok) { toast.error(r.error); return null }
      return campaignId
    }
    const r = await api.post<{ id: string }>('/api/admin/campaigns', body)
    if (!r.ok) { toast.error(r.error); return null }
    setCampaignId(r.data.id)
    return r.data.id
  }

  async function saveAndContinue() {
    if (!draft.name.trim()) { setNameError('Campaign name should not be empty.'); return }
    const e = validateStep(step, draft, segments, templates)
    if (Object.keys(e).length) {
      setErrors(e)
      setAttempted(true)
      toast.error(`${STEPS[step]} step was not saved. Fix ${Object.keys(e).length} field${Object.keys(e).length === 1 ? '' : 's'} marked in red.`)
      return
    }
    setErrors({})
    setAttempted(false)
    const nextSaved = saved.map((v, i) => (i === step ? true : v))
    setSaving(true)
    const id = await persist(nextSaved, step + 1)
    setSaving(false)
    if (!id) return
    setSaved(nextSaved)
    toast.success(`${STEPS[step]} step saved`)
    setStep(step + 1)
  }

  async function saveDraftAndExit() {
    if (!draft.name.trim()) { setNameError('Campaign name should not be empty.'); return }
    setSaving(true)
    const id = await persist(saved, step)
    setSaving(false)
    if (!id) return
    toast.success('Draft saved. Pick it up from the Campaigns list.')
    router.push('/campaigns')
  }

  async function publish() {
    const found: { step: number; message: string }[] = []
    for (let i = 0; i < 4; i++) found.push(...firstErrors(i, validateStep(i, draft, segments, templates)))
    if (!draft.name.trim()) found.unshift({ step: 0, message: 'Campaign name should not be empty.' })
    setIssues(found)
    if (found.length || saved.slice(0, 4).some((v) => !v)) return
    setPublishing(true)
    const id = await persist([true, true, true, true, true], 4)
    if (!id) { setPublishing(false); return }
    const r = await publishRequest(id)
    if (!r.ok) {
      setPublishing(false)
      setIssues((r.problems.length ? r.problems : [r.error]).map((message) => ({ step: problemStep(message), message })))
      toast.error(r.problems.length ? 'The campaign is not ready to publish. See the list on the right.' : r.error)
      return
    }
    toast.success(
      r.data.needsApproval ? 'Sent for manager approval. It will send once approved.' : draft.type === 'event' ? 'Campaign published and live.' : 'Campaign scheduled. It will send at the time you chose.',
    )
    router.push('/campaigns')
  }

  const stepProps: StepProps = { draft, errors, patch, segments, audience, goToStep: goTo }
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
        title={`${campaignId ? 'Edit' : 'Create'} ${label} campaign`}
        description="Complete each step and save it. Drafts can be left and finished later."
        actions={
          <>
            <Button variant="outline" onClick={saveDraftAndExit} disabled={saving || publishing}>Save draft and exit</Button>
          </>
        }
      />

      {initial.rejection && (
        <Alert className="mb-6">
          <AlertTitle>A manager sent this campaign back</AlertTitle>
          <AlertDescription>{initial.rejection}</AlertDescription>
        </Alert>
      )}

      <SectionCard className="mb-6">
        <div className="flex flex-wrap items-start gap-4">
          <Field label="Campaign name" htmlFor="campaign-name" error={nameError} className="min-w-64 flex-1">
            <Input id="campaign-name" value={draft.name} onChange={(e) => { setDraft((d) => ({ ...d, name: e.target.value })); setNameError('') }} aria-invalid={!!nameError || undefined} />
          </Field>
          <div className="flex flex-wrap items-center gap-2 pt-6">
            <Badge variant="outline">Draft</Badge>
            <ChannelBadge channel={channel} />
            <Badge variant="secondary">{typeMeta[draft.type].label}</Badge>
            {initial.aiPrompt && <Badge variant="outline" title={initial.aiPrompt}>Written by the Assistant</Badge>}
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
          <Button onClick={saveAndContinue} disabled={saving}>{saving ? 'Saving...' : 'Save and continue'}</Button>
        ) : (
          <p className="text-sm text-muted-foreground">Publish from the summary panel when you are ready.</p>
        )}
      </div>
    </>
  )
}

/** Works out the starting state: a saved campaign (?edit=), an Assistant draft (?ai=1), a preset segment (?segment=), or a blank draft. */
function WizardLoader({ channel }: { channel: Channel }) {
  const search = useSearchParams()
  const editId = search.get('edit')
  const { segments } = useCampaignOptions()
  const detail = useApiQuery<CampaignDetail>(editId ? `/api/admin/campaigns/${editId}` : null)
  const back = <Button nativeButton={false} render={<Link href="/campaigns" />}>Open campaigns</Button>

  const [fresh] = useState<Initial | null>(() => {
    if (editId) return null
    const snap = search.get('ai') ? draftStore.takePending(channel) : undefined
    if (snap) return { draft: snap.draft, saved: snap.saved, step: snap.step, aiPrompt: snap.aiPrompt, campaignId: null }
    const d = emptyDraft(channel)
    const preset = search.get('segment')
    if (preset && getSegment(preset, segments)) d.segment.segmentId = preset
    return { draft: d, saved: [false, false, false, false, false], step: 0, campaignId: null }
  })

  if (fresh) return <Wizard key="new" channel={channel} initial={fresh} />
  if (detail.loading || (!detail.data && !detail.error)) return <FormSkeleton />
  if (detail.error || !detail.data) {
    return <SectionCard><ErrorState title="Could not open this campaign" description={detail.error ?? undefined} onRetry={detail.reload} action={undefined} /></SectionCard>
  }
  const d = detail.data
  if (d.campaign.channel !== channel) {
    return <SectionCard><ErrorState title={`This is a ${channelMeta[d.campaign.channel].label} campaign`} description="Open it from the campaign list to edit it." action={back} /></SectionCard>
  }
  if (!d.editable) {
    return (
      <SectionCard>
        <ErrorState
          title={`A ${d.status.replace(/_/g, ' ')} campaign cannot be edited`}
          description="Pause or cancel it first, or duplicate it to start a new draft."
          action={<Button nativeButton={false} render={<Link href={`/campaigns/${d.campaign.id}`} />}>Open the report</Button>}
        />
      </SectionCard>
    )
  }
  const stored = mergeDraft(emptyDraft(channel), d.draft)
  return (
    <Wizard
      key={d.campaign.id} channel={channel}
      initial={{ draft: stored, saved: d.saved, step: d.step, aiPrompt: d.aiPrompt ?? undefined, campaignId: d.campaign.id, rejection: d.campaign.rejectionReason }}
    />
  )
}

export default function CampaignWizardPage() {
  const params = useParams<{ channel: string }>()
  const channel = params.channel
  if (!isChannel(channel) || !SHOWN_CHANNELS.includes(channel)) {
    return (
      <>
        <PageHeader title="Create campaign" />
        <SectionCard>
          <ErrorState
            title="This channel does not exist"
            description={`"${channel}" is not a channel. Open the campaign list and choose Email, SMS, WhatsApp or Web pop-up.`}
            action={<Button nativeButton={false} render={<Link href="/campaigns" />}>Open campaigns</Button>}
          />
        </SectionCard>
      </>
    )
  }
  return (
    <Suspense fallback={<FormSkeleton />}>
      <CampaignOptionsProvider>
        <WizardLoader key={channel} channel={channel} />
      </CampaignOptionsProvider>
    </Suspense>
  )
}
