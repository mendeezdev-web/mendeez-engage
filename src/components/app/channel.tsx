'use client'

import { Bell, LayoutTemplate, Mail, MessageCircle, MessageSquare } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import type { Channel } from '@/data/types'

export const channelMeta: Record<Channel, { label: string; icon: typeof Mail }> = {
  whatsapp: { label: 'WhatsApp', icon: MessageCircle },
  sms: { label: 'SMS', icon: MessageSquare },
  email: { label: 'Email', icon: Mail },
  push: { label: 'Web Push', icon: Bell },
  popup: { label: 'Web Pop-up', icon: LayoutTemplate },
}

/** Channels offered in menus, reach counts and consent lists. Web push is built into the data model but hidden until a push provider is connected: add 'push' here to bring it back. */
export const SHOWN_CHANNELS: Channel[] = ['whatsapp', 'sms', 'email', 'popup']

/** Channel pill: outline badge with the channel icon and name. `iconOnly` keeps the name for assistive tech only. */
export function ChannelBadge({ channel, iconOnly = false }: { channel: Channel; iconOnly?: boolean }) {
  const { label, icon: Icon } = channelMeta[channel]
  return (
    <Badge variant="outline" className="gap-1 font-normal text-foreground">
      <Icon className="text-muted-foreground" aria-hidden />
      <span className={iconOnly ? 'sr-only' : undefined}>{label}</span>
    </Badge>
  )
}
