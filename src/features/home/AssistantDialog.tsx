"use client"

import { TODAY } from '@/lib/dates'
import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { channelMeta } from '@/components/app/channel'
import { Field } from '@/components/app/field'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { segments } from '@/data/collections'
import { fmtNum } from '@/lib/format'
import type { Channel } from '@/data/types'
import { RULE_DEFAULTS } from '@/data/rates'
import { interpret, suggestName } from '@/features/audience/ai'
import { computeAudience, ruleText } from '@/features/audience/rules'
import { saveSegment } from '@/features/audience/store'
import { draftStore, emptyDraft, isUrdu, smsStats } from '@/features/campaigns/data'
import { ToggleRow } from '@/features/settings/shared'
import { textProps } from './urdu'
import { SimpleSelect } from '@/components/app/simple-select'

const keywordSegments: [RegExp, string][] = [
  [/win.?back|haven.t (ordered|bought)|miss|60\+?\s*days/i, 's10'],
  [/lapsed|stopp|inactive/i, 's5'],
  [/at.?risk|slipping/i, 's4'],
  [/vip|top|best customers|spend the most|big spend/i, 's3'],
  [/cart|abandon/i, 's6'],
  [/new (customer|subscriber|signup)|first order|welcome/i, 's1'],
  [/never bought|signed up|subscribers?/i, 's9'],
  [/cod|refus|return/i, 's7'],
  [/repeat|loyal|3\+|again/i, 's2'],
]

const steps = ['Reading your brief', 'Matching customers', 'Choosing channel and timing', 'Writing a first draft']
const tones = ['Friendly', 'Urgent', 'Short'] as const

function pickSegment(audience: string, launch: string) {
  const text = `${audience} ${launch}`
  const hit = keywordSegments.find(([re]) => re.test(text))
  return segments.find((s) => s.id === (hit ? hit[1] : 's2')) ?? segments[0]
}

/** Per-channel first draft. SMS has no opt-out line in the text because the wizard adds it. */
function writeDraft(launch: string, tone: (typeof tones)[number], channel: Channel) {
  const topic = launch.trim().replace(/[.!?]+$/, '') || 'our latest collection'
  const short = topic.length > 60 ? `${topic.slice(0, 57)}...` : topic
  if (tone === 'Urgent') return `Hi {{name}}, last chance: ${short}. Offer ends in 48 hours. Shop now {{link}}`
  if (tone === 'Short') return `{{name}}, ${short}. Shop now {{link}}`
  return channel === 'push' ? `We have something new for you: ${short}` : `Hi {{name}}, we have something new for you: ${short}. Take a look and let us know what you think {{link}}`
}

const dayISO = (n: number) => new Date(TODAY + n * 86_400_000).toISOString().slice(0, 10)
const SEND_TIMES: Record<string, { date: string; time: string; smart: boolean }> = {
  'Today 7:00 PM': { date: dayISO(0), time: '19:00', smart: false },
  'Tomorrow 12:00 PM': { date: dayISO(1), time: '12:00', smart: false },
  'Tomorrow 7:00 PM': { date: dayISO(1), time: '19:00', smart: false },
  'Smart Send (best time per customer)': { date: dayISO(1), time: '19:00', smart: true },
}
const looksLikeFlow = (t: string) => /abandon|after (an? )?(order|purchase)|welcome|win.?back|journey|flow|every time|when (a )?customer|automatic/i.test(t)

export function AssistantDialog({ open, onOpenChange, launch, audience }: { open: boolean; onOpenChange: (o: boolean) => void; launch: string; audience: string }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Campaign assistant</DialogTitle>
          <DialogDescription>Here is a first draft based on your brief. Adjust anything before creating the campaign.</DialogDescription>
        </DialogHeader>
        {open && <AssistantBody launch={launch} audience={audience} onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  )
}

