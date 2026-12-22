"use client"

import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useCampaignOptions } from '../../api'
import type { TriggerKind } from '../../data'
import { Field, Panel } from '../../kit'
import { PopupPreview } from '../../previews'
import { TestSend } from '../PreviewTest'
import TemplatePicker from '../TemplatePicker'
import type { StepProps } from '../types'
import { SimpleSelect } from '@/components/app/simple-select'

const FORMATS = ['Centre pop-up', 'Full screen', 'Slide-in', 'Top bar', 'Bottom bar', 'Small teaser tab']
const PAGE_OPTIONS = ['All pages', 'Home page', 'Product pages', 'Collections', 'Cart', 'Specific URLs']
const FREQUENCY = ['Once per visitor', 'Once per session', 'Every X days']
const TRIGGERS: { value: TriggerKind; label: string; unit?: string }[] = [
  { value: 'arrival', label: 'On arrival' },
  { value: 'seconds', label: 'After X seconds', unit: 'seconds' },
  { value: 'scroll', label: 'After scrolling X% of the page', unit: '% of page' },
  { value: 'exit', label: 'On exit intent (mouse leaves the page, or back button on mobile)' },
  { value: 'pages', label: 'After viewing X pages', unit: 'pages' },
  { value: 'cart', label: 'On add to cart' },
]

