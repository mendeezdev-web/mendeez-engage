"use client"

import Link from 'next/link'
import { toast } from 'sonner'
import { ExternalLink, UserPlus } from 'lucide-react'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { customers } from '@/data/collections'
import { fmtNum, fmtRs } from '@/lib/format'
import type { Conversation } from './data'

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
const orderTone = (s: string): Tone => (s === 'Refused' || s === 'Returned' ? 'destructive' : s === 'Delivered' ? 'success' : 'warning')

export function ProfilePanel({ conv }: { conv: Conversation }) {
  const customer = conv.customerId ? customers.find((c) => c.id === conv.customerId) : undefined

  return (
    <div className="space-y-4 p-4">
      <div className="flex items-center gap-3">
        <Avatar className="size-11"><AvatarFallback>{initials(conv.name)}</AvatarFallback></Avatar>
        <div className="min-w-0">
          <h3 className="truncate text-sm font-medium">{conv.name}</h3>
          <p className="text-xs text-muted-foreground tabular-nums">{conv.phone}</p>
        </div>
      </div>

      {customer ? (
        <>
          <div className="flex flex-wrap gap-1.5">
            <Badge variant="secondary" className="capitalize">{customer.lifecycle.replace('-', ' ')}</Badge>
            <Badge variant="outline">{customer.city}</Badge>
            <Badge variant="outline">{customer.language}</Badge>
            {customer.segments.map((s) => <Badge key={s} variant={s === 'High COD risk' ? 'destructive' : 'outline'}>{s}</Badge>)}
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-y py-3">
            <Stat label="Orders" value={fmtNum(customer.totalOrders)} />
            <Stat label="Total spent" value={fmtRs(customer.totalSpent)} />
            <Stat label="Avg order value" value={fmtRs(customer.aov)} />
            <Stat label="COD return rate" value={`${customer.codReturnRate}%`} />
          </dl>
          <dl className="space-y-1.5 text-xs">
            <div><dt className="text-muted-foreground">WhatsApp consent</dt><dd className="font-medium">{customer.consent.whatsapp.optedIn ? `Opted in (${customer.consent.whatsapp.source}, ${customer.consent.whatsapp.date})` : 'Not opted in'}</dd></div>
            <div><dt className="text-muted-foreground">Interested in</dt><dd className="font-medium">{customer.topCategories.join(', ')}</dd></div>
            {customer.email && <div><dt className="text-muted-foreground">Email</dt><dd className="font-medium break-all">{customer.email}</dd></div>}
          </dl>
          <Button variant="outline" className="w-full" nativeButton={false} render={<Link href={`/audience/profiles/${customer.id}`} />}>
            <ExternalLink /> Open full profile
          </Button>
        </>
      ) : (
        <div className="space-y-2 border-y py-3 text-sm">
          <p className="font-medium">No profile yet</p>
          <p className="text-xs text-muted-foreground">This number has not ordered or signed up. Creating a profile lets us match future activity.</p>
          <Button variant="outline" onClick={() => toast.info('Profiles are created automatically from orders, sign-ups and uploads. This number has none yet.')}><UserPlus /> Create profile</Button>
        </div>
      )}

      {conv.campaign && (
        <>
          <Separator />
          <div className="space-y-2">
            <h4 className="text-sm font-medium">Campaign</h4>
            <div className="min-w-0">
              <Link href={`/campaigns/${conv.campaign.id}`} className="text-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:underline">{conv.campaign.name}</Link>
              <p className="text-xs text-muted-foreground">{conv.campaign.kind === 'button' ? 'Customer tapped a button in this campaign' : 'Customer replied to this campaign'}</p>
            </div>
          </div>
        </>
      )}

      <Separator />
      <div className="space-y-2">
        <h4 className="text-sm font-medium">Order history</h4>
        {conv.orders.length === 0 ? (
          <p className="text-sm text-muted-foreground">No orders yet. Orders from this number will list here.</p>
        ) : (
          <Table>
            <TableHeader><TableRow><TableHead>Order</TableHead><TableHead className="text-right">Total</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
            <TableBody>
              {conv.orders.map((o) => (
                <TableRow key={o.id}>
                  <TableCell>
                    <p className="font-medium">{o.id}</p>
                    <p className="text-xs text-muted-foreground tabular-nums">{o.date} · {o.payment}</p>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{fmtRs(o.total)}</TableCell>
                  <TableCell>
                    <Badge variant={orderTone(o.status)}>{o.status}</Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </div>
  )
}
