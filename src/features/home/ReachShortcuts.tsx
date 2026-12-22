"use client"

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { channelMeta, SHOWN_CHANNELS } from '@/components/app/channel'
import { ErrorState } from '@/components/app/error-state'
import { Field } from '@/components/app/field'
import { SectionCard } from '@/components/app/section-card'
import { SimpleSelect } from '@/components/app/simple-select'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { fmtNum } from '@/lib/format'
import type { Channel } from '@/data/types'
import { saveSegment } from '@/features/audience/store'
import { useLiveShortcuts, type LiveShortcut } from './liveShortcuts'

export function ReachShortcuts() {
  const [active, setActive] = useState<LiveShortcut | null>(null)
  const { items, reload } = useLiveShortcuts()
  const failed = items.find((s) => s.state.status === 'error')
  return (
    <>
      <SectionCard flush title="Ready-made audiences" description="Preview an audience, then save it or start a campaign">
        {failed && failed.state.status === 'error' && items.every((s) => s.state.status === 'error') ? (
          <ErrorState title="Could not count these audiences" description={failed.state.error} onRetry={reload} />
        ) : (
          <ul className="divide-y">
            {items.map((s) => (
              <li key={s.id}>
                <Button variant="ghost" className="h-auto w-full justify-start gap-3 rounded-none px-4 py-2.5 text-left font-normal whitespace-normal" disabled={s.state.status !== 'ready'} onClick={() => setActive(s)}>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{s.title}</span>
                    <span className="block text-xs text-muted-foreground">{s.description}</span>
                  </span>
                  {s.state.status === 'loading' && <Skeleton className="h-5 w-10" />}
                  {s.state.status === 'error' && <Badge variant="outline">Not counted</Badge>}
                  {s.state.status === 'ready' && <Badge variant="secondary" className="tabular-nums">{s.state.complete ? '' : 'at least '}{fmtNum(s.state.size)}<span className="sr-only"> customers</span></Badge>}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
      <Dialog open={!!active} onOpenChange={(o) => !o && setActive(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">{active && active.state.status === 'ready' && <Preview key={active.id} shortcut={active} state={active.state} onClose={() => setActive(null)} />}</DialogContent>
      </Dialog>
    </>
  )
}

function Preview({ shortcut, state, onClose }: { shortcut: LiveShortcut; state: Extract<LiveShortcut['state'], { status: 'ready' }>; onClose: () => void }) {
  const router = useRouter()
  const [channel, setChannel] = useState<Channel>('whatsapp')
  const [busy, setBusy] = useState(false)
  const reachable: Record<Channel, number> = { ...state.reach, popup: state.size }

  /** Saves the rules as a real segment, then goes where the user asked. */
  const save = async (then: (id: string) => string, message: string) => {
    setBusy(true)
    const r = await saveSegment({ name: shortcut.title, description: shortcut.description, rules: shortcut.liveRules })
    setBusy(false)
    if (!r.ok) return toast.error(r.error)
    toast.success(message)
    onClose()
    router.push(then(r.data.id))
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{shortcut.title}</DialogTitle>
        <DialogDescription>{shortcut.description} · {state.complete ? '' : 'at least '}{fmtNum(state.size)} customers</DialogDescription>
      </DialogHeader>
      <div className="space-y-4">
        <div className="flex flex-wrap gap-1.5">
          {shortcut.ruleLines.map((r) => <Badge key={r} variant="outline" className="h-auto whitespace-normal py-1">{r}</Badge>)}
        </div>
        <div className="space-y-3">
          {(Object.keys(state.reach) as (keyof typeof state.reach)[]).filter((c) => SHOWN_CHANNELS.includes(c)).map((c) => (
            <div key={c} className="space-y-1">
              <div className="flex justify-between text-sm"><span>{channelMeta[c].label}</span><span className="tabular-nums text-muted-foreground">{fmtNum(state.reach[c])} reachable</span></div>
              <Progress aria-label={`${channelMeta[c].label} reach`} value={(state.reach[c] / Math.max(1, state.size)) * 100} />
            </div>
          ))}
        </div>
        {!state.complete && <p className="text-xs text-muted-foreground">The audience is large, so this count covers the first part of your customers only. Saving it as a segment counts everyone.</p>}
        <Field label="Send on">
          <SimpleSelect aria-label="Send on" className="w-full" value={channel} onChange={(v) => setChannel(v as Channel)} options={SHOWN_CHANNELS.map((c) => ({ value: c, label: `${channelMeta[c].label} (${fmtNum(reachable[c])})` }))} />
        </Field>
      </div>
      <DialogFooter>
        <Button variant="outline" disabled={busy} onClick={() => void save(() => '/audience/segments', `Saved "${shortcut.title}" as a segment`)}>Save as segment</Button>
        <Button disabled={busy} onClick={() => void save((id) => `/campaigns/new/${channel}?segment=${id}`, `Saved "${shortcut.title}" as a segment`)}>Start campaign</Button>
      </DialogFooter>
    </>
  )
}