export default function PopupContent({ draft, errors, patch, segments }: StepProps) {
  const { getTemplate } = useCampaignOptions()
  const p = draft.content.popup
  const set = (v: Partial<typeof p>) => patch('content', { popup: { ...p, ...v } })
  const setVisitors = (v: Partial<typeof p.visitors>) => set({ visitors: { ...p.visitors, ...v } })
  const setAfter = (v: Partial<typeof p.afterSignup>) => set({ afterSignup: { ...p.afterSignup, ...v } })
  const trigger = TRIGGERS.find((t) => t.value === p.trigger)

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
      <div className="space-y-6">
        <Panel title="Pop-up design" description="Pick a saved design, or open the pop-up designer to drag and drop a new one.">
          <Field label="Pop-up name" htmlFor="popup-name" error={errors.popupName}>
            <Input id="popup-name" value={p.popupName} placeholder="New customer 10% off" onChange={(e) => set({ popupName: e.target.value })} aria-invalid={!!errors.popupName || undefined} className="max-w-md" />
          </Field>
          <Field label="Format">
            <SimpleSelect className="max-w-xs" value={p.format} onChange={(v) => set({ format: v })} options={FORMATS} />
          </Field>
          <TemplatePicker
            channel="popup"
            title="Pop-up designs"
            selectedId={draft.content.templateId}
            error={errors.template}
            createHref="/templates/popup/new"
            onSelect={(t) => patch('content', { templateId: t.id, popup: { ...p, popupName: p.popupName || t.name } })}
          />
        </Panel>

        <Panel title="When it shows" description="The trigger that opens the pop-up.">
          <RadioGroup value={p.trigger} onValueChange={(v) => set({ trigger: v as TriggerKind })}>
            {TRIGGERS.map((t) => (
              <div key={t.value} className="flex min-h-9 items-center gap-2">
                <RadioGroupItem value={t.value} id={`trg-${t.value}`} />
                <Label htmlFor={`trg-${t.value}`} className="font-normal">{t.label}</Label>
              </div>
            ))}
          </RadioGroup>
          {trigger?.unit && (
            <Field label={`Value (${trigger.unit})`} htmlFor="trigger-value" error={errors.triggerValue}>
              <Input id="trigger-value" type="number" min={1} className="w-28" value={p.triggerValue} onChange={(e) => set({ triggerValue: Number(e.target.value) })} aria-invalid={!!errors.triggerValue || undefined} />
            </Field>
          )}
        </Panel>

        <Panel title="On which pages">
          <Field label="Pages">
            <SimpleSelect className="max-w-xs" value={p.pages} onChange={(v) => set({ pages: v })} options={PAGE_OPTIONS} />
          </Field>
          {p.pages === 'Specific URLs' && (
            <Field label="Page URLs" htmlFor="page-urls" error={errors.pageUrls} hint="One URL per line.">
              <Textarea id="page-urls" rows={3} value={p.pageUrls} placeholder="https://mendeez.com/collections/winter" onChange={(e) => set({ pageUrls: e.target.value })} aria-invalid={!!errors.pageUrls || undefined} />
            </Field>
          )}
        </Panel>

        <Panel title="For which visitors">
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="New or returning"><SimpleSelect value={p.visitors.newOrReturning} onChange={(v) => setVisitors({ newOrReturning: v })} options={['Any', 'New visitors', 'Returning visitors']} /></Field>
            <Field label="Logged in"><SimpleSelect value={p.visitors.loggedIn} onChange={(v) => setVisitors({ loggedIn: v })} options={['Any', 'Logged in', 'Not logged in']} /></Field>
            <Field label="In a segment">
              <SimpleSelect value={p.visitors.segmentId || '__any'} onChange={(v) => setVisitors({ segmentId: v === '__any' ? '' : v })} options={[{ value: '__any', label: 'Any visitor' }, ...segments.map((s) => ({ value: s.id, label: s.name }))]} />
            </Field>
            <Field label="Device"><SimpleSelect value={p.visitors.device} onChange={(v) => setVisitors({ device: v })} options={['Any', 'Desktop', 'Mobile']} /></Field>
            <Field label="Traffic source"><SimpleSelect value={p.visitors.source} onChange={(v) => setVisitors({ source: v })} options={['Any', 'Instagram ads', 'Facebook ads', 'Google search', 'Direct', 'Email']} /></Field>
          </div>
        </Panel>

        <Panel title="How often it shows">
          <Field label="Frequency">
            <SimpleSelect className="max-w-xs" value={p.frequency} onChange={(v) => set({ frequency: v })} options={FREQUENCY} />
          </Field>
          {p.frequency === 'Every X days' && (
            <Field label="Days between showings" htmlFor="freq-days">
              <Input id="freq-days" type="number" min={1} className="w-24" value={p.frequencyDays} onChange={(e) => set({ frequencyDays: Math.max(1, Number(e.target.value) || 1) })} />
            </Field>
          )}
          <label className="flex min-h-9 items-center gap-2 text-sm"><Checkbox checked={p.stopAfterSignup} onCheckedChange={(v) => set({ stopAfterSignup: !!v })} /> Never show again after the visitor signs up</label>
          <div className="flex items-center gap-2 text-sm">
            Never show again after the visitor closes it
            <Input type="number" min={1} className="w-16" aria-label="Number of closes" value={p.stopAfterCloses} onChange={(e) => set({ stopAfterCloses: Math.max(1, Number(e.target.value) || 1) })} />
            times
          </div>
        </Panel>

        <Panel title="After sign-up" description="What happens when a visitor submits the form.">
          {([
            ['createProfile', 'Create or update the customer profile and record opt-in for each channel, with its source'],
            ['showCode', 'Show a success step with a unique discount code'],
            ['sendWhatsApp', 'Send the code by WhatsApp'],
            ['sendSms', 'Send the code by SMS'],
            ['sendEmail', 'Send the code by email'],
            ['welcomeJourney', 'Start the welcome journey automatically'],
          ] as const).map(([k, label]) => (
            <div key={k} className="flex items-center justify-between gap-4">
              <span className="text-sm">{label}</span>
              <Switch checked={p.afterSignup[k]} onCheckedChange={(v) => setAfter({ [k]: v })} aria-label={label} />
            </div>
          ))}
        </Panel>
      </div>

      <div className="space-y-6">
        <Panel title="Preview" description={p.format}>
          <PopupPreview template={getTemplate(draft.content.templateId)} format={p.format} headline={p.popupName} />
        </Panel>
        <Panel title="Test on my site"><TestSend channel="popup" /></Panel>
      </div>
    </div>
  )
}
