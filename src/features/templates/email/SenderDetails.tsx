"use client"

import { Eye } from 'lucide-react'
import { SectionCard } from '@/components/app/section-card'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '@/components/ui/input-group'
import { Label } from '@/components/ui/label'
import { Bidi } from '../chrome'
import { Field, MergeTagMenu } from '../ui'
import { FROM_DOMAIN, type Sender } from './model'

function Guide({ len, min, max, label }: { len: number; min: number; max: number; label: string }) {
  const ok = len >= min && len <= max
  return <span className={ok ? 'text-muted-foreground tabular-nums' : 'text-destructive tabular-nums'}>{len} characters. {label}</span>
}

export function SenderDetails({ sender, onChange, onPreview }: { sender: Sender; onChange: (patch: Partial<Sender>) => void; onPreview: () => void }) {
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <SectionCard title="Sender details" description="Who the email comes from and how it looks in the inbox." contentClassName="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="From name"><Input value={sender.fromName} dir="auto" placeholder="Mendeez" onChange={(e) => onChange({ fromName: e.target.value })} /></Field>
            <Field label="From email" hint={`Only the part before the @ can be changed. Emails only go out from our verified domain, ${FROM_DOMAIN}.`}>
              <InputGroup>
                <InputGroupInput value={sender.fromLocal} placeholder="hello" onChange={(e) => onChange({ fromLocal: e.target.value.replace(/[^a-z0-9._+-]/gi, '').toLowerCase() })} />
                <InputGroupAddon align="inline-end"><InputGroupText>@{FROM_DOMAIN}</InputGroupText></InputGroupAddon>
              </InputGroup>
            </Field>
          </div>
          <Field label="Subject" hint={<Guide len={sender.subject.length} min={1} max={60} label="Keep it under 60 so it is not cut off." />}>
            <div className="flex gap-2"><Input value={sender.subject} dir="auto" placeholder="White Friday starts now" onChange={(e) => onChange({ subject: e.target.value })} /><MergeTagMenu onPick={(t) => onChange({ subject: `${sender.subject}{{${t}}}` })} /></div>
          </Field>
          <Field label="Pre-header" hint={<Guide len={sender.preheader.length} min={40} max={100} label="Aim for 40 to 100." />}>
            <div className="flex gap-2"><Input value={sender.preheader} dir="auto" placeholder="A short preview shown after the subject" onChange={(e) => onChange({ preheader: e.target.value })} /><MergeTagMenu onPick={(t) => onChange({ preheader: `${sender.preheader}{{${t}}}` })} /></div>
          </Field>
          <div className="flex items-start gap-2">
            <Checkbox id="voucher" checked={sender.useVoucher} onCheckedChange={(c) => onChange({ useVoucher: !!c })} />
            <div><Label htmlFor="voucher">Use voucher system</Label><p className="text-xs text-muted-foreground">Generates a unique Shopify discount code per customer at send time, available as {'{{discount_code}}'}.</p></div>
          </div>
      </SectionCard>
      <SectionCard title="Inbox preview" footer={<Button onClick={onPreview}><Eye /> Preview and test</Button>} contentClassName="space-y-0.5 text-sm" className="self-start">
        <div className="font-semibold"><Bidi>{sender.fromName || 'Mendeez'}</Bidi> <span className="text-xs font-normal text-muted-foreground">&lt;{sender.fromLocal || 'hello'}@{FROM_DOMAIN}&gt;</span></div>
        <div className="truncate"><Bidi>{sender.subject || 'Your subject line'}</Bidi></div>
        <div className="truncate text-xs text-muted-foreground"><Bidi>{sender.preheader || 'Your pre-header text'}</Bidi></div>
      </SectionCard>
    </div>
  )
}
