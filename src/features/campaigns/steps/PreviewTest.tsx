"use client"

import { useState, type ReactElement } from 'react'
import { Eye, Send, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { channelMeta } from '@/components/app/channel'
import { EMAIL_DOMAIN, getTemplate, validateContent, type CampaignDraft } from '../data'
import { Field } from '../kit'
import { EmailPreview, PopupPreview, PushPreview, SmsPreview, WhatsAppPreview } from '../previews'

const SAVED_TEST_EMAILS = ['sameer', 'hira', 'qa-inbox'].map((n) => n + EMAIL_DOMAIN)

export function DraftPreview({ draft }: { draft: CampaignDraft }) {
  const c = draft.content
  switch (draft.channel) {
    case 'email':
      return <EmailPreview fromName={c.email.fromName} fromLocal={c.email.fromLocal} subject={c.email.subject} preheader={c.email.preheader} template={getTemplate(c.templateId)} test />
    case 'sms':
      return <SmsPreview text={c.sms.text} optOut={c.sms.optOut} />
    case 'whatsapp':
      return <WhatsAppPreview template={getTemplate(c.whatsapp.templateId)} vars={c.whatsapp.vars} />
    case 'push':
      return <PushPreview title={c.push.title} message={c.push.message} image={c.push.image} actions={c.push.actions} browser={c.push.browser} />
    case 'popup':
      return <PopupPreview template={getTemplate(c.templateId)} format={c.popup.format} headline={c.popup.popupName} />
  }
}

/** Test-send control: validates recipients per channel and confirms with a toast. */
export function TestSend({ channel, initial = '' , onChange }: { channel: CampaignDraft['channel']; initial?: string; onChange?: (v: string) => void }) {
  const [value, setValue] = useState(initial)
  const [error, setError] = useState('')
  const [picked, setPicked] = useState<string[]>([SAVED_TEST_EMAILS[0]])
  const isEmail = channel === 'email'
  const isBrowser = channel === 'push' || channel === 'popup'

  function send() {
    if (isBrowser) { toast.success(channel === 'push' ? 'Test notification sent to this browser' : 'Test pop-up opened for your browser session'); return }
    const manual = value.split(/[,\n;]/).map((s) => s.trim()).filter(Boolean)
    const list = isEmail ? [...picked, ...manual] : manual
    if (list.length === 0) { setError(isEmail ? 'Add at least one email address.' : 'Add at least one phone number.'); return }
    const bad = list.find((x) => (isEmail ? !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x) : !/^(\+92[\s-]?|0)?3\d{2}[\s-]?\d{7}$/.test(x.replace(/\s+/g, ' ').trim())))
    if (bad) { setError(isEmail ? `"${bad}" is not a valid email address.` : `"${bad}" is not a valid Pakistani mobile number (+92 3xx xxxxxxx).`); return }
    setError('')
    toast.success(`Test sent to ${list.length} ${isEmail ? 'address' : 'number'}${list.length === 1 ? '' : 'es'}${isEmail ? '. Marked [TEST] and not counted in reports.' : '.'}`)
  }

  if (isBrowser) {
    return <Button variant="outline" onClick={send}><Send /> {channel === 'push' ? 'Send test to my browser' : 'Show on my site'}</Button>
  }
  return (
    <div className="space-y-3">
      {isEmail && (
        <fieldset className="space-y-1">
          <legend className="mb-1 text-sm font-medium">Saved test addresses</legend>
          {SAVED_TEST_EMAILS.map((a) => (
            <label key={a} className="flex min-h-9 items-center gap-2 text-sm">
              <Checkbox checked={picked.includes(a)} onCheckedChange={(v) => setPicked((p) => (v ? [...p, a] : p.filter((x) => x !== a)))} />
              {a}
            </label>
          ))}
        </fieldset>
      )}
      <Field label={isEmail ? 'Other addresses' : 'Test phone numbers'} error={error} hint="Separate several with commas.">
        <Input value={value} placeholder={isEmail ? `ayesha${EMAIL_DOMAIN}` : '+92 300 1234567'} onChange={(e) => { setValue(e.target.value); onChange?.(e.target.value); setError('') }} aria-invalid={!!error || undefined} />
      </Field>
      <Button variant="outline" onClick={send}><Send /> Send test {channel === 'whatsapp' ? 'WhatsApp message' : channel === 'sms' ? 'SMS' : 'email'}</Button>
    </div>
  )
}

export default function PreviewTestDialog({ draft, trigger }: { draft: CampaignDraft; trigger: ReactElement }) {
  const issues = Object.values(validateContent(draft))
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
