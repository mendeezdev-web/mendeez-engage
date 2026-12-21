"use client"

import { useRef } from 'react'
import { Link2, TriangleAlert } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { fmtNum, fmtRs } from '@/lib/format'
import { MESSAGE_COST, OPT_OUT_LINE, SENDER_ID, costEstimate, smsStats } from '../../data'
import { Field, MergeTagMenu, Panel, Setting, insertAtCaret } from '../../kit'
import { SmsPreview } from '../../previews'
import { TestSend } from '../PreviewTest'
import TemplatePicker from '../TemplatePicker'
import type { StepProps } from '../types'

export default function SmsContent({ draft, errors, patch, audience }: StepProps) {
  const sms = draft.content.sms
  const ref = useRef<HTMLTextAreaElement>(null)
  const set = (p: Partial<typeof sms>) => patch('content', { sms: { ...sms, ...p } })
  const stats = smsStats(sms.text, sms.optOut)
  const cost = costEstimate(draft, audience)
  const hasLink = /https?:\/\/\S+|\{\{link\}\}/.test(sms.text)

  function insert(tag: string) {
    const { value, caret } = insertAtCaret(ref.current, sms.text, tag)
    set({ text: value })
    requestAnimationFrame(() => { ref.current?.focus(); ref.current?.setSelectionRange(caret, caret) })
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <div className="space-y-6">
        <Panel title="SMS message" description="English, Roman Urdu and Urdu are supported.">
          <Field label="Sender ID" hint="Fixed to our PTA-registered sender name.">
            <Input value={SENDER_ID} disabled readOnly aria-label="Sender ID" className="max-w-xs" />
          </Field>
          <Field
            label="Message"
            htmlFor="sms-text"
            error={errors.smsText}
            action={<MergeTagMenu onInsert={insert} />}
          >
            <Textarea
              id="sms-text"
              ref={ref}
              rows={5}
              value={sms.text}
              placeholder="Hi {{name}}, our winter collection is here. Use {{discount_code}} for 15% off: {{link}}"
              onChange={(e) => set({ text: e.target.value })}
              aria-invalid={!!errors.smsText || undefined}
              dir="auto"
              {...(stats.urdu ? { lang: 'ur', className: 'urdu' } : {})}
            />
          </Field>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge variant="secondary" className="tabular-nums">{stats.chars} characters</Badge>
            <Badge variant={stats.parts > 1 ? 'destructive' : 'secondary'} className="tabular-nums">{stats.parts} SMS part{stats.parts === 1 ? '' : 's'}</Badge>
            <Badge variant="outline">{stats.unicode ? 'Unicode' : 'English / Roman Urdu'}</Badge>
            <span className="text-xs text-muted-foreground">One part is {stats.perPart} characters ({stats.unicode ? 'Unicode' : 'English'}). 160 English / 70 Unicode (Urdu script, emoji, curly quotes).</span>
          </div>
          {stats.parts > 1 && (
            <Alert variant="destructive">
              <TriangleAlert />
              <AlertTitle>Over one SMS part</AlertTitle>
              <AlertDescription>Your message uses {stats.parts} parts, and each part costs extra. Shorten it to stay within {stats.perPart} characters.</AlertDescription>
            </Alert>
          )}
          <Setting title="Add opt-out line automatically" description={`Marketing messages end with "${OPT_OUT_LINE}". It counts towards the character limit.`}>
            <Switch checked={sms.optOut} onCheckedChange={(v) => set({ optOut: v })} aria-label="Add opt-out line" />
          </Setting>
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Link2 className="size-3.5" aria-hidden />
            Links are shortened automatically and tracked for clicks, with UTM tags added. {hasLink ? 'A link was found in your message.' : 'Tip: add {{link}} for a tracked link.'}
          </p>
        </Panel>

        <Panel title="Saved SMS templates" description="Pick a template to fill the message, or create a new one from scratch.">
          <TemplatePicker
            channel="sms"
            title="Templates"
            selectedId={draft.content.templateId}
            onSelect={(t) => patch('content', { templateId: t.id, sms: { ...sms, text: t.preview.replace(OPT_OUT_LINE, '').trim() } })}
            onCreate={() => { patch('content', { templateId: '', sms: { ...sms, text: '' } }); requestAnimationFrame(() => ref.current?.focus()) }}
          />
        </Panel>
      </div>

      <div className="space-y-6">
        <SmsPreview text={sms.text} optOut={sms.optOut} />
        <Panel title="Estimated cost">
          <p className="text-2xl font-semibold tabular-nums">{fmtRs(cost)}</p>
          <p className="text-xs text-muted-foreground">
            {fmtNum(audience)} recipients × {Math.max(1, stats.parts)} part{stats.parts > 1 ? 's' : ''} × {fmtRs(MESSAGE_COST.smsPart)} per part.
          </p>
        </Panel>
        <Panel title="Test send" description="Send to one or more phone numbers.">
          <TestSend channel="sms" initial={sms.testNumbers} onChange={(v) => set({ testNumbers: v })} />
        </Panel>
      </div>
    </div>
  )
}
