"use client"

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ReactFlowProvider } from '@xyflow/react'
import { Loader2, Search } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Textarea } from '@/components/ui/textarea'
import { ChannelBadge, SHOWN_CHANNELS } from '@/components/app/channel'
import { EmptyState } from '@/components/app/empty-state'
import type { Channel } from '@/data/types'
import { CodOmsTable } from './CodOms'
import { draftJourneyFromPrompt } from './ai'
import type { AiDraft } from './ai'
import { FlowCanvas } from './FlowCanvas'
import { ENTRY_LABEL } from './types'
import { journeyApi } from './store'
import { FLOW_TEMPLATES, templateSettings } from './templates'
import type { FlowTemplate } from './templates'
import { entryTypeLabel } from './format'

const CATEGORIES = ['All', 'Orders & delivery', 'Revenue recovery', 'Lifecycle', 'Win-back series'] as const

/** Creates a draft journey from a ready-made flow and opens the setup wizard. Returns `busy` while the request runs. */
export function useCreateFromTemplate() {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const create = async (t: FlowTemplate) => {
    setBusy(true)
    const r = await journeyApi.create({ name: t.name, entryType: t.type, settings: templateSettings(t), graph: t.build(), templateKey: t.id, wizardStep: 0 })
    setBusy(false)
    if (!r.ok) { toast.error(r.error); return }
    toast.success(`Draft created from "${t.name}"`)
    router.push(`/journeys/new?draft=${r.data.id}`)
  }
  return { create, busy }
}

