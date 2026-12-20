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
import { Slider } from '@/components/ui/slider'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { fmtNum } from '@/data/mock'
import type { Channel } from '@/data/types'
import { attr } from '@/features/audience/rules'
import { saveSegment } from '@/features/audience/store'
import { channelShare, sampleBuyers, type BuyerTarget } from './data'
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
  const recommended = Math.min(target.likely, Math.round(target.likely * 0.6 / 100) * 100)
  const [size, setSize] = useState(recommended)
  const [channel, setChannel] = useState<Channel>('whatsapp')
  const conv = target.conv * (1.25 - 0.5 * (size / target.likely))
  /** Saved as a real segment. The buy score is approximated with the RFM total until a per-product model exists. */
  const saveAsSegment = () => saveSegment({
    id: `buyers-${target.id}`,
    name: `Likely buyers: ${target.title}`,
    description: `Top customers by buy score for ${target.title} (approximated by RFM score).`,
    rules: [attr('total_orders', '>=', '1'), attr('rfm_total', '>=', String(Math.max(8, 15 - Math.round((size / target.likely) * 6))))],
  }).id
  const reach = (c: keyof typeof channelShare) => Math.round(size * channelShare[c])

  return (
    <>
      <DialogHeader>
        <DialogTitle>Find buyers for {target.title}</DialogTitle>
        <DialogDescription>Customers scored by how likely they are to buy this, based on past orders, views, carts, similar customers, price range and sale behaviour.</DialogDescription>
      </DialogHeader>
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
            <p className="text-2xl font-semibold tabular-nums">{fmtNum(size)}</p>
          </div>
          <Slider id="audience-size" aria-label="Audience size" min={100} max={target.likely} step={100} value={[size]} onValueChange={(v) => setSize(Array.isArray(v) ? v[0] : v)} />
          <p className="text-xs text-muted-foreground">Predicted conversion: <span className="font-medium text-foreground">{conv.toFixed(1)}%</span> · about {fmtNum(Math.round(size * conv / 100))} orders</p>
        </div>

        <div className="grid grid-cols-2 divide-x rounded-md border text-center text-xs sm:grid-cols-4">
          {(Object.keys(channelShare) as (keyof typeof channelShare)[]).map((c) => (
            <div key={c} className="p-2">
              <p className="text-muted-foreground">{channelMeta[c].label} reachable</p>
              <p className="mt-0.5 text-sm font-semibold tabular-nums">{fmtNum(reach(c))}</p>
              <Progress aria-label={`${channelMeta[c].label} share of audience`} value={channelShare[c] * 100} className="mt-1.5" />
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
              {sampleBuyers.map((b) => (
                <TableRow key={b.name}>
                  <TableCell>{b.name}<span className="text-xs text-muted-foreground"> · {b.city}</span></TableCell>
                  <TableCell className="text-muted-foreground">{b.why}</TableCell>
                  <TableCell className="text-right tabular-nums">{b.score}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>

        <Field label="Send on">
          <SimpleSelect aria-label="Send on" className="w-full" value={channel} onChange={(v) => setChannel(v as Channel)} options={(Object.keys(channelMeta) as Channel[]).map((c) => ({ value: c, label: channelMeta[c].label }))} />
        </Field>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={() => { saveAsSegment(); toast.success(`Saved "Likely buyers: ${target.title}" as a segment`); onClose() }}>Save as segment</Button>
        <Button onClick={() => { const id = saveAsSegment(); toast.success(`Campaign started for likely buyers of ${target.title}`); onClose(); router.push(`/campaigns/new/${channel}?segment=${id}`) }}>Start campaign</Button>
      </DialogFooter>
    </>
  )
}
