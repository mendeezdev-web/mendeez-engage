"use client"

import { useState } from 'react'
import Link from 'next/link'
import { Plus, Search, Users } from 'lucide-react'
import { Tile } from '@/components/app/tile'
import { EmptyState } from '@/components/app/empty-state'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { DataBar } from '@/components/app/data-bar'
import { Switch } from '@/components/ui/switch'
import { fmtNum } from '@/lib/format'
import { cn } from '@/lib/utils'
import { getSegment, reachFor, reachLabel } from '../data'
import { Panel, Setting } from '../kit'
import { channelMeta } from '@/components/app/channel'
import type { StepProps } from './types'

const NEW_SEGMENT = '/audience/segments/new'

export default function SegmentStep({ draft, errors, patch, segments: all }: StepProps) {
  const [query, setQuery] = useState('')
  const filtered = all.filter((s) => s.name.toLowerCase().includes(query.trim().toLowerCase()))
  const selected = getSegment(draft.segment.segmentId, all)
  const channel = draft.channel
  const reach = reachFor(selected, channel)

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
      <Panel
        title="Choose the segment to send to"
        description="Pick an existing segment, or build a new one in Audience and come back."
        actions={<Button variant="outline" nativeButton={false} render={<Link href={NEW_SEGMENT} />}><Plus /> Create segment</Button>}
      >
        <InputGroup>
          <InputGroupAddon><Search /></InputGroupAddon>
          <InputGroupInput placeholder="Search segments" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search segments" />
        </InputGroup>
        <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Segments">
          {filtered.map((s) => {
            const active = s.id === draft.segment.segmentId
            const r = reachFor(s, channel)
            return (
              <Tile
                key={s.id}
                role="radio"
                aria-checked={active}
                selected={active}
                onClick={() => patch('segment', { segmentId: s.id })}
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="font-medium">{s.name}</p>
                  {active && <Badge>Selected</Badge>}
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">{s.description}</p>
                <div className="mt-2 flex flex-wrap gap-1">
                  {s.rules.slice(0, 2).map((rule) => (
                    <Badge key={rule} variant="outline" className="max-w-full truncate">{rule}</Badge>
                  ))}
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  {fmtNum(s.size)} customers · <span className="font-medium text-foreground">{fmtNum(r)}</span> reachable on {channelMeta[channel].label}
                </p>
              </Tile>
            )
          })}
          {filtered.length === 0 && <div className="col-span-full"><EmptyState icon={Users} title={all.length === 0 ? 'No segments yet' : 'No segments match your search'} description={all.length === 0 ? 'Create a segment to choose who this campaign goes to.' : 'Clear the search to see every segment.'} action={all.length === 0 ? <Button nativeButton={false} render={<Link href={NEW_SEGMENT} />}><Plus /> Create segment</Button> : <Button variant="outline" onClick={() => setQuery('')}>Clear search</Button>} /></div>}
        </div>
        {errors.segment && <p role="alert" className="text-sm text-destructive">{errors.segment}</p>}
      </Panel>

      <div className="space-y-6">
        <Panel title="Reachable audience" description={`For ${channelMeta[channel].label}: ${reachLabel(channel)}.`}>
          {selected ? (
            <div className="space-y-3">
              <div>
                <p className="text-3xl font-semibold tabular-nums">{fmtNum(reach)}</p>
                <p className="text-sm text-muted-foreground">of {fmtNum(selected.size)} customers in "{selected.name}"</p>
              </div>
              <DataBar className="w-full" label="Reachable share of the segment" value={selected.size ? (reach / selected.size) * 100 : 0} />
              <div className="space-y-1.5 border-t pt-3 text-sm">
                {([['email', 'Email'], ['sms', 'SMS'], ['whatsapp', 'WhatsApp'], ['push', 'Web push']] as const).map(([k, label]) => (
                  <div key={k} className={cn('flex justify-between', channel === k && 'font-medium')}>
                    <span className={channel === k ? '' : 'text-muted-foreground'}>{label}</span>
                    <span className="tabular-nums">{fmtNum(selected.reach[k])}</span>
                  </div>
                ))}
                <div className="flex justify-between"><span className="text-muted-foreground">App push</span><span className="tabular-nums">0</span></div>
              </div>
              {channel === 'whatsapp' && (
                <p className="text-xs text-muted-foreground">Numbers that turn out not to be on WhatsApp are marked on the profile and can fall back to SMS (set in Content).</p>
              )}
              {reach === 0 && (
                <Alert variant="destructive">
                  <AlertTitle>No one to reach</AlertTitle>
                  <AlertDescription>This segment has no reachable customers on this channel yet. <Link href="/audience/upload" className="underline">Import customers</Link> or connect your store to fill it.</AlertDescription>
                </Alert>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No segment chosen yet. Pick one on the left to see how many customers you can reach on {channelMeta[channel].label}.</p>
          )}
        </Panel>

        <Panel title="Apply Smart Send">
          <Setting title="Skip customers who recently heard from us" description="Smart Send skips customers who received a message from us recently, so no one gets two messages in a short window.">
            <Switch checked={draft.segment.smartSend} onCheckedChange={(v) => patch('segment', { smartSend: v })} aria-label="Apply Smart Send" />
          </Setting>
        </Panel>
      </div>
    </div>
  )
}
