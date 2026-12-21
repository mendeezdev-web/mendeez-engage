"use client"

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { channelMeta } from '@/components/app/channel'
import { Field } from '@/components/app/field'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { EmptyState } from '@/components/app/empty-state'
import { Slider } from '@/components/ui/slider'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { fmtNum, fmtPct } from '@/lib/format'
import type { Channel } from '@/data/types'
import { attr } from '@/features/audience/rules'
import { saveSegment } from '@/features/audience/store'
import type { BuyerTarget } from './data'
import { SimpleSelect } from '@/components/app/simple-select'

export function FindBuyersDialog({ target, onClose }: { target: BuyerTarget | null; onClose: () => void }) {
  return (
    <Dialog open={!!target} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">{target && <Body key={target.id} target={target} onClose={onClose} />}</DialogContent>
    </Dialog>
  )
}

function Body({ target, onClose }: { target: BuyerTarget; onClose: () => void }) {
  const router = useRouter()
  const empty = target.likely === 0
  const [size, setSize] = useState(Math.max(1, Math.round(target.likely * 0.6)))
  const [channel, setChannel] = useState<Channel>('whatsapp')
  const chosen = target.matches.slice(0, size)
  /** Saved as a real segment. The buy score is approximated with the RFM total until a per-product model exists. */
  const saveAsSegment = () => saveSegment({
    id: `buyers-${target.id}`,
    name: `Likely buyers: ${target.title}`,
    description: `Top customers by buy score for ${target.title} (approximated by RFM score).`,
    rules: [attr('total_orders', '>=', '1'), attr('rfm_total', '>=', String(Math.max(8, 15 - Math.round((size / Math.max(1, target.likely)) * 6))))],
  }).id
  const reach = (c: 'whatsapp' | 'sms' | 'email' | 'push') => chosen.filter((x) => x.consent[c]?.optedIn).length
  const reachChannels = ['whatsapp', 'sms', 'email', 'push'] as const

  return (
    <>
      <DialogHeader>
        <DialogTitle>Find buyers for {target.title}</DialogTitle>
        <DialogDescription>Customers who have ordered in this product&apos;s category, best matches first.</DialogDescription>
      </DialogHeader>
      {empty ? (
        <EmptyState title="No likely buyers yet" description={`No customer has ordered ${target.category} before. Import customers or sync orders from Shopify to find buyers.`} />
      ) : (
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          {target.signals.map((s) => <Badge key={s} variant="outline">{s}</Badge>)}
        </div>

        <div className="space-y-3">
          <div className="flex items-end justify-between">
            <div>
              <Label htmlFor="audience-size">Audience size (top customers by score)</Label>
              <p className="text-xs text-muted-foreground">Out of {fmtNum(target.likely)} customers likely to buy. Adjust to widen or narrow.</p>
            </div>
            <p className="text-2xl font-semibold tabular-nums">{fmtNum(chosen.length)}</p>
          </div>
          {target.likely > 1 && <Slider id="audience-size" aria-label="Audience size" min={1} max={target.likely} step={1} value={[size]} onValueChange={(v) => setSize(Array.isArray(v) ? v[0] : v)} />}
        </div>

        <div className="grid grid-cols-2 divide-x rounded-md border text-center text-xs sm:grid-cols-4">
          {reachChannels.map((c) => (
            <div key={c} className="p-2">
              <p className="text-muted-foreground">{channelMeta[c].label} reachable</p>
              <p className="mt-0.5 text-sm font-semibold tabular-nums">{fmtNum(reach(c))}</p>
              <Progress aria-label={`${channelMeta[c].label} share of audience`} value={chosen.length > 0 ? (reach(c) / chosen.length) * 100 : 0} className="mt-1.5" />
              <p className="mt-1 text-muted-foreground tabular-nums">{fmtPct(reach(c), chosen.length, 0)}</p>
            </div>
          ))}
        </div>

        <div>
          <h3 className="mb-2">Top matches</h3>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Customer</TableHead>
                <TableHead>Why</TableHead>
                <TableHead className="text-right">Score</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {chosen.slice(0, 5).map((b) => (
                <TableRow key={b.id}>
                  <TableCell>{b.name}{b.city && <span className="text-xs text-muted-foreground"> · {b.city}</span>}</TableCell>
                  <TableCell className="text-muted-foreground">{b.totalOrders} orders, bought {target.category} before</TableCell>
                  <TableCell className="text-right tabular-nums">{b.rfm.r + b.rfm.f + b.rfm.m}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>

        <Field label="Send on">
          <SimpleSelect aria-label="Send on" className="w-full" value={channel} onChange={(v) => setChannel(v as Channel)} options={(Object.keys(channelMeta) as Channel[]).map((c) => ({ value: c, label: channelMeta[c].label }))} />
        </Field>
      </div>
      )}
      <DialogFooter>
        <Button variant="outline" disabled={empty} onClick={() => { saveAsSegment(); toast.success(`Saved "Likely buyers: ${target.title}" as a segment`); onClose() }}>Save as segment</Button>
        <Button disabled={empty} onClick={() => { const id = saveAsSegment(); toast.success(`Campaign started for likely buyers of ${target.title}`); onClose(); router.push(`/campaigns/new/${channel}?segment=${id}`) }}>Start campaign</Button>
      </DialogFooter>
    </>
  )
}
