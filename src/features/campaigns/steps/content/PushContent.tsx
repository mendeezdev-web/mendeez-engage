"use client"

import { Plus, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { products } from '@/data/mock'
import { Field, MergeTagMenu, Panel, Setting } from '../../kit'
import { PushPreview } from '../../previews'
import { TestSend } from '../PreviewTest'
import TemplatePicker from '../TemplatePicker'
import type { StepProps } from '../types'
import { SimpleSelect } from '@/components/app/simple-select'

const EXPIRY = [
  { value: '1', label: '1 hour' }, { value: '6', label: '6 hours' }, { value: '24', label: '24 hours (default)' },
  { value: '72', label: '3 days' }, { value: '168', label: '7 days' }, { value: '672', label: '28 days (maximum)' },
]
const PAGES = ['All pages', 'Home page only', 'Product pages', 'Collection pages', 'Cart and checkout']

export default function PushContent({ draft, errors, patch }: StepProps) {
  const p = draft.content.push
  const set = (v: Partial<typeof p>) => patch('content', { push: { ...p, ...v } })
  const productImages = products.map((x) => ({ value: x.image, label: x.title }))

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <div className="space-y-6">
        <Panel title="Notification" description="What customers see on their device. Merge tags work in the title and message.">
          <Field label="Title" htmlFor="push-title" error={errors.pushTitle} action={<MergeTagMenu onInsert={(t) => set({ title: p.title + t })} />} hint={`${p.title.length}/65 characters`}>
            <Input id="push-title" value={p.title} placeholder="New arrivals are here, {{name}}" onChange={(e) => set({ title: e.target.value })} aria-invalid={!!errors.pushTitle || undefined} />
          </Field>
          <Field label="Message" htmlFor="push-msg" error={errors.pushMessage} action={<MergeTagMenu onInsert={(t) => set({ message: p.message + t })} />} hint={`${p.message.length}/180 characters`}>
            <Textarea id="push-msg" rows={3} value={p.message} placeholder="Shop the winter collection with 15% off, today only." onChange={(e) => set({ message: e.target.value })} aria-invalid={!!errors.pushMessage || undefined} />
          </Field>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Icon" hint="Our logo is used by default.">
              <SimpleSelect value={p.icon} onChange={(v) => set({ icon: v })} options={['Mendeez logo (default)', 'Sale badge', 'Shopping bag']} />
            </Field>
            <Field label="Large image (optional)" error={errors.pushImage}>
              <SimpleSelect value={p.image} onChange={(v) => set({ image: v === '__none' ? '' : v })} options={[{ value: '__none', label: 'No image' }, ...productImages]} placeholder="No image" />
            </Field>
          </div>
          <Field label="Click link" htmlFor="push-link" error={errors.pushLink} hint="Clicks are tracked and UTM tags are added automatically.">
            <Input id="push-link" value={p.link} onChange={(e) => set({ link: e.target.value })} aria-invalid={!!errors.pushLink || undefined} />
          </Field>
        </Panel>

        <Panel
          title="Action buttons"
          description="Up to 2 buttons, each with its own link."
          actions={<Button variant="outline" disabled={p.actions.length >= 2} onClick={() => set({ actions: [...p.actions, { label: '', url: 'https://mendeez.com/' }] })}><Plus /> Add button</Button>}
        >
          {p.actions.length === 0 && <p className="text-sm text-muted-foreground">No action buttons. The notification opens the click link.</p>}
          {p.actions.map((a, i) => (
            <div key={i} className="grid items-start gap-2 md:grid-cols-[1fr_1.5fr_auto]">
              <Field error={errors[`pushAction-${i}-label`]}>
                <Input value={a.label} placeholder={`Button ${i + 1} label`} aria-label={`Button ${i + 1} label`} onChange={(e) => set({ actions: p.actions.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} aria-invalid={!!errors[`pushAction-${i}-label`] || undefined} />
              </Field>
              <Field error={errors[`pushAction-${i}-url`]}>
                <Input value={a.url} placeholder="https://" aria-label={`Button ${i + 1} link`} onChange={(e) => set({ actions: p.actions.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)) })} aria-invalid={!!errors[`pushAction-${i}-url`] || undefined} />
              </Field>
              <Button variant="ghost" size="icon" aria-label={`Remove button ${i + 1}`} onClick={() => set({ actions: p.actions.filter((_, j) => j !== i) })}><Trash2 /></Button>
            </div>
          ))}
        </Panel>

        <Panel title="Delivery" description="How long the notification stays valid if the device is offline.">
          <Field label="Expiry" error={errors.pushExpiry}>
            <SimpleSelect className="max-w-xs" value={String(p.expiryHours)} onChange={(v) => set({ expiryHours: Number(v) })} options={EXPIRY} />
          </Field>
        </Panel>

        <Panel title="Permission prompt" description="A soft prompt on our website first, before the browser's own prompt.">
          <Setting title="Show soft permission prompt">
            <Switch checked={p.softPrompt} onCheckedChange={(v) => set({ softPrompt: v })} aria-label="Soft permission prompt" />
          </Setting>
          {p.softPrompt && (
            <div className="space-y-4">
              <Field label="Prompt text" htmlFor="prompt-text">
                <Input id="prompt-text" value={p.promptText} onChange={(e) => set({ promptText: e.target.value })} />
              </Field>
              <div className="grid gap-4 md:grid-cols-2">
                <Field label="Show on pages"><SimpleSelect value={p.promptPages} onChange={(v) => set({ promptPages: v })} options={PAGES} /></Field>
                <Field label="Appears after (seconds)" htmlFor="prompt-delay">
                  <Input id="prompt-delay" type="number" min={0} value={p.promptDelay} onChange={(e) => set({ promptDelay: Math.max(0, Number(e.target.value) || 0) })} />
                </Field>
              </div>
              <div className="rounded-md border bg-muted/50 p-3 text-sm">
                <p className="font-medium">mendeez.com</p>
                <p className="text-muted-foreground">{p.promptText || 'Get notified about new arrivals and sales'}</p>
                <div className="mt-2 flex gap-2"><span className="rounded-md bg-primary px-2 py-1 text-xs font-medium text-primary-foreground">Allow</span><span className="px-2 py-1 text-xs font-medium text-muted-foreground">Not now</span></div>
              </div>
            </div>
          )}
        </Panel>

        <Panel title="Start from a saved template (optional)">
          <TemplatePicker
            channel="push"
            title="Push templates"
            selectedId={draft.content.templateId}
            onSelect={(t) => patch('content', { templateId: t.id, push: { ...p, title: p.title || t.name, message: p.message || t.preview } })}
            onCreate={() => patch('content', { templateId: '', push: { ...p, title: '', message: '' } })}
          />
        </Panel>
      </div>

      <div className="space-y-6">
        <Panel title="Preview" description="How it looks in Chrome.">
          <Tabs value={p.browser} onValueChange={(v) => set({ browser: v as typeof p.browser })}>
            <TabsList>
              <TabsTrigger value="chrome-windows" className="px-2">Windows</TabsTrigger>
              <TabsTrigger value="chrome-mac" className="px-2">Mac</TabsTrigger>
              <TabsTrigger value="chrome-android" className="px-2">Android</TabsTrigger>
            </TabsList>
          </Tabs>
          <PushPreview title={p.title} message={p.message} image={p.image} actions={p.actions} browser={p.browser} />
          <Badge variant="outline">Expires after {EXPIRY.find((x) => x.value === String(p.expiryHours))?.label.replace(' (default)', '').replace(' (maximum)', '') ?? `${p.expiryHours} hours`}</Badge>
        </Panel>
        <Panel title="Test send" description="Sends to the browser you are using now.">
          <TestSend channel="push" />
        </Panel>
      </div>
    </div>
  )
}
