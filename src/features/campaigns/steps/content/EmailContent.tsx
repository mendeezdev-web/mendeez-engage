"use client"

import { useRef } from 'react'
import Link from 'next/link'
import { Check } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '@/components/ui/input-group'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useCampaignOptions } from '../../api'
import { EMAIL_DOMAIN } from '../../data'
import { Field, MergeTagMenu, Panel, insertAtCaret } from '../../kit'
import PreviewTestDialog, { TestSend } from '../PreviewTest'
import TemplatePicker from '../TemplatePicker'
import type { StepProps } from '../types'

function LengthGuide({ length, min, max, label }: { length: number; min: number; max: number; label: string }) {
  const state = length === 0 ? 'Empty' : length < min ? 'A bit short' : length > max ? 'Too long' : 'Good length'
  return <span className="text-xs text-muted-foreground tabular-nums">{length} characters · {label} {min}–{max} · <span className={length > max ? 'text-destructive' : ''}>{state}</span></span>
}

export default function EmailContent({ draft, errors, patch }: StepProps) {
  const e = draft.content.email
  const subjectRef = useRef<HTMLInputElement>(null)
  const preRef = useRef<HTMLInputElement>(null)
  const setEmail = (p: Partial<typeof e>) => patch('content', { email: { ...e, ...p } })
  const template = useCampaignOptions().getTemplate(draft.content.templateId)

  function insert(which: 'subject' | 'preheader', tag: string) {
    const el = which === 'subject' ? subjectRef.current : preRef.current
    const { value, caret } = insertAtCaret(el, e[which], tag)
    setEmail({ [which]: value })
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(caret, caret) })
  }

  return (
    <div className="space-y-4">
    {errors.template && (
      <Alert variant="destructive">
        <AlertTitle>{errors.template}</AlertTitle>
        <AlertDescription>Open the Design tab to pick a saved template or build one in the email designer.</AlertDescription>
      </Alert>
    )}
    <Tabs defaultValue="sender">
      <TabsList>
        <TabsTrigger value="sender" className="px-3">Sender details</TabsTrigger>
        <TabsTrigger value="design" className="px-3">Design {draft.content.templateId && <Check className="size-3.5" aria-label="Design chosen" />}</TabsTrigger>
      </TabsList>

      <TabsContent value="sender" className="mt-4">
        <Panel
          title="Sender details"
          description="Who the email comes from and what customers see in their inbox."
          actions={<PreviewTestDialog draft={draft} trigger={<Button variant="outline" />} />}
        >
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="From name" htmlFor="from-name" error={errors.fromName} hint="For example Mendeez.">
              <Input id="from-name" value={e.fromName} onChange={(ev) => setEmail({ fromName: ev.target.value })} aria-invalid={!!errors.fromName || undefined} />
            </Field>
            <Field label="From email" htmlFor="from-local" error={errors.fromLocal} hint="Only the part before the @ is editable. Emails only go out from our verified domain.">
              <InputGroup>
                <InputGroupInput id="from-local" value={e.fromLocal} onChange={(ev) => setEmail({ fromLocal: ev.target.value.replace(/@.*/, '') })} aria-invalid={!!errors.fromLocal || undefined} />
                <InputGroupAddon align="inline-end"><InputGroupText>{EMAIL_DOMAIN}</InputGroupText></InputGroupAddon>
              </InputGroup>
            </Field>
          </div>
          <Field
            label="Subject"
            htmlFor="subject"
            error={errors.subject}
            action={<MergeTagMenu onInsert={(t) => insert('subject', t)} />}
            hint={<LengthGuide length={e.subject.length} min={30} max={60} label="ideal" />}
          >
            <Input id="subject" ref={subjectRef} value={e.subject} placeholder="White Friday starts now, {{name}}" onChange={(ev) => setEmail({ subject: ev.target.value })} aria-invalid={!!errors.subject || undefined} />
          </Field>
          <Field
            label="Pre-header"
            htmlFor="preheader"
            error={errors.preheader}
            action={<MergeTagMenu onInsert={(t) => insert('preheader', t)} />}
            hint={<LengthGuide length={e.preheader.length} min={40} max={100} label="ideal" />}
          >
            <Input id="preheader" ref={preRef} value={e.preheader} placeholder="Up to 50% off sitewide, today only" onChange={(ev) => setEmail({ preheader: ev.target.value })} aria-invalid={!!errors.preheader || undefined} />
          </Field>
          <div className="space-y-2 border-t pt-4">
            <label className="flex min-h-9 items-center gap-2 text-sm font-medium">
              <Checkbox checked={e.voucher} onCheckedChange={(v) => setEmail({ voucher: !!v })} />
              Use voucher system
            </label>
            <p className="max-w-prose text-xs text-muted-foreground">Adds a unique discount code per customer, generated in Shopify at send time. Use the {'{{discount_code}}'} merge tag in the email.</p>
            {e.voucher && (
              <div className="flex items-center gap-2">
                <Label htmlFor="voucher-expiry" className="text-sm">Expires after</Label>
                <Input id="voucher-expiry" type="number" min={1} className="w-20" value={e.voucherExpiryDays} onChange={(ev) => setEmail({ voucherExpiryDays: Number(ev.target.value) || 1 })} />
                <span className="text-sm text-muted-foreground">days</span>
              </div>
            )}
          </div>
          <Alert>
            <AlertTitle>Test emails</AlertTitle>
            <AlertDescription>Test emails are marked [TEST] in the subject and are not counted in campaign reports.</AlertDescription>
          </Alert>
        </Panel>
      </TabsContent>

      <TabsContent value="design" className="mt-4 space-y-4">
        <Panel
          title="Email design"
          description="Pick a saved template, or open the drag-and-drop designer to build a new one."
          actions={
            <Button nativeButton={false} render={<Link href="/templates/email/new" />}>Open email designer</Button>
          }
        >
          {template ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-4 text-sm">
              <span>Using template <span className="font-medium">{template.name}</span></span>
              <PreviewTestDialog draft={draft} trigger={<Button variant="outline" />} />
            </div>
          ) : null}
          <TemplatePicker
            channel="email"
            selectedId={draft.content.templateId}
            error={errors.template}
            createHref="/templates/email/new"
            onSelect={(t) => {
              patch('content', {
                templateId: t.id,
                email: { ...e, subject: e.subject || t.subject || '', preheader: e.preheader || t.preview },
              })
            }}
          />
        </Panel>
        <Panel title="Test send" description="Send the email to your own inbox before publishing.">
          <TestSend channel="email" />
        </Panel>
      </TabsContent>
    </Tabs>
    </div>
  )
}
