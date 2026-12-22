// UI side of the channel registry: icon (and a fallback label) per conversation channel. Rules (24-hour window, composer fields, which channels
// exist) come from the server (src/server/admin/inbox-channels.ts, delivered by GET /api/admin/inbox/meta). To add a channel, add one line here.
import { Camera, Globe, Mail, MessageCircle, MessageCircleMore, MessageSquare, MessagesSquare, type LucideIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'

// `tone`: icon colour from the theme's chart tokens (all keep 3:1 contrast on the card). The label is always shown next to the icon (or read out by
// assistive technology), so colour is never the only cue. lucide has no brand icons: Instagram = camera, Messenger = chat bubble with dots, live chat = globe.
export const CHANNEL_UI: Record<string, { label: string; icon: LucideIcon; tone?: string }> = {
  whatsapp: { label: 'WhatsApp', icon: MessageCircle },
  sms: { label: 'SMS', icon: MessageSquare },
  email: { label: 'Email', icon: Mail },
  instagram: { label: 'Instagram', icon: Camera, tone: 'text-chart-4' },
  messenger: { label: 'Messenger', icon: MessageCircleMore, tone: 'text-chart-1' },
  livechat: { label: 'Live chat', icon: Globe, tone: 'text-chart-3' },
}

export const channelLabel = (id: string) => CHANNEL_UI[id]?.label ?? id.charAt(0).toUpperCase() + id.slice(1)
export const channelIcon = (id: string): LucideIcon => CHANNEL_UI[id]?.icon ?? MessagesSquare
export const channelTone = (id: string): string => CHANNEL_UI[id]?.tone ?? 'text-muted-foreground'

/** Small channel tag (icon + name). `iconOnly` keeps the name for assistive technology. */
export function ChannelTag({ channel, iconOnly = false }: { channel: string; iconOnly?: boolean }) {
  const Icon = channelIcon(channel)
  return (
    <Badge variant="outline" className="gap-1 font-normal text-foreground">
      <Icon className={channelTone(channel)} aria-hidden />
      <span className={iconOnly ? 'sr-only' : undefined}>{channelLabel(channel)}</span>
    </Badge>
  )
}
