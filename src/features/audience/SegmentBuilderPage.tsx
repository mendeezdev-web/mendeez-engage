"use client"

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { ArrowLeft, ChevronDown, Download, Pencil, Plus, Redo2, SendHorizontal, Undo2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Tile } from '@/components/app/tile'
import { PageHeader } from '@/components/app/page-header'
import { DataBar } from '@/components/app/data-bar'
import { EmptyState } from '@/components/app/empty-state'
import { Field } from '@/components/app/field'
import { SectionCard } from '@/components/app/section-card'
import { Sparkline } from '@/components/app/sparkline'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { fmtNum, fmtPct } from '@/lib/format'
import { POOL_SIZE } from './pool'
import { RuleEditor } from './RuleEditor'
import type { EditorSection } from './RuleEditor'
import { computeAudience, newAttrRule, newEventRule, rid, ruleText } from './rules'
import type { Rule } from './rules'
import { interpret, narrowSuggestions, STARTER_PROMPTS, suggestName } from './ai'
import type { AiReply, Suggestion } from './ai'
import { saveSegment, segmentStats, useSegmentDefs } from './store'
import type { SegmentDef } from './store'
import { exportSegmentCsv, TREND_LABELS } from './parts'

interface ChatMsg {
  id: string
  role: 'user' | 'ai'
  text: string
  steps?: string[]
  count?: number
  suggestions?: Suggestion[]
  starters?: boolean
  pending?: boolean
}

interface Hist { rules: Rule[]; past: Rule[][]; future: Rule[][] }

const greeting = (segName?: string): ChatMsg => ({
  id: 'g0', role: 'ai',
  text: segName
    ? `I loaded “${segName}”. Change the rules on the right, or tell me how to change the audience, for example “only women in Lahore”.`
    : 'Describe the customers you want in plain words and I will build the rules. Every count comes from your customer data.',
  starters: true,
})

export default function SegmentBuilderPage() {
  const params = useParams<{ id?: string }>()
  const id = params?.id
  const defs = useSegmentDefs()
  const existing = id ? defs.find((d) => d.id === id) : undefined

  if (id && !existing) {
    return (
      <div>
        <PageHeader title="Segment not found" description="This segment may have been deleted." actions={<Button variant="outline" nativeButton={false} render={<Link href="/audience/segments" />}><ArrowLeft />All segments</Button>} />
        <SectionCard>
          <EmptyState title="Segment not found" description="No segment has this ID. Open the segment list to pick one." action={<Button nativeButton={false} render={<Link href="/audience/segments" />}>Go to segments</Button>} />
        </SectionCard>
      </div>
    )
  }
  return <Builder key={id ?? 'new'} existing={existing} defs={defs} />
}

