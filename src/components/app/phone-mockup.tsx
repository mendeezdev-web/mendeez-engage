import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * Phone frame for message previews. Props: channel ('whatsapp' | 'sms'; sets the header label),
 * title (sender or business name), time (e.g. "10:42"), children (the message body),
 * footer (e.g. quick-reply buttons rendered under the bubble), bubble (wrap children in a message bubble, default true),
 * dir/lang pass-through for Urdu bodies, className. Neutral tokens only; the frame is decorative.
 */
export function PhoneMockup({ channel = 'whatsapp', title = 'Mendeez', time = '10:42', children, footer, bubble = true, className, dir, lang }: {
  channel?: 'whatsapp' | 'sms'
  title?: string
  time?: string
  children: ReactNode
  footer?: ReactNode
  bubble?: boolean
  className?: string
  dir?: 'rtl' | 'ltr'
  lang?: string
}) {
  return (
    <div className={cn('mx-auto flex h-[26rem] w-64 flex-col overflow-hidden rounded-[1.75rem] border-[6px] border-foreground/80 bg-card', className)} role="group" aria-label={`${channel === 'sms' ? 'SMS' : 'WhatsApp'} preview`}>
      <div className="flex shrink-0 items-center justify-between border-b bg-muted px-4 py-2.5">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{title}</p>
          <p className="text-xs text-muted-foreground">{channel === 'sms' ? 'Text message' : 'WhatsApp business'}</p>
        </div>
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto bg-muted/50 p-3">
        {bubble ? (
          <div dir={dir} lang={lang} className="max-w-[90%] rounded-lg rounded-tl-sm border bg-card px-3 py-2 text-sm break-words whitespace-pre-wrap">
            {children}
            <p className="mt-1 text-right text-[0.6875rem] text-muted-foreground tabular-nums">{time}</p>
          </div>
        ) : children}
        {footer}
      </div>
    </div>
  )
}
