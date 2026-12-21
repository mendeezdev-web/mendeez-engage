"use client"

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { channelMeta } from '@/components/app/channel'
import { Field } from '@/components/app/field'
import { SectionCard } from '@/components/app/section-card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Progress } from '@/components/ui/progress'
import { fmtNum } from '@/lib/format'
import type { Channel } from '@/data/types'
import { saveSegment } from '@/features/audience/store'
import { liveShortcuts, type LiveShortcut } from './liveShortcuts'
import { SimpleSelect } from '@/components/app/simple-select'

export function ReachShortcuts() {
  const [active, setActive] = useState<LiveShortcut | null>(null)
  const shortcuts = useMemo(() => liveShortcuts(), [])
  return (
    <>
      <SectionCard flush title="Ready-made audiences" description="Preview an audience, then save it or start a campaign">
        <ul className="divide-y">
          {shortcuts.map((s) => (
            <li key={s.id}>
              <Button variant="ghost" className="h-auto w-full justify-start gap-3 rounded-none px-4 py-2.5 text-left font-normal whitespace-normal" onClick={() => setActive(s)}>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{s.title}</span>
                  <span className="block text-xs text-muted-foreground">{s.description}</span>
                </span>
                <Badge variant="secondary" className="tabular-nums">{fmtNum(s.size)}<span className="sr-only"> customers</span></Badge>
              </Button>
            </li>
          ))}
        </ul>
      </SectionCard>
      <Dialog open={!!active} onOpenChange={(o) => !o && setActive(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">{active && <Preview key={active.id} shortcut={active} onClose={() => setActive(null)} />}</DialogContent>
      </Dialog>
    </>
  )
}

function Preview({ shortcut, onClose }: { shortcut: LiveShortcut; onClose: () => void }) {
  const router = useRouter()
  const [channel, setChannel] = useState<Channel>('whatsapp')
  const saveAsSegment = () => saveSegment({ id: `shortcut-${shortcut.id}`, name: shortcut.title, description: shortcut.description, rules: shortcut.liveRules }).id
  const reachable: Record<Channel, number> = { ...shortcut.reach, popup: shortcut.size }
  return (
    <>
      <DialogHeader>
        <DialogTitle>{shortcut.title}</DialogTitle>
        <DialogDescription>{shortcut.description} · {fmtNum(shortcut.size)} customers</DialogDescription>
      </DialogHeader>
      <div className="space-y-4">
        <div className="flex flex-wrap gap-1.5">
          {shortcut.rules.map((r) => <Badge key={r} variant="outline" className="h-auto whitespace-normal py-1">{r}</Badge>)}
        </div>
        <div className="space-y-3">
          {(Object.keys(shortcut.reach) as (keyof LiveShortcut['reach'])[]).map((c) => (
            <div key={c} className="space-y-1">
              <div className="flex justify-between text-sm"><span>{channelMeta[c].label}</span><span className="tabular-nums text-muted-foreground">{fmtNum(shortcut.reach[c])} reachable</span></div>
              <Progress aria-label={`${channelMeta[c].label} reach`} value={(shortcut.reach[c] / Math.max(1, shortcut.size)) * 100} />
            </div>
          ))}
        </div>
        <Field label="Send on">
          <SimpleSelect aria-label="Send on" className="w-full" value={channel} onChange={(v) => setChannel(v as Channel)} options={(Object.keys(channelMeta) as Channel[]).map((c) => ({ value: c, label: `${channelMeta[c].label} (${fmtNum(reachable[c])})` }))} />
        </Field>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={() => { saveAsSegment(); toast.success(`Saved "${shortcut.title}" as a segment`); onClose(); router.push('/audience/segments') }}>Save as segment</Button>
        <Button onClick={() => { const id = saveAsSegment(); toast.success(`Campaign started for "${shortcut.title}"`); onClose(); router.push(`/campaigns/new/${channel}?segment=${id}`) }}>Start campaign</Button>
      </DialogFooter>
    </>
  )
}