function Builder({ existing, defs }: { existing?: SegmentDef; defs: SegmentDef[] }) {
  const router = useRouter()
  const [hist, setHist] = useState<Hist>({ rules: existing?.rules ?? [], past: [], future: [] })
  const rules = hist.rules
  const [messages, setMessages] = useState<ChatMsg[]>([greeting(existing?.name)])
  const [draftText, setDraftText] = useState('')
  const [busy, setBusy] = useState(false)
  const [join, setJoin] = useState<'and' | 'or'>('and')
  const [selected, setSelected] = useState<string | null>(null)
  const [editor, setEditor] = useState<{ rule: Rule; section: EditorSection; isNew: boolean } | null>(null)
  const [segDialog, setSegDialog] = useState(false)
  const [segJoin, setSegJoin] = useState<'and' | 'or'>('and')
  const [name, setName] = useState(existing && !existing.prebuilt ? existing.name : '')
  const [nameTouched, setNameTouched] = useState(!!existing && !existing.prebuilt)
  const [nameError, setNameError] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)

  const resolve = (sid: string) => defs.find((d) => d.id === sid)?.name ?? sid
  const audience = useMemo(() => computeAudience(rules), [rules, defs])
  const suggested = useMemo(() => suggestName(rules), [rules])
  const shownName = nameTouched ? name : suggested

  useEffect(() => { scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) }, [messages])

  const commit = (next: Rule[]) => setHist((h) => ({ rules: next, past: [...h.past, h.rules].slice(-50), future: [] }))
  const undo = () => setHist((h) => (h.past.length ? { rules: h.past[h.past.length - 1], past: h.past.slice(0, -1), future: [h.rules, ...h.future] } : h))
  const redo = () => setHist((h) => (h.future.length ? { rules: h.future[0], past: [...h.past, h.rules], future: h.future.slice(1) } : h))

  const defaultEventRule = () => {
    const sel = rules.find((r) => r.id === selected)
    return sel && sel.type !== 'attr' && sel.type !== 'segment' ? sel : [...rules].reverse().find((r) => r.type === 'did' || r.type === 'didnt')
  }

  const startAdd = (kind: 'did' | 'didnt' | 'attr') => {
    const r = kind === 'attr' ? newAttrRule('email', join) : newEventRule(kind, 'Complete Order', join)
    setEditor({ rule: r, section: 'all', isNew: true })
  }
  const openModifier = (section: EditorSection) => {
    const r = defaultEventRule()
    if (!r) { toast.info('Add a “Did event” rule first, then use Date, Property, Occurred or Time to refine it.'); return }
    setSelected(r.id)
    setEditor({ rule: r, section, isNew: false })
  }
  const saveRule = (r: Rule) => {
    if (editor?.isNew) { commit([...rules, r]); setSelected(r.id) }
    else commit(rules.map((x) => (x.id === r.id ? r : x)))
    setEditor(null)
  }
  const removeRule = (rid_: string) => { commit(rules.filter((r) => r.id !== rid_)); if (selected === rid_) setSelected(null) }
  const toggleJoin = (rid_: string) => commit(rules.map((r) => (r.id === rid_ ? { ...r, join: r.join === 'and' ? 'or' : 'and' } : r)))

  const clearAll = () => {
    if (!rules.length && messages.length <= 1) return
    commit([]); setSelected(null); setMessages([greeting()]); setNameTouched(false); setName('')
    toast.success('Cleared. You can undo this from the toolbar.')
  }

  const addSegment = (d: SegmentDef) => {
    commit([...rules, { id: rid(), join: segJoin, type: 'segment', segmentId: d.id }])
    setSegDialog(false)
    toast.success(`Combined with “${d.name}” (${segJoin === 'and' ? 'customers in both' : 'customers in either'})`)
  }

  // ---- AI chat
  const respond = (userText: string, build: () => AiReply) => {
    const uid = `u${messages.length}`
    const pid = `p${messages.length}`
    setMessages((m) => [...m, { id: uid, role: 'user', text: userText }, { id: pid, role: 'ai', text: '', pending: true }])
    setBusy(true)
    setTimeout(() => {
      const reply = build()
      if (reply.rules) { commit(reply.rules); setSelected(null) }
      setMessages((m) => m.map((x) => (x.id === pid ? { id: pid, role: 'ai', text: reply.text, steps: reply.steps, count: reply.rules ? reply.audience.total : undefined, suggestions: reply.suggestions } : x)))
      setBusy(false)
    }, 650)
  }
  const send = (text: string) => {
    const t = text.trim()
    if (!t || busy) return
    setDraftText('')
    respond(t, () => interpret(t, rules))
  }
  const applySuggestion = (s: Suggestion) => {
    respond(`Narrow it down: ${s.label}`, () => {
      const next = [...rules, { ...s.rule, id: rid(), join: 'and' as const }]
      const a = computeAudience(next)
      return {
        rules: next, audience: a,
        steps: [`Added the rule: ${ruleText(s.rule)}`, `Re-counted ${fmtNum(POOL_SIZE)} customer profiles`, `${fmtNum(a.total)} customers match all rules`],
        text: `Done. I added “${ruleText(s.rule)}”. ${fmtNum(a.total)} customers match now (down from ${fmtNum(audience.total)}).`,
        suggestions: narrowSuggestions(next, a.total),
      }
    })
  }

  // ---- save
  const isCopy = !!existing?.prebuilt
  const save = () => {
    const finalName = shownName.trim()
    if (!rules.length) { toast.error('Add at least one rule before saving.'); return }
    if (!finalName) { setNameError(true); toast.error('Give the segment a name.'); return }
    const dup = defs.find((d) => d.name.toLowerCase() === finalName.toLowerCase() && d.id !== existing?.id)
    if (dup) { setNameError(true); toast.error(`A segment named “${dup.name}” already exists.`); return }
    const description = rules.slice(0, 2).map((r) => ruleText(r, resolve)).join(' · ') + (rules.length > 2 ? ` · +${rules.length - 2} more` : '')
    const saved = saveSegment({ id: existing && !existing.prebuilt ? existing.id : undefined, name: finalName, description, rules })
    toast.success(`Saved “${saved.name}”`, { description: `${fmtNum(audience.total)} customers. It updates automatically as data changes.` })
    router.push('/audience/segments')
  }

  const stats = existing ? segmentStats(existing) : null
  const total = audience.total
  const reachRows = [
    { label: 'Email', n: audience.reach.email },
    { label: 'SMS', n: audience.reach.sms },
    { label: 'WhatsApp', n: audience.reach.whatsapp },
    { label: 'Web push', n: audience.reach.push },
  ]

  return (
    <div>
      <PageHeader
        title={existing ? (isCopy ? `Ready-made: ${existing.name}` : 'Edit segment') : 'Create segment'}
        description="Describe the audience to the assistant on the left. The rules it builds appear on the right, ready to edit."
        actions={
          <>
            <Button variant="outline" nativeButton={false} render={<Link href="/audience/segments" />}><ArrowLeft />All segments</Button>
            <Button onClick={save}>{isCopy ? 'Save as my segment' : 'Save segment'}</Button>
          </>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(320px,5fr)_7fr]">
        {/* ---------------- Assistant chat */}
        <Card className="lg:h-[calc(100vh-11rem)] lg:min-h-[560px]">
          <CardHeader className="border-b">
            <CardTitle>Assistant</CardTitle>
            <CardDescription>Plain words in, rules out. Counts are exact, from your customer data.</CardDescription>
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col gap-3 px-0">
            <div ref={scrollRef} role="log" aria-label="Conversation with the assistant" aria-live="polite" className="min-h-[320px] flex-1 space-y-4 overflow-y-auto px-4 py-1">
              {messages.map((m) => <Message key={m.id} m={m} onSuggest={applySuggestion} onStarter={send} disabled={busy} />)}
            </div>
            <form className="flex items-center gap-2 border-t px-4 pt-3" onSubmit={(e) => { e.preventDefault(); send(draftText) }}>
              <Input value={draftText} onChange={(e) => setDraftText(e.target.value)} placeholder="e.g. customers in Karachi who ordered in the last 60 days" disabled={busy} aria-label="Describe your audience" />
              <Button type="submit" size="icon" disabled={busy || !draftText.trim()} aria-label="Send message"><SendHorizontal /></Button>
            </form>
          </CardContent>
        </Card>

        {/* ---------------- Rules */}
        <div className="min-w-0 space-y-4">
          {isCopy && (
            <Alert>
              <AlertTitle>Ready-made segment</AlertTitle>
              <AlertDescription>Ready-made segments stay as they are. Saving creates your own copy with the changes.</AlertDescription>
            </Alert>
          )}

          <SectionCard title="Rules" description="AND rules narrow the audience; OR rules widen it.">
            <div className="space-y-4">
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Segment name" className="min-w-56 flex-1" error={nameError ? 'Enter a unique name for this segment.' : undefined}>
                  <Input value={shownName} placeholder="Name your segment" aria-invalid={nameError} onChange={(e) => { setName(e.target.value); setNameTouched(true); setNameError(false) }} />
                </Field>
                <Button variant="outline" onClick={() => { setNameTouched(false); setName(''); setNameError(false); if (suggested) toast.success(`Suggested name: ${suggested}`) }}>Suggest name</Button>
              </div>
              {!nameTouched && suggested && <p className="-mt-2 text-xs text-muted-foreground">Name suggested from the rules. Type to replace it.</p>}

              {/* toolbar */}
              <div role="toolbar" aria-label="Rule tools" className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/50 p-2">
                <Button variant="outline" size="sm" onClick={() => startAdd('did')}><Plus />Did event</Button>
                <Button variant="outline" size="sm" onClick={() => startAdd('didnt')}><Plus />Did not do event</Button>
                <Button variant="outline" size="sm" onClick={() => startAdd('attr')}><Plus />Has attribute</Button>
                <Separator orientation="vertical" className="h-5" />
                <Tooltip>
                  <TooltipTrigger render={<span />}>
                    <ToggleGroup aria-label="Connector for the next rule" value={[join]} onValueChange={(v) => { if (v.length) setJoin(v[v.length - 1] as 'and' | 'or') }} variant="outline" size="sm">
                      <ToggleGroupItem value="and">And</ToggleGroupItem>
                      <ToggleGroupItem value="or">Or</ToggleGroupItem>
                    </ToggleGroup>
                  </TooltipTrigger>
                  <TooltipContent>How the next rule you add connects to the previous one. Click the And or Or label beside a rule to change an existing link.</TooltipContent>
                </Tooltip>
                <Separator orientation="vertical" className="h-5" />
                <span className="text-xs text-muted-foreground">Refine selected event rule</span>
                <Button variant="ghost" size="sm" onClick={() => openModifier('date')}>Date</Button>
                <Button variant="ghost" size="sm" onClick={() => openModifier('property')}>Property</Button>
                <Button variant="ghost" size="sm" onClick={() => openModifier('occurred')}>Occurred</Button>
                <Button variant="ghost" size="sm" onClick={() => openModifier('time')}>Time</Button>
                <Separator orientation="vertical" className="h-5" />
                <Button variant="ghost" size="icon" aria-label="Undo" disabled={!hist.past.length} onClick={undo}><Undo2 /></Button>
                <Button variant="ghost" size="icon" aria-label="Redo" disabled={!hist.future.length} onClick={redo}><Redo2 /></Button>
              </div>

              {/* rule chips */}
              <div className="min-h-24">
                {rules.length === 0 ? (
                  <EmptyState className="rounded-md border border-dashed py-6" title="No rules yet" description="Ask the assistant to build them, or add a rule with the toolbar above." />
                ) : (
                  <ol className="space-y-2" aria-label="Segment rules">
                    {rules.map((r, i) => (
                      <li key={r.id} className="flex items-center gap-2">
                        {i > 0 ? (
                          <button type="button" onClick={() => toggleJoin(r.id)} className="h-9 w-12 shrink-0 rounded-md text-center text-xs font-medium transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50" aria-label={`Connector: ${r.join === 'and' ? 'And' : 'Or'}. Click to switch.`}>
                            <Badge variant={r.join === 'and' ? 'secondary' : 'info'}>{r.join === 'and' ? 'And' : 'Or'}</Badge>
                          </button>
                        ) : <span className="w-12 shrink-0 text-center text-xs text-muted-foreground">If</span>}
                        <div className={`flex min-w-0 flex-1 items-center gap-1 rounded-md border bg-card pl-3 text-sm ${selected === r.id ? 'border-primary bg-accent' : ''}`}>
                          <button type="button" className="min-h-9 min-w-0 flex-1 rounded-sm py-1 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50" onClick={() => { setSelected(r.id); if (r.type !== 'segment') setEditor({ rule: r, section: 'all', isNew: false }) }}>
                            {ruleText(r, resolve)}
                          </button>
                          {r.type !== 'segment' && <Button variant="ghost" size="icon" aria-label={`Edit rule: ${ruleText(r, resolve)}`} onClick={() => { setSelected(r.id); setEditor({ rule: r, section: 'all', isNew: false }) }}><Pencil /></Button>}
                          <Button variant="ghost" size="icon" aria-label={`Remove rule: ${ruleText(r, resolve)}`} onClick={() => removeRule(r.id)}><X /></Button>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => setSegDialog(true)}>Add segment</Button>
                <Button variant="outline" size="sm" onClick={clearAll}>Clear all</Button>
              </div>
            </div>
          </SectionCard>

          <SectionCard
            title="Reachable audience"
            description="Live count from your customer data. Only opted-in customers can be reached."
            action={<Button variant="outline" size="sm" disabled={!rules.length} onClick={() => exportSegmentCsv(shownName || 'segment', rules)}><Download />Export CSV</Button>}
          >
            <div className="space-y-4">
              <div>
                <p className="text-xs text-muted-foreground">Total audience</p>
                <p className="text-2xl font-semibold tabular-nums">{rules.length ? fmtNum(total) : '—'}</p>
                {rules.length > 0 && <p className="text-xs text-muted-foreground tabular-nums">{fmtPct(total, POOL_SIZE)} of {fmtNum(POOL_SIZE)} profiles</p>}
              </div>
              <div className="divide-y border-y" role="list" aria-label="Reachable customers by channel">
                {reachRows.map((c) => (
                  <div key={c.label} role="listitem" className="grid grid-cols-[6rem_1fr_4.5rem] items-center gap-3 py-2 text-sm">
                    <span className="text-muted-foreground">{c.label}</span>
                    <DataBar className="w-full" value={rules.length ? c.n : 0} max={total || 1} label={`${c.label}: share of the audience that is reachable`} showValue />
                    <span className="text-right font-medium tabular-nums">{rules.length ? fmtNum(c.n) : '—'}</span>
                  </div>
                ))}
              </div>
              {POOL_SIZE === 0 && <p className="text-sm text-muted-foreground">No customers yet, so every count is 0. <Link className="underline" href="/audience/upload">Import a CSV</Link> or <Link className="underline" href="/settings/store">connect Shopify</Link>.</p>}
              {POOL_SIZE > 0 && rules.length > 0 && total === 0 && <p className="text-sm text-muted-foreground">No customers match these rules. Try removing a rule or switching And to Or.</p>}
              {stats && stats.trend.length > 1 && (
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <p className="text-sm font-medium">Size over time</p>
                    <p className="text-xs text-muted-foreground tabular-nums">{TREND_LABELS[0]} to now · {fmtNum(stats.trend[0])} → {fmtNum(stats.trend[stats.trend.length - 1])}</p>
                  </div>
                  <Sparkline data={stats.trend} width={220} height={48} ariaLabel={`Segment size over six months, from ${fmtNum(stats.trend[0])} to ${fmtNum(stats.trend[stats.trend.length - 1])}`} />
                </div>
              )}
            </div>
          </SectionCard>
        </div>
      </div>

      <RuleEditor open={!!editor} rule={editor?.rule ?? null} section={editor?.section ?? 'all'} isNew={editor?.isNew ?? false} onSave={saveRule} onClose={() => setEditor(null)} />

      <Dialog open={segDialog} onOpenChange={setSegDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add a saved segment</DialogTitle>
            <DialogDescription>Combine the current audience with another saved segment.</DialogDescription>
          </DialogHeader>
          <ToggleGroup aria-label="How to combine" value={[segJoin]} onValueChange={(v) => { if (v.length) setSegJoin(v[v.length - 1] as 'and' | 'or') }} variant="outline" size="sm">
            <ToggleGroupItem value="and">In both (AND)</ToggleGroupItem>
            <ToggleGroupItem value="or">In either (OR)</ToggleGroupItem>
          </ToggleGroup>
          <div className="max-h-[40vh] space-y-2 overflow-y-auto">
            {defs.filter((d) => d.id !== existing?.id).map((d) => (
              <Tile key={d.id} onClick={() => addSegment(d)} className="flex items-center justify-between">
                <span>
                  <span className="font-medium">{d.name}</span>
                  <span className="block text-xs text-muted-foreground">{d.description}</span>
                </span>
                <span className="text-muted-foreground tabular-nums">{fmtNum(computeAudience(d.rules).total)}</span>
              </Tile>
            ))}
          </div>
          <DialogFooter><Button variant="outline" onClick={() => setSegDialog(false)}>Close</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function Message({ m, onSuggest, onStarter, disabled }: { m: ChatMsg; onSuggest: (s: Suggestion) => void; onStarter: (t: string) => void; disabled: boolean }) {
  const [open, setOpen] = useState(false)
  if (m.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground"><span className="sr-only">You: </span>{m.text}</div>
      </div>
    )
  }
  return (
    <div className="max-w-[92%] space-y-2">
      {m.pending ? (
        <div className="space-y-2 rounded-lg bg-muted px-3 py-2" aria-busy="true">
          <p className="text-xs text-muted-foreground">Building rules and counting customers…</p>
          <Skeleton className="h-3 w-3/4" />
          <Skeleton className="h-3 w-1/2" />
        </div>
      ) : (
        <div className="space-y-2 rounded-lg bg-muted px-3 py-2 text-sm">
          <p><span className="sr-only">Assistant: </span>{m.text}</p>
          {m.count !== undefined && <Badge variant="outline" className="tabular-nums">{fmtNum(m.count)} customers</Badge>}
          {m.steps && m.steps.length > 0 && (
            <Collapsible open={open} onOpenChange={setOpen}>
              <CollapsibleTrigger render={<Button variant="ghost" size="xs" className="-ml-2" />}>
                <ChevronDown className={`transition-transform ${open ? 'rotate-180' : ''}`} />
                {open ? 'Hide' : 'Show'} working ({m.steps.length} steps)
              </CollapsibleTrigger>
              <CollapsibleContent>
                <ol className="mt-1 space-y-1 border-l pl-3 text-xs text-muted-foreground">
                  {m.steps.map((s, i) => <li key={i}>{i + 1}. {s}</li>)}
                </ol>
              </CollapsibleContent>
            </Collapsible>
          )}
        </div>
      )}
      {m.starters && (
        <div className="flex flex-wrap gap-2">
          {STARTER_PROMPTS.map((p) => <Button key={p} variant="outline" size="sm" disabled={disabled} onClick={() => onStarter(p)} className="h-auto min-h-8 py-1 text-left whitespace-normal">{p}</Button>)}
        </div>
      )}
      {m.suggestions && m.suggestions.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs text-muted-foreground">Narrow it down</p>
          <div className="flex flex-wrap gap-2">
            {m.suggestions.map((s) => (
              <Button key={s.label} variant="outline" size="sm" disabled={disabled} onClick={() => onSuggest(s)}>
                {s.label}<span className="text-muted-foreground tabular-nums">{fmtNum(s.count)}</span>
              </Button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
