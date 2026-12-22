"use client"

import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { RotateCcw, Send, UserCheck } from 'lucide-react'
import { SimpleSelect } from '@/components/app/simple-select'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { api } from '@/lib/api-client'
import { smsInfo } from '@/server/lib/sms'
import { channelIcon, channelLabel } from './channels'
import { quickReplies, type ChannelState, type InboxMeta, type ThreadResponse } from './data'
import { MessageText } from './urdu'

const SMS_MAX_PARTS = 10 // same limit as the server
const whyBlocked: Record<NonNullable<ChannelState['reason']>, string> = {
  no_address: 'no contact detail', suppressed: 'suppressed', unreachable: 'not reachable', no_consent: 'never wrote here and has not opted in', window_closed: 'the 24-hour reply window is closed',
}

function fmtLeft(closesAt: string, now: Date) {
  const ms = new Date(closesAt).getTime() - now.getTime()
  if (ms <= 0) return null
  const h = Math.floor(ms / 3_600_000)
  return `${h}h ${String(Math.floor((ms % 3_600_000) / 60_000)).padStart(2, '0')}m`
}

export function Composer({ thread, meta, now, onChanged }: { thread: ThreadResponse; meta: InboxMeta | undefined; now: Date; onChanged: () => void }) {
  // a channel whose 24-hour window is closed stays selectable so the agent sees WHY the reply is blocked (and can switch channel)
  const options = thread.channels.filter((c) => c.canReply || c.reason === 'window_closed')
  const [channel, setChannel] = useState('')
  const [text, setText] = useState('')
  const [subject, setSubject] = useState('')
  const [tplId, setTplId] = useState('')
  const [params, setParams] = useState<string[]>([])
  const [sending, setSending] = useState(false)

  // a new customer: start on the channel they wrote on last
  useEffect(() => { setChannel(thread.defaultChannel ?? ''); setText(''); setSubject('') }, [thread.key]) // eslint-disable-line react-hooks/exhaustive-deps
  const state = options.find((c) => c.channel === channel) ?? options[0]
  const conv = state ? thread.conversations.find((c) => c.channel === state.channel && c.status !== 'closed') : undefined
  const closedOnly = !!state && !conv && thread.conversations.some((c) => c.channel === state.channel)

  const templates = meta?.templates ?? []
  const tpl = templates.find((t) => t.id === tplId) ?? templates[0]
  useEffect(() => { setParams(Array.from({ length: tpl?.variableKeys.length ?? 0 }, () => '')) }, [tpl?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const preview = useMemo(() => (tpl?.body ?? '').replace(/\{\{\s*(\d+)\s*\}\}/g, (_, n: string) => params[Number(n) - 1] || `{{${n}}}`), [tpl, params])

  async function send(body: Record<string, unknown>) {
    if (!thread.customerId || !state) return
    setSending(true)
    const r = await api.post<{ status: 'queued' | 'sent' }>(`/api/admin/inbox/customers/${thread.customerId}/reply`, { channel: state.channel, clientMessageId: crypto.randomUUID(), ...body })
    setSending(false)
    if (!r.ok) { toast.error(r.error); return }
    toast.success(r.data.status === 'sent' ? `Sent on ${channelLabel(state.channel)}. The visitor sees it within seconds.` : `Queued on ${channelLabel(state.channel)}. It goes out through the send gate.`)
    setText(''); setSubject('')
    onChanged()
  }

  function sendText() {
    if (!state) return
    const t = text.trim()
    if (!t) { toast.error('Message should not be empty'); return }
    if (state.composer.subject && !subject.trim()) { toast.error('Add a subject'); return }
    if (state.composer.counter === 'sms' && smsInfo(t).parts > SMS_MAX_PARTS) { toast.error(`SMS is too long (limit ${SMS_MAX_PARTS} parts)`); return }
    void send({ text: t, ...(state.composer.subject ? { subject: subject.trim() } : {}) })
  }

  async function act(call: Promise<{ ok: boolean }>, ok: string) {
    const r = (await call) as { ok: boolean; error?: string }
    if (r.ok) { toast.success(ok); onChanged() } else toast.error(r.error ?? 'Something went wrong')
  }

  if (!thread.customerId) {
    return <Alert><AlertTitle>No customer profile</AlertTitle><AlertDescription>This sender is not matched to a customer yet, so replies are not available.</AlertDescription></Alert>
  }
  if (!state) {
    return (
      <Alert variant="destructive">
        <AlertTitle>No channel available to reply on</AlertTitle>
        <AlertDescription>{thread.channels.map((c) => `${c.label}: ${c.reason ? whyBlocked[c.reason] : 'unavailable'}`).join('. ')}.</AlertDescription>
      </Alert>
    )
  }

  const channelTabs = options.length > 1 && (
    <Tabs value={state.channel} onValueChange={(v) => setChannel(String(v))} aria-label="Reply channel">
      <TabsList>
        {options.map((o) => { const Icon = channelIcon(o.channel); return <TabsTrigger key={o.channel} value={o.channel}><Icon aria-hidden /> {o.label}{o.unread > 0 && <span className="text-muted-foreground tabular-nums"> {o.unread}</span>}</TabsTrigger> })}
      </TabsList>
    </Tabs>
  )

  if (closedOnly) {
    return (
      <div className="space-y-2">
        {channelTabs}
        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="text-muted-foreground">The {state.label} conversation is closed. Re-open it to reply.</span>
          <Button variant="outline" onClick={() => void act(api.patch(`/api/admin/inbox/customers/${thread.key}`, { status: 'open' }), 'Conversation re-opened')}><RotateCcw /> Re-open</Button>
        </div>
      </div>
    )
  }

  if (conv?.status === 'bot') {
    return (
      <div className="space-y-2">
        {channelTabs}
        <Alert>
          <AlertTitle>The chatbot is handling this conversation</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>It hands over to a person when it cannot help. You can take over at any time.</span>
            <Button onClick={() => void act(api.post(`/api/admin/inbox/customers/${thread.key}/handover`), 'You took over from the chatbot')}><UserCheck /> Take over</Button>
          </AlertDescription>
        </Alert>
      </div>
    )
  }

  if (state.reason === 'window_closed') {
    const hours = meta?.channels.find((c) => c.id === state.channel)?.windowHours ?? 24
    return (
      <div className="space-y-2">
        {channelTabs}
        <Alert variant="destructive">
          <AlertTitle>Reply blocked: the {hours}-hour window on {state.label} is closed</AlertTitle>
          <AlertDescription>{state.label} only allows a reply within {hours} hours of the customer&apos;s last message, and has no template to re-open it. The reply box opens again as soon as they write to you. Until then you can reply on another channel{options.length > 1 ? ' (use the tabs above)' : ''}.</AlertDescription>
        </Alert>
      </div>
    )
  }

  if (state.mode === 'template') {
    const missing = !tpl || params.some((p) => !p.trim())
    return (
      <div className="space-y-2">
        {channelTabs}
        <Alert variant="destructive">
          <AlertTitle>Free-form replies are blocked</AlertTitle>
          <AlertDescription>The customer last wrote on {state.label} more than {meta?.channels.find((c) => c.id === state.channel)?.windowHours ?? 24} hours ago. Only an approved template can be sent now. Once they reply, the window re-opens.</AlertDescription>
        </Alert>
        <div className="flex flex-wrap items-center gap-2">
          <SimpleSelect aria-label="Template to send" className="min-w-64 flex-1" value={tpl?.id ?? ''} onChange={setTplId} options={templates.map((t) => ({ value: t.id, label: `${t.name} (${t.language})` }))} placeholder="No approved templates" />
          <Button disabled={missing || sending} onClick={() => tpl && void send({ template: { id: tpl.id, params } })}>Send template</Button>
        </div>
        {tpl && tpl.variableKeys.length > 0 && (
          <div className="grid gap-2 sm:grid-cols-2">
            {tpl.variableKeys.map((k, i) => <Input key={k} aria-label={`Value for {{${k}}}`} placeholder={`Value for {{${k}}}`} value={params[i] ?? ''} onChange={(e) => setParams((p) => p.map((x, j) => (j === i ? e.target.value : x)))} />)}
          </div>
        )}
        {!tpl ? <p className="text-xs text-muted-foreground">No approved WhatsApp templates yet. Create and submit one under Templates.</p> : <MessageText text={preview} className="rounded-md bg-muted p-2.5 text-xs text-muted-foreground" />}
      </div>
    )
  }

  const info = state.composer.counter === 'sms' ? smsInfo(text) : null
  const left = state.windowClosesAt ? fmtLeft(state.windowClosesAt, now) : null
  const instant = meta?.channels.find((c) => c.id === state.channel)?.instantDelivery
  return (
    <div className="space-y-2">
      {channelTabs}
      <div className="flex flex-wrap gap-1.5">
        {quickReplies.map((q) => <Button key={q.label} variant="outline" size="sm" onClick={() => setText(q.text)}>{q.label}</Button>)}
      </div>
      {state.composer.subject && <Input aria-label="Email subject" placeholder="Subject" maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} />}
      <div className="flex items-end gap-2">
        <Textarea aria-label={`Reply on ${state.label}`} rows={2} className="min-h-16" maxLength={state.composer.maxChars} placeholder={`Reply on ${state.label}. Enter sends, Shift+Enter adds a new line.`} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !state.composer.subject) { e.preventDefault(); sendText() } }} />
        <Button disabled={sending} onClick={sendText}><Send /> Send reply</Button>
      </div>
      <p className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground tabular-nums" aria-live="polite">
        <span>{info ? `${info.length} characters · ${info.parts} SMS part${info.parts > 1 ? 's' : ''} (${info.encoding})${info.parts > SMS_MAX_PARTS ? ' · too long' : ''}` : `${text.length} / ${state.composer.maxChars}`}</span>
        {left && <span>{state.composer.templates ? 'Free-form window' : 'Reply window'} closes in {left}</span>}
        {instant && <span>Shown in the visitor&apos;s chat window within a few seconds</span>}
      </p>
    </div>
  )
}
