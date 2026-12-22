"use client"

import { Fragment, useEffect, useRef } from 'react'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { ChannelTag } from './channels'
import type { Delivery, TimelineItem } from './data'
import { MessageText } from './urdu'

const deliveryLabel: Record<Delivery, string> = { queued: 'Queued', sent: 'Sent', delivered: 'Delivered', read: 'Read', failed: 'Failed', blocked: 'Not sent' }
const reasonLabel: Record<string, string> = {
  no_order: 'service replies need an order on the profile',
  suppressed: 'address is suppressed',
  no_address: 'no contact detail',
  whatsapp_unavailable: 'number is not on WhatsApp',
  not_opted_in: 'customer has not opted in',
  opted_out: 'customer opted out',
  frequency_cap: 'frequency cap',
  quiet_hours: 'quiet hours',
}

const time = (at: string) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
const dayKey = (at: string) => { const d = new Date(at); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}` }

function dayLabel(at: string, now: Date) {
  const d = new Date(at)
  const diff = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86_400_000)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Yesterday'
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

export function ThreadView({ items, customer, now, truncated }: { items: TimelineItem[]; customer: string; now: Date; truncated: boolean }) {
  const bottom = useRef<HTMLDivElement>(null)
  const last = items.at(-1)?.id
  useEffect(() => { bottom.current?.scrollIntoView({ block: 'end' }) }, [last])

  return (
    <div role="log" aria-label={`Conversation with ${customer}`} className="space-y-3 p-4">
      {truncated && <p className="text-center text-xs text-muted-foreground">Showing the most recent messages.</p>}
      {items.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">No messages yet.</p>}
      {items.map((m, i) => (
        <Fragment key={m.id}>
          {(i === 0 || dayKey(items[i - 1]!.at) !== dayKey(m.at)) && (
            <p className="py-1 text-center text-xs font-medium text-muted-foreground"><span className="rounded-full bg-muted px-2.5 py-0.5">{dayLabel(m.at, now)}</span></p>
          )}
          <Bubble m={m} customer={customer} />
        </Fragment>
      ))}
      <div ref={bottom} />
    </div>
  )
}

function Bubble({ m, customer }: { m: TimelineItem; customer: string }) {
  const mine = m.direction === 'out'
  const automated = m.source.type === 'campaign' || m.source.type === 'journey' || m.source.type === 'cod' || m.source.type === 'automated'
  const kind = m.kind === 'button' ? 'Button tap' : m.kind === 'template' ? 'Template' : undefined
  const label = [mine ? m.source.label : undefined, kind].filter(Boolean).join(' · ')
  const failed = m.status === 'failed' || m.status === 'blocked'
  return (
    <div className={cn('flex', mine ? 'justify-end' : 'justify-start')}>
      <div className={cn('max-w-[75%] space-y-1 rounded-lg px-3 py-2 text-sm', mine ? (m.source.type === 'bot' || automated ? 'bg-secondary text-secondary-foreground' : 'bg-primary text-primary-foreground') : 'bg-muted text-foreground')}>
        <div className="flex flex-wrap items-center gap-1.5">
          <ChannelTag channel={m.channel} />
          {label ? <span className="text-xs font-medium">{label}</span> : !mine && <span className="sr-only">{customer} wrote:</span>}
        </div>
        {m.subject && <p className="text-xs font-semibold">Subject: {m.subject}</p>}
        <MessageText text={m.text} />
        {m.attachments.length > 0 && (
          <ul className="space-y-0.5 text-xs">
            {m.attachments.map((a, i) => <li key={i}>{a.url ? <a href={a.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">Open {a.type.replace(/_/g, ' ')}</a> : <span>{a.type.replace(/_/g, ' ')} (no link)</span>}</li>)}
          </ul>
        )}
        <p className="flex flex-wrap items-center justify-end gap-1 text-xs tabular-nums">
          <span>{time(m.at)}</span>
          {mine && m.status && <span>· {deliveryLabel[m.status]}</span>}
        </p>
        {mine && failed && <p role="status" className="text-xs">{m.statusReason ? reasonLabel[m.statusReason] ?? m.statusReason : 'The message was not delivered.'}</p>}
        {mine && m.status === 'queued' && <Badge variant="outline" className="sr-only">Waiting to be sent</Badge>}
      </div>
    </div>
  )
}
