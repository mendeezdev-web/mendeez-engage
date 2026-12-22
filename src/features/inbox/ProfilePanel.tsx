"use client"

import Link from 'next/link'
import { ExternalLink, Link2 } from 'lucide-react'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { fmtNum, fmtRs } from '@/lib/format'
import { ChannelTag, channelLabel } from './channels'
import type { ChannelState, Consent, ThreadResponse } from './data'

const initials = (n: string) => n.split(' ').map((p) => p[0]).slice(0, 2).join('')

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-semibold tabular-nums">{value}</dd>
    </div>
  )
}

type Tone = 'destructive' | 'success' | 'warning'
const orderTone = (s: string): Tone => (s === 'refused' || s === 'returned' || s === 'cancelled' ? 'destructive' : s === 'delivered' ? 'success' : 'warning')
const consentLabel: Record<Consent, string> = { opted_in: 'Opted in', opted_out: 'Opted out', unknown: 'No consent recorded' }
const blockedWhy: Record<NonNullable<ChannelState['reason']>, string> = {
  no_address: 'No contact detail', suppressed: 'On the suppression list', unreachable: 'Number not reachable', no_consent: 'Has not written here, no opt-in', window_closed: '24-hour reply window closed',
}
const shortDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

export function ProfilePanel({ thread, onLink }: { thread: ThreadResponse; onLink?: () => void }) {
  const c = thread.customer
  const name = c.displayName || c.name || c.phone || c.email || 'Unknown sender'

  return (
    <div className="space-y-4 p-4">
      <div className="flex items-center gap-3">
        <Avatar className="size-11"><AvatarFallback>{initials(name)}</AvatarFallback></Avatar>
        <div className="min-w-0">
          <h3 className="truncate text-sm font-medium">{name}</h3>
          <p className="truncate text-xs text-muted-foreground tabular-nums">{c.phone ?? c.email ?? (c.unlinked ? 'No phone or email yet' : '')}</p>
        </div>
      </div>
      {c.unlinked && (
        <div className="space-y-2 rounded-md border p-3 text-sm">
          <p className="flex items-center gap-2 font-medium"><Badge variant="warning">Unlinked</Badge> Not matched to a store customer</p>
          <p className="text-xs text-muted-foreground">We only know this person by their {thread.conversations.map((x) => channelLabel(x.channel)).join(', ')} id. If they are already a customer, link the thread so their orders and other messages show here.</p>
          {onLink && <Button variant="outline" className="w-full" onClick={onLink}><Link2 /> Link to existing customer</Button>}
        </div>
      )}

      {thread.customerId ? (
        <>
          <div className="flex flex-wrap gap-1.5">
            {c.lifecycle && <Badge variant="secondary" className="capitalize">{c.lifecycle.replace('-', ' ')}</Badge>}
            {c.city && <Badge variant="outline">{c.city}</Badge>}
            {c.language && <Badge variant="outline">{c.language}</Badge>}
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-y py-3">
            <Stat label="Orders" value={fmtNum(c.totalOrders ?? 0)} />
            <Stat label="Total spent" value={fmtRs(c.totalSpent ?? 0)} />
            <Stat label="Avg order value" value={fmtRs(c.aov ?? 0)} />
            <Stat label="COD return rate" value={`${c.codReturnRate ?? 0}%`} />
          </dl>

          <div className="space-y-2">
            <h4 className="text-sm font-medium">Channels and consent</h4>
            <ul className="space-y-2">
              {thread.channels.map((ch) => (
                <li key={ch.channel} className="space-y-0.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <ChannelTag channel={ch.channel} />
                    {ch.replyOnly ? <Badge variant="outline">Reply-only</Badge> : <Badge variant={ch.consent === 'opted_in' ? 'success' : ch.consent === 'opted_out' ? 'destructive' : 'outline'}>{consentLabel[ch.consent]}</Badge>}
                  </div>
                  <p className="truncate text-muted-foreground tabular-nums">{ch.replyOnly ? `Customer id …${(ch.address ?? '').slice(-4)}` : ch.address ?? 'No contact detail'}{ch.reason && ` · ${blockedWhy[ch.reason]}`}</p>
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">Replies to a customer message do not need marketing consent. Campaigns do.</p>
          </div>

          <Button variant="outline" className="w-full" nativeButton={false} render={<Link href={`/audience/profiles/${thread.customerId}`} />}>
            <ExternalLink /> Open full profile
          </Button>
        </>
      ) : (
        <div className="space-y-2 border-y py-3 text-sm">
          <p className="font-medium">No profile yet</p>
          <p className="text-xs text-muted-foreground">This sender could not be matched to a customer. Replies need a profile; profiles are created from orders, sign-ups, uploads and new inbound messages.</p>
        </div>
      )}

      {thread.campaign && (
        <>
          <Separator />
          <div className="space-y-2">
            <h4 className="text-sm font-medium">Campaign</h4>
            <div className="min-w-0">
              <Link href={`/campaigns/${thread.campaign.id}`} className="text-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:underline">{thread.campaign.name}</Link>
              <p className="text-xs text-muted-foreground">Conversation started from this campaign</p>
            </div>
          </div>
        </>
      )}

      <Separator />
      <div className="space-y-2">
        <h4 className="text-sm font-medium">Order history</h4>
        {thread.orders.length === 0 ? (
          <p className="text-sm text-muted-foreground">No orders yet. Orders from this customer will list here.</p>
        ) : (
          <Table>
            <TableHeader><TableRow><TableHead>Order</TableHead><TableHead className="text-right">Total</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
            <TableBody>
              {thread.orders.map((o) => (
                <TableRow key={o.id}>
                  <TableCell>
                    <p className="font-medium">{o.number ?? 'Order'}</p>
                    <p className="text-xs text-muted-foreground tabular-nums">{shortDate(o.date)} · {o.payment}</p>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{fmtRs(o.total)}</TableCell>
                  <TableCell><Badge variant={orderTone(o.status)} className="capitalize">{o.status}</Badge></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </div>
  )
}
