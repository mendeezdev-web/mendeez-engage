"use client"

import { useState, type ReactElement } from 'react'
import { Eye, Send, TriangleAlert } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { channelMeta } from '@/components/app/channel'
import { useCampaignOptions } from '../api'
import { EMAIL_DOMAIN, validateContent, waVarsFromTemplate, type CampaignDraft } from '../data'
import { Field } from '../kit'
import { EmailPreview, PopupPreview, PushPreview, SmsPreview, WhatsAppPreview } from '../previews'

export function DraftPreview({ draft }: { draft: CampaignDraft }) {
  const { getTemplate } = useCampaignOptions()
  const c = draft.content
  switch (draft.channel) {
    case 'email':
      return <EmailPreview fromName={c.email.fromName} fromLocal={c.email.fromLocal} subject={c.email.subject} preheader={c.email.preheader} template={getTemplate(c.templateId)} test />
    case 'sms':
      return <SmsPreview text={c.sms.text} optOut={c.sms.optOut} />
    case 'whatsapp': {
      const t = getTemplate(c.whatsapp.templateId)
      return <WhatsAppPreview template={t} vars={waVarsFromTemplate(t)} />
    }
    case 'push':
      return <PushPreview title={c.push.title} message={c.push.message} image={c.push.image} actions={c.push.actions} browser={c.push.browser} />
    case 'popup':
      return <PopupPreview template={getTemplate(c.templateId)} format={c.popup.format} headline={c.popup.popupName} />
  }
}

/**
 * Test-send control. Test sending is not connected to a provider yet, so this says so instead of pretending to send:
 * nothing leaves the app from the wizard (real sends only happen from a published campaign, through the scheduler).
 */
export function TestSend({ channel, initial = '', onChange }: { channel: CampaignDraft['channel']; initial?: string; onChange?: (v: string) => void }) {
  const [value, setValue] = useState(initial)
  const isEmail = channel === 'email'
  const isBrowser = channel === 'push' || channel === 'popup'
  const label = channel === 'push' ? 'Send test to my browser' : channel === 'popup' ? 'Show on my site' : `Send test ${channel === 'whatsapp' ? 'WhatsApp message' : channel === 'sms' ? 'SMS' : 'email'}`
  return (
    <div className="space-y-3">
      {!isBrowser && (
        <Field label={isEmail ? 'Test addresses' : 'Test phone numbers'} hint="Separate several with commas.">
          <Input value={value} placeholder={isEmail ? `ayesha${EMAIL_DOMAIN}` : '+92 300 1234567'} onChange={(e) => { setValue(e.target.value); onChange?.(e.target.value) }} />
        </Field>
      )}
      <Button variant="outline" disabled><Send /> {label}</Button>
      <p className="text-xs text-muted-foreground">Test sending is not connected yet, so nothing is sent from here. Use Preview to check the message.</p>
    </div>
  )
}

export default function PreviewTestDialog({ draft, trigger }: { draft: CampaignDraft; trigger: ReactElement }) {
  const { templates } = useCampaignOptions()
  const issues = Object.values(validateContent(draft, templates))
  const Icon = channelMeta[draft.channel].icon
  return (
    <Dialog>
      <DialogTrigger render={trigger}><Eye /> Preview and test</DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Icon className="size-4 text-muted-foreground" aria-hidden /> Preview and test</DialogTitle>
          <DialogDescription>See the message as customers will, with merge tags filled in, then send a test.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-6 md:grid-cols-[1fr_280px]">
          <DraftPreview draft={draft} />
          <div className="space-y-4">
            {issues.length > 0 ? (
              <Alert variant="destructive">
                <TriangleAlert />
                <AlertTitle>Fix before sending</AlertTitle>
                <AlertDescription>
                  <ul className="list-disc pl-4">{issues.map((m) => <li key={m}>{m}</li>)}</ul>
                </AlertDescription>
              </Alert>
            ) : (
              <Alert>
                <AlertTitle>No problems found</AlertTitle>
                <AlertDescription>Links, content and variables all look fine.</AlertDescription>
              </Alert>
            )}
            <TestSend channel={draft.channel} />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