function AssistantBody({ launch, audience, onClose }: { launch: string; audience: string; onClose: () => void }) {
  const router = useRouter()
  const [step, setStep] = useState(0)
  const ready = step >= steps.length
  const brief = (audience.trim() || launch).trim()
  // Run the brief through the same engine as the segment builder, so the rules and the count are real.
  const aiReply = useMemo(() => (isUrdu(brief) ? null : interpret(brief, [])), [brief])
  const aiRules = aiReply?.rules && aiReply.rules.length ? aiReply.rules : null
  const aiAudience = useMemo(() => (aiRules ? computeAudience(aiRules) : null), [aiRules])
  const fallback = useMemo(() => pickSegment(audience, launch), [audience, launch])
  const [segmentId, setSegmentId] = useState<string>(aiRules ? 'ai' : fallback.id)
  const [channel, setChannel] = useState<Channel>('whatsapp')
  const [tone, setTone] = useState<(typeof tones)[number]>('Friendly')
  const [message, setMessage] = useState(() => writeDraft(launch, 'Friendly', 'whatsapp'))
  const [sendTime, setSendTime] = useState('Today 7:00 PM')
  const [voucher, setVoucher] = useState(true)
  const [ab, setAb] = useState(true)

  useEffect(() => {
    if (ready) return
    const t = setTimeout(() => setStep((s) => s + 1), 550)
    return () => clearTimeout(t)
  }, [step, ready])

  const seed = segments.find((s) => s.id === segmentId)
  const useAi = segmentId === 'ai' && !!aiRules && !!aiAudience
  const total = useAi ? aiAudience.total : (seed ?? fallback).size
  const reach = useAi
    ? (channel === 'popup' ? aiAudience.total : channel === 'push' ? aiAudience.reach.push : aiAudience.reach[channel])
    : channel === 'popup' ? (seed ?? fallback).size : (seed ?? fallback).reach[channel]
  const sms = smsStats(message, true)

  const regenerate = (nextTone = tone, nextChannel = channel) => {
    setMessage(writeDraft(launch, nextTone, nextChannel))
    toast.success('Draft rewritten')
  }

  if (!ready) {
    return (
      <div className="space-y-4 py-2">
        <Progress aria-label="Drafting progress" value={((step + 1) / steps.length) * 100} />
        <ul className="space-y-2 text-sm" aria-live="polite">
          {steps.map((s, i) => (
            <li key={s} className={i <= step ? 'text-foreground' : 'text-muted-foreground'}>{i < step ? 'Done · ' : i === step ? 'Working · ' : ''}{s}</li>
          ))}
        </ul>
        <Skeleton className="h-20 w-full" />
      </div>
    )
  }

  /** Build a real campaign draft and hand it to the wizard. */
  function createCampaign() {
    let segId = segmentId
    if (useAi && aiRules) {
      const def = saveSegment({ name: `AI: ${suggestName(aiRules) || 'Assistant audience'}`, description: `Built by the AI assistant from: "${brief}"`, rules: aiRules })
      segId = def.id
    }
    const when = SEND_TIMES[sendTime]
    const d = emptyDraft(channel)
    d.name = (launch.trim() || 'AI campaign').slice(0, 60)
    d.type = 'one-time'
    d.segment = { segmentId: segId, smartSend: when.smart || d.segment.smartSend }
    d.schedule = { ...d.schedule, date: when.date, time: when.time, throttle: total > 20_000, abEnabled: ab, abVersions: 2, abVariants: [message, writeDraft(launch, tone === 'Short' ? 'Urgent' : 'Short', channel), '', ''] }
    const topic = launch.trim().replace(/[.!?]+$/, '') || 'Our latest collection'
    if (channel === 'sms') d.content.sms = { ...d.content.sms, text: message, optOut: true }
    if (channel === 'email') d.content.email = { ...d.content.email, subject: topic.slice(0, 80), preheader: 'Open to see what is new', voucher, voucherExpiryDays: 5 }
    if (channel === 'push') d.content.push = { ...d.content.push, title: topic.slice(0, 60), message: message.slice(0, 170) }
    if (channel === 'popup') d.content.popup = { ...d.content.popup, popupName: topic.slice(0, 50) }
    draftStore.setPending(channel, { draft: d, saved: [false, false, false, false, false], step: 0, aiPrompt: brief || launch })
    toast.success('Draft prepared by the AI assistant. Review each step before publishing.')
    onClose()
    router.push(`/campaigns/new/${channel}?ai=1&segment=${segId}`)
  }

  const segmentOptions = [
    ...(aiRules ? [{ value: 'ai', label: 'Built from your brief' }] : []),
    ...segments.map((s) => ({ value: s.id, label: s.name })),
  ]

  return (
    <>
      <div className="space-y-4">
        <div className="rounded-md bg-muted p-3 text-sm">
          <p className="text-xs text-muted-foreground">Your brief</p>
          <p {...textProps(launch, "mt-1")}>{launch.trim() || 'A new campaign'}</p>
          {audience.trim() && <p className="mt-1 text-muted-foreground">Audience: <bdi {...textProps(audience)}>{audience.trim()}</bdi></p>}
        </div>

        {!aiRules && (
          <Alert>
            <AlertDescription>
              {isUrdu(brief) ? 'The assistant reads audience rules in English only, so it chose the closest ready-made segment. Change it below.' : 'No rules could be read from the brief, so the closest ready-made segment is selected. Change it below.'}
            </AlertDescription>
          </Alert>
        )}

        <div className="grid grid-cols-2 gap-3">
          <Field label="Audience">
            <SimpleSelect aria-label="Audience" className="w-full" value={segmentId} onChange={setSegmentId} options={segmentOptions} />
          </Field>
          <Field label="Channel">
            <SimpleSelect
              aria-label="Channel"
              className="w-full"
              value={channel}
              onChange={(v) => {
                setChannel(v as Channel)
                setMessage(writeDraft(launch, tone, v as Channel))
              }}
              options={(Object.keys(channelMeta) as Channel[]).map((c) => ({ value: c, label: channelMeta[c].label }))}
            />
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge variant="secondary">{fmtNum(total)} customers</Badge>
          <Badge variant="outline">{fmtNum(reach)} reachable on {channelMeta[channel].label}</Badge>
          <span className="text-xs text-muted-foreground">{useAi ? 'Counted live from your customer data.' : (seed ?? fallback).description}</span>
        </div>
        {useAi && aiRules && <div className="flex flex-wrap gap-1">{aiRules.map((r) => <Badge key={r.id} variant="outline">{ruleText(r)}</Badge>)}</div>}

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <Label htmlFor="ai-message">Draft message</Label>
            <div className="flex items-center gap-1">
              <SimpleSelect aria-label="Tone" className="w-32" value={tone} onChange={(v) => { setTone(v as (typeof tones)[number]); regenerate(v as (typeof tones)[number]) }} options={tones.map((t) => ({ value: t, label: t }))} />
              <Button variant="ghost" onClick={() => regenerate()}><RefreshCw /> Rewrite</Button>
            </div>
          </div>
          <Textarea id="ai-message" rows={4} value={message} onChange={(e) => setMessage(e.target.value)} {...textProps(message)} />
          {channel === 'whatsapp' && <p className="text-xs text-muted-foreground">WhatsApp needs an approved template outside the 24-hour window. Choose or map one in the Content step.</p>}
          {channel === 'sms' && <p className="text-xs text-muted-foreground">{sms.chars} characters · {sms.parts} SMS part{sms.parts === 1 ? '' : 's'} (limit {sms.perPart} per part, opt-out line included).</p>}
          {channel === 'email' && <p className="text-xs text-muted-foreground">The subject line comes from your brief. Pick or design the email in the Content step.</p>}
        </div>

        <div className="space-y-1.5">
          <Label>Suggested send time</Label>
          <SimpleSelect aria-label="Suggested send time" className="w-full" value={sendTime} onChange={setSendTime} options={Object.keys(SEND_TIMES).map((t) => ({ value: t, label: t }))} />
          <p className="text-xs text-muted-foreground">Evening slots had the highest reads over the last 30 days. Quiet hours ({RULE_DEFAULTS.quietFrom} to {RULE_DEFAULTS.quietTo}) are respected.</p>
        </div>

        <div className="space-y-3 border-t pt-4">
          <ToggleRow title="Test two versions (A/B)" description="Version B is a shorter rewrite. The winner goes to the rest of the audience."><Switch checked={ab} onCheckedChange={setAb} /></ToggleRow>
          {channel === 'email' && <ToggleRow title="Add a unique discount code" description="One code per customer, expires in 5 days."><Switch checked={voucher} onCheckedChange={setVoucher} /></ToggleRow>}
          {total > 20_000 && <p className="text-xs text-muted-foreground">This audience is large, so sending will be throttled in batches.</p>}
        </div>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        {looksLikeFlow(`${launch} ${audience}`) && (
          <Button variant="outline" onClick={() => { onClose(); router.push('/journeys/new') }}>Build as journey</Button>
        )}
        <Button
          variant="outline"
          onClick={() => {
            onClose()
            router.push(useAi ? '/audience/segments/new' : `/audience/segments/${(seed ?? fallback).id}`)
          }}
        >
          Edit audience
        </Button>
        <Button onClick={createCampaign}>Create campaign</Button>
      </DialogFooter>
    </>
  )
}
