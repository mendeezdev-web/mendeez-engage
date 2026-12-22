"use client"

import { TODAY } from '@/lib/dates'
import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Info, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { channelMeta } from '@/components/app/channel'
import { Field } from '@/components/app/field'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { fmtNum } from '@/lib/format'
import type { Channel } from '@/data/types'
import { RULE_DEFAULTS } from '@/data/rates'
import { interpret, suggestName } from '@/features/audience/ai'
import { ruleText } from '@/features/audience/rules'
import { previewAudience, saveSegment, useSegmentDefs, type Reach, type SegmentDef } from '@/features/audience/store'
import { draftStore, emptyDraft, isUrdu, smsStats } from '@/features/campaigns/data'
import { ToggleRow } from '@/features/settings/shared'
import { textProps } from './urdu'
import { SimpleSelect } from '@/components/app/simple-select'

// Closest ready-made segment for a brief, by the segment's name (ready-made segments are created with these names).
const keywordSegments: [RegExp, string][] = [
  [/win.?back|haven.t (ordered|bought)|miss|60\+?\s*days|lapsed|stopp|inactive/i, 'Lapsed'],
  [/at.?risk|slipping/i, 'At risk'],
  [/vip|top|best customers|spend the most|big spend/i, 'VIP'],
  [/cart|abandon/i, 'Cart abandoners'],
  [/new (customer|subscriber|signup)|first order|welcome/i, 'New customers'],
  [/never bought|signed up|subscribers?/i, 'Never bought'],
  [/cod|refus|return/i, 'High COD risk'],
  [/repeat|loyal|3\+|again/i, 'Repeat buyers'],
]

const tones = ['Friendly', 'Urgent', 'Short'] as const

function pickSegment(list: SegmentDef[], audience: string, launch: string): SegmentDef | undefined {
  const text = `${audience} ${launch}`
  const hit = keywordSegments.find(([re]) => re.test(text))
  return list.find((x) => x.name === (hit ? hit[1] : 'Repeat buyers')) ?? list[0]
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
          <DialogDescription>A first draft built from your brief with simple rules. Adjust anything before creating the campaign.</DialogDescription>
        </DialogHeader>
        {open && <AssistantBody launch={launch} audience={audience} onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  )
}

function AssistantBody({ launch, audience, onClose }: { launch: string; audience: string; onClose: () => void }) {
  const router = useRouter()
  const segs = useSegmentDefs()
  const brief = (audience.trim() || launch).trim()
  // The brief is read by keyword rules (the segment builder's reader), not by an AI model. The count comes from the server.
  const aiReply = useMemo(() => (isUrdu(brief) ? null : interpret(brief, [])), [brief])
  const aiRules = aiReply?.rules && aiReply.rules.length ? aiReply.rules : null
  const fallback = pickSegment(segs, audience, launch)
  const [segmentId, setSegmentId] = useState<string>(aiRules ? 'ai' : '')
  const [channel, setChannel] = useState<Channel>('whatsapp')
  const [tone, setTone] = useState<(typeof tones)[number]>('Friendly')
  const [message, setMessage] = useState(() => writeDraft(launch, 'Friendly', 'whatsapp'))
  const [sendTime, setSendTime] = useState('Today 7:00 PM')
  const [voucher, setVoucher] = useState(true)
  const [ab, setAb] = useState(true)
  const [busy, setBusy] = useState(false)
  const [ai, setAi] = useState<{ size: number; reach: Reach; complete: boolean } | null>(null)
  const [aiError, setAiError] = useState<string | null>(null)

  useEffect(() => {
    if (!aiRules) return
    let live = true
    void previewAudience(aiRules).then((r) => {
      if (!live) return
      if (r.ok) { setAi({ size: r.data.size, reach: r.data.reach, complete: r.data.complete }); setAiError(null) } else setAiError(r.error)
    })
    return () => { live = false }
  }, [aiRules])

  const effectiveId = segmentId || fallback?.id || ''
  const seed = segs.find((x) => x.id === effectiveId)
  const useAi = segmentId === 'ai' && !!aiRules && !!ai
  const total = useAi ? ai.size : seed?.size ?? 0
  const reach = useAi
    ? (channel === 'popup' ? ai.size : ai.reach[channel])
    : channel === 'popup' ? seed?.size ?? 0 : seed?.reach[channel] ?? 0
  const sms = smsStats(message, true)

  const regenerate = (nextTone = tone, nextChannel = channel) => {
    setMessage(writeDraft(launch, nextTone, nextChannel))
    toast.success('Draft rewritten')
  }

  /** Build a real campaign draft and hand it to the wizard. */
  async function createCampaign() {
    let segId = effectiveId
    if (useAi && aiRules) {
      setBusy(true)
      const r = await saveSegment({ name: `Assistant: ${suggestName(aiRules) || 'audience'}`, description: `Built from the brief: "${brief}"`, rules: aiRules })
      setBusy(false)
      if (!r.ok) return toast.error(r.error)
      segId = r.data.id
    }
    if (!segId) return toast.error('Choose an audience first.')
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
    draftStore.setPending(channel, { draft: d, saved: [false, false, false, false, false], step: 0, aiPrompt: undefined })
    toast.success('Draft prepared. Review each step before publishing.')
    onClose()
    router.push(`/campaigns/new/${channel}?ai=1&segment=${segId}`)
  }

  const segmentOptions = [
    ...(aiRules ? [{ value: 'ai', label: 'Built from your brief' }] : []),
    ...segs.map((x) => ({ value: x.id, label: x.name })),
  ]

  return (
    <>
      <div className="space-y-4">
        <Alert>
          <Info />
          <AlertTitle>The assistant is not connected to an AI model yet</AlertTitle>
          <AlertDescription>This draft comes from fixed templates and keyword rules. The audience count is real, but the wording is a starting point to rewrite yourself.</AlertDescription>
        </Alert>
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
            <SimpleSelect aria-label="Audience" className="w-full" value={segmentId || effectiveId} onChange={setSegmentId} options={segmentOptions} />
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
          <Badge variant="secondary">{segmentId === 'ai' && !ai && !aiError ? 'Counting...' : `${fmtNum(total)} customers`}</Badge>
          <Badge variant="outline">{fmtNum(reach)} reachable on {channelMeta[channel].label}</Badge>
          <span className="text-xs text-muted-foreground">{useAi ? (ai?.complete === false ? 'Counted live from the first part of your customer data.' : 'Counted live from your customer data.') : seed?.description}</span>
        </div>
        {segmentId === 'ai' && aiError && <p role="alert" className="text-xs text-destructive">Could not count this audience: {aiError}</p>}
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
          <p className="text-xs text-muted-foreground">These are fixed options, not a prediction. Quiet hours ({RULE_DEFAULTS.quietFrom} to {RULE_DEFAULTS.quietTo}) are respected when the campaign sends.</p>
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
            router.push(useAi || !seed ? '/audience/segments/new' : `/audience/segments/${seed.id}`)
          }}
        >
          Edit audience
        </Button>
        <Button onClick={() => void createCampaign()} disabled={busy}>Create campaign</Button>
      </DialogFooter>
    </>
  )
}
