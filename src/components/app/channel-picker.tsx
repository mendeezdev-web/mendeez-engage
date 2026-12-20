'use client'

import type { ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { channelMeta } from './channel'
import { Tile } from './tile'
import type { Channel } from '@/data/types'

/** Opens from the always-visible "Create new" button. Picks channel then type, then routes to the wizard. */
export function ChannelPicker({ trigger }: { trigger: ReactNode }) {
  const router = useRouter()
  return (
    <Dialog>
      <DialogTrigger render={trigger as React.ReactElement} />
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create new</DialogTitle>
          <DialogDescription>Pick a channel for a campaign, or build a journey.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          {(Object.keys(channelMeta) as Channel[]).map((c) => {
            const { label, icon: Icon } = channelMeta[c]
            return (
              <Tile key={c} onClick={() => router.push(`/campaigns/new/${c}`)} className="flex items-center gap-3 p-3">
                <Icon className="size-4 text-muted-foreground" aria-hidden />
                <span className="font-medium">{label}</span>
              </Tile>
            )
          })}
        </div>
        <Tile onClick={() => router.push('/journeys/new')}>
          <span className="font-medium">Journey</span>
          <p className="text-sm text-muted-foreground">Automated, triggered multi-step flow</p>
        </Tile>
      </DialogContent>
    </Dialog>
  )
}
