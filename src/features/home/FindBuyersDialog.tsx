"use client"

import Link from 'next/link'
import { channelMeta } from '@/components/app/channel'
import { EmptyState } from '@/components/app/empty-state'
import { ErrorState } from '@/components/app/error-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useApiQuery, withQuery } from '@/lib/api-client'
import { fmtNum, fmtPct } from '@/lib/format'
import type { HomeProduct, ProductBuyers } from './data'

export function FindBuyersDialog({ target, onClose }: { target: HomeProduct | null; onClose: () => void }) {
  return (
    <Dialog open={!!target} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">{target && <Body key={target.id} target={target} />}</DialogContent>
    </Dialog>
  )
}

const reachChannels = ['whatsapp', 'sms', 'email'] as const

function Body({ target }: { target: HomeProduct }) {
  const q = useApiQuery<ProductBuyers>(withQuery('/api/admin/home/buyers/top', { productId: target.id }))
  const top = q.data?.top ?? []
  const reach = (c: (typeof reachChannels)[number]) => top.filter((x) => x.channels.includes(c)).length

  return (
    <>
      <DialogHeader>
        <DialogTitle>Find buyers for {target.title}</DialogTitle>
        <DialogDescription>Customers with the highest buy score for this product, best matches first.</DialogDescription>
      </DialogHeader>

      {q.loading && !q.data ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading buyers"><Skeleton className="h-16 w-full" /><Skeleton className="h-32 w-full" /></div>
      ) : q.error && !q.data ? (
        <ErrorState title="Could not load likely buyers" description={q.error} onRetry={q.reload} />
      ) : !q.data || q.data.likely === 0 ? (
        <EmptyState title="No buy scores for this product yet" description="Scores are calculated every day from your customers and orders. They appear here once customers and orders have been imported and the daily job has run." />
      ) : (
        <div className="space-y-4">
          <p className="text-sm"><span className="text-2xl font-semibold tabular-nums">{fmtNum(q.data.likely)}</span> <span className="text-muted-foreground">customers with a buy score for this product</span></p>

          <div className="grid grid-cols-3 divide-x rounded-md border text-center text-xs">
            {reachChannels.map((c) => (
              <div key={c} className="p-2">
                <p className="text-muted-foreground">{channelMeta[c].label} reachable</p>
                <p className="mt-0.5 text-sm font-semibold tabular-nums">{fmtNum(reach(c))}</p>
                <Progress aria-label={`${channelMeta[c].label} share of the top matches`} value={top.length > 0 ? (reach(c) / top.length) * 100 : 0} className="mt-1.5" />
                <p className="mt-1 text-muted-foreground tabular-nums">{fmtPct(reach(c), top.length, 0)}</p>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">Reach is for the top {top.length} matches below, counting customers who have opted in to each channel.</p>

          <div>
            <h3 className="mb-2">Top matches</h3>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Customer</TableHead>
                  <TableHead>Reachable on</TableHead>
                  <TableHead className="text-right">Score</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {top.slice(0, 8).map((b) => (
                  <TableRow key={b.id}>
                    <TableCell>{b.name ?? 'Unnamed'}{b.city && <span className="text-xs text-muted-foreground"> · {b.city}</span>}<span className="block text-xs text-muted-foreground">{b.orders} orders</span></TableCell>
                    <TableCell>{b.channels.length === 0 ? <span className="text-xs text-muted-foreground">No opt-in</span> : <div className="flex flex-wrap gap-1">{b.channels.filter((c): c is (typeof reachChannels)[number] => (reachChannels as readonly string[]).includes(c)).map((c) => <Badge key={c} variant="outline">{channelMeta[c].label}</Badge>)}</div>}</TableCell>
                    <TableCell className="text-right tabular-nums">{b.score.toFixed(2)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <p className="text-xs text-muted-foreground">Buy scores are not a segment rule yet, so this list cannot be saved as a segment from here. Build a similar audience in the segment builder.</p>
        </div>
      )}
      <DialogFooter>
        <Button variant="outline" nativeButton={false} render={<Link href="/audience/segments/new" />}>Open segment builder</Button>
      </DialogFooter>
    </>
  )
}