export function TemplateDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [q, setQ] = useState('')
  const [cat, setCat] = useState<(typeof CATEGORIES)[number]>('All')
  const [preview, setPreview] = useState<FlowTemplate>()
  const { create, busy } = useCreateFromTemplate()
  const previewGraph = useMemo(() => preview?.build(), [preview])
  const list = FLOW_TEMPLATES.filter((t) => (cat === 'All' || t.category === cat) && `${t.name} ${t.trigger} ${t.messages}`.toLowerCase().includes(q.toLowerCase()))
  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) setPreview(undefined) }}>
      <DialogContent className="flex max-h-[88vh] flex-col sm:max-w-5xl">
        {preview && previewGraph ? (
          <>
            <DialogHeader>
              <DialogTitle>{preview.name}</DialogTitle>
              <DialogDescription>{preview.description}</DialogDescription>
            </DialogHeader>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
              <div className="grid gap-2 text-sm sm:grid-cols-3">
                <div><p className="text-xs text-muted-foreground">Trigger</p><p>{preview.trigger}</p></div>
                <div><p className="text-xs text-muted-foreground">Messages</p><p>{preview.messages}</p></div>
                <div><p className="text-xs text-muted-foreground">Entry type</p><p>{ENTRY_LABEL[preview.type]}</p></div>
              </div>
              <div className="h-[420px] overflow-hidden rounded-lg border">
                <ReactFlowProvider>
                  <FlowCanvas graph={previewGraph} readOnly className="h-full w-full" />
                </ReactFlowProvider>
              </div>
              {preview.id === 'cod' && (
                <div>
                  <p className="mb-2 text-sm font-medium">What each answer does in the OMS</p>
                  <CodOmsTable />
                </div>
              )}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setPreview(undefined)}>All templates</Button>
              <Button disabled={busy} onClick={() => create(preview)}>{busy ? 'Creating…' : 'Use template'}</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Create from template</DialogTitle>
              <DialogDescription>Ready-made flows for every journey we need. Open one, then change anything in the builder.</DialogDescription>
            </DialogHeader>
            <div className="flex flex-wrap items-center gap-2">
              <InputGroup className="w-64">
                <InputGroupAddon><Search className="size-4" /></InputGroupAddon>
                <InputGroupInput aria-label="Search templates" placeholder="Search templates" value={q} onChange={(e) => setQ(e.target.value)} />
              </InputGroup>
              {CATEGORIES.map((c) => (
                <Button key={c} variant={cat === c ? 'default' : 'outline'} aria-pressed={cat === c} onClick={() => setCat(c)}>{c}</Button>
              ))}
            </div>
            {/* the dialog only has a max height, so the viewport's own max height (dialog max minus header and filters) is what makes it scroll */}
            <ScrollArea className="min-h-0 flex-1 overflow-hidden [&_[data-slot=scroll-area-viewport]]:max-h-[calc(88vh-12rem)]">
              <div className="grid gap-3 pr-3 sm:grid-cols-2 lg:grid-cols-3">
                {list.map((t) => (
                  <Card key={t.id} size="sm">
                    <CardHeader>
                      <CardTitle className="text-sm">{t.name}</CardTitle>
                      <CardDescription className="line-clamp-2">{t.trigger}</CardDescription>
                    </CardHeader>
                    <CardContent className="flex flex-1 flex-col gap-3">
                      <p className="line-clamp-2 text-xs text-muted-foreground">{t.messages}</p>
                      <div className="flex flex-wrap gap-1">
                        <Badge variant="secondary">{entryTypeLabel(t.type)}</Badge>
                        {t.channels.map((c) => SHOWN_CHANNELS.includes(c as Channel) && (c === 'sms' || c === 'email' || c === 'whatsapp') && <ChannelBadge key={c} channel={c as Channel} />)}
                      </div>
                      <div className="mt-auto flex gap-2 pt-1">
                        <Button variant="outline" onClick={() => setPreview(t)} aria-label={`Preview ${t.name}`}>Preview</Button>
                        <Button disabled={busy} onClick={() => create(t)} aria-label={`Use template ${t.name}`}>Use template</Button>
                      </div>
                    </CardContent>
                  </Card>
                ))}
                {list.length === 0 && <div className="col-span-full"><EmptyState title="No templates match" description="Nothing fits this search and category." action={<Button variant="outline" onClick={() => { setQ(''); setCat('All') }}>Clear search</Button>} /></div>}
              </div>
            </ScrollArea>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

const EXAMPLES = [
  "Create an abandoned cart flow: WhatsApp after 1 hour, email after a day, and a 10% code after 2 days if they still haven't bought",
  'Welcome new subscribers on WhatsApp right away, then an email with a 10% code after 2 days',
  'Win back customers who have not ordered in 90 days: WhatsApp after 1 hour, SMS after 3 days',
]

export function AiDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter()
  const [prompt, setPrompt] = useState('')
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState<AiDraft>()
  const generate = () => {
    if (!prompt.trim()) { toast.error('Describe the journey first.'); return }
    setBusy(true)
    setDraft(undefined)
    setTimeout(() => { setDraft(draftJourneyFromPrompt(prompt)); setBusy(false) }, 900)
  }
  const [saving, setSaving] = useState(false)
  const openInBuilder = async () => {
    if (!draft) return
    setSaving(true)
    const r = await journeyApi.create({ name: draft.name, entryType: draft.type, settings: draft.settings, graph: draft.flow, aiPrompt: prompt, templateKey: draft.templateId, wizardStep: 0 })
    setSaving(false)
    if (!r.ok) { toast.error(r.error); return }
    toast.success('Draft journey created. Review it before publishing.')
    onOpenChange(false)
    router.push(`/journeys/${r.data.id}/edit`)
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Describe your journey</DialogTitle>
          <DialogDescription>Write it in plain English or Urdu. The assistant drafts the flow, and you review and approve it before anything is sent.</DialogDescription>
        </DialogHeader>
        <Textarea rows={4} dir="auto" aria-label="Journey description" value={prompt} onChange={(e) => { setPrompt(e.target.value); setDraft(undefined) }} placeholder="e.g. Create an abandoned cart flow: WhatsApp after 1 hour, email after a day, and a 10% code after 2 days if they still haven't bought" />
        <div className="flex flex-wrap gap-1.5">
          {EXAMPLES.map((ex) => (
            <Button key={ex} variant="outline" size="sm" className="h-auto max-w-full justify-start py-1.5 text-left whitespace-normal" onClick={() => { setPrompt(ex); setDraft(undefined) }}>{ex}</Button>
          ))}
        </div>
        {busy && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden /> Drafting your journey…</p>}
        {draft && (
          <Card size="sm">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-sm">{draft.name} <Badge variant="secondary">Assistant draft</Badge></CardTitle>
              <CardDescription>{draft.flow.nodes.length} blocks drafted. Nothing is sent until you publish.</CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="list-disc space-y-1 pl-4 text-sm">{draft.summary.map((s) => <li key={s}>{s}</li>)}</ul>
            </CardContent>
          </Card>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          {draft
            ? <Button onClick={openInBuilder} disabled={saving}>{saving ? 'Creating…' : 'Open in builder'}</Button>
            : <Button onClick={generate} disabled={busy}>Generate draft</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
