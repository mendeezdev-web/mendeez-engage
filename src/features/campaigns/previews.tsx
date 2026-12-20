'use client'

// Channel message previews (email, SMS, WhatsApp, web push, pop-up). Theme tokens only.
import { Logo, LogoMark } from '@/components/app/logo'
import { PhoneMockup } from '@/components/app/phone-mockup'
import { Globe, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { products } from '@/data/mock'
import type { Channel, Template } from '@/data/types'
import { cn } from '@/lib/utils'
import { urduProps } from './kit'
import {
  EMAIL_DOMAIN, OPT_OUT_LINE, SENDER_ID, VARIABLE_FIELD_BY_TAG, VARIABLE_SAMPLE, fillMergeTags, smsBody, templateVars,
} from './data'

export function EmailPreview({ fromName, fromLocal, subject, preheader, template, test }: {
  fromName: string; fromLocal: string; subject: string; preheader: string; template?: Template; test?: boolean
}) {
  const product = products[0]
  const heading = template?.subject ?? template?.name ?? 'Your email heading'
  return (
    <div className="space-y-3">
      <div className="rounded-lg border bg-card p-3 text-sm">
        <div className="flex items-center gap-2">
          <div className="min-w-0">
            <p className="truncate font-medium">{fromName || 'Sender name'} <span className="text-xs font-normal text-muted-foreground">&lt;{fromLocal || 'name'}{EMAIL_DOMAIN}&gt;</span></p>
            <p className="truncate font-medium">{test ? '[TEST] ' : ''}{fillMergeTags(subject) || 'Subject line shows here'}</p>
            <p className="truncate text-xs text-muted-foreground">{fillMergeTags(preheader) || 'Pre-header text shows here'}</p>
          </div>
        </div>
      </div>
      <div className="overflow-hidden rounded-lg border bg-card">
        <div className="flex justify-center bg-primary px-4 py-3"><Logo variant="white" height={16} /></div>
        <div className="space-y-3 p-5 text-center">
          <h3 className="text-lg font-semibold">{fillMergeTags(heading)}</h3>
          <p className="text-sm text-muted-foreground">{fillMergeTags(template?.preview ?? 'Your message content appears here.')}</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={product.image} alt={product.title} className="mx-auto h-40 w-32 rounded-md object-cover" />
          <p className="text-sm font-medium">{product.title}</p>
          <Button size="sm" tabIndex={-1}>Shop now</Button>
        </div>
        <div className="border-t bg-muted px-4 py-3 text-center text-xs text-muted-foreground">
          Mendeez · Lahore, Pakistan<br />You are receiving this because you opted in. <span className="underline">Unsubscribe</span>
        </div>
      </div>
    </div>
  )
}

export function SmsPreview({ text, optOut }: { text: string; optOut: boolean }) {
  const body = smsBody(text)
  return (
    <PhoneMockup channel="sms" title={SENDER_ID} time="Now" {...urduProps(body)}>
      {body ? (
        <>
          <span className="break-words whitespace-pre-wrap">{body}</span>
          {optOut && <span dir="ltr" className="block text-left text-muted-foreground">{OPT_OUT_LINE}</span>}
        </>
      ) : (
        <span className="text-muted-foreground">Your message appears here.</span>
      )}
    </PhoneMockup>
  )
}

export function WhatsAppPreview({ template, vars }: { template?: Template; vars: Record<string, { field: string; fallback: string }> }) {
  let body = template?.preview ?? ''
  for (const v of templateVars(body)) {
    const field = vars[v]?.field || VARIABLE_FIELD_BY_TAG[v]
    const value = (field && VARIABLE_SAMPLE[field]) || vars[v]?.fallback || v
    body = body.split(v).join(value)
  }
  return (
    <PhoneMockup
      channel="whatsapp"
      title="Mendeez"
      time="Now"
      {...urduProps(body)}
      footer={template ? <div className="max-w-[90%] rounded-lg border bg-card py-2 text-center text-xs font-medium text-primary">Shop now</div> : undefined}
    >
      {template ? (
        <>
          <span className="break-words whitespace-pre-wrap">{body}</span>
          <span dir="ltr" className="mt-1 block text-left text-xs text-muted-foreground">Reply STOP to opt out</span>
        </>
      ) : (
        <span className="text-muted-foreground">Pick an approved template to preview it.</span>
      )}
    </PhoneMockup>
  )
}

export function PushPreview({ title, message, image, actions, browser }: {
  title: string; message: string; image?: string; actions: { label: string }[]; browser: 'chrome-windows' | 'chrome-mac' | 'chrome-android'
}) {
  const label = browser === 'chrome-windows' ? 'Chrome on Windows' : browser === 'chrome-mac' ? 'Chrome on Mac' : 'Chrome on Android'
  return (
    <div className={cn('mx-auto rounded-lg bg-muted/60 p-4', browser === 'chrome-android' ? 'max-w-xs' : 'max-w-sm')}>
      <div className={cn('overflow-hidden border bg-card shadow-md', browser === 'chrome-android' ? 'rounded-lg' : 'rounded-md')}>
        <div className="flex items-center gap-1.5 border-b px-3 py-1.5 text-xs text-muted-foreground">
          <Globe className="size-3.5" /> {label} · mendeez.com
          <X className="ml-auto size-3.5" />
        </div>
        <div className="flex gap-3 p-3">
          <LogoMark size={40} className="shrink-0" />
          <div className="min-w-0 text-sm">
            <p className="font-semibold">{fillMergeTags(title) || 'Notification title'}</p>
            <p className="text-muted-foreground">{fillMergeTags(message) || 'Notification message appears here.'}</p>
          </div>
        </div>
        {image && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={image} alt="" className="h-28 w-full object-cover" />
        )}
        {actions.length > 0 && (
          <div className="flex gap-2 border-t p-2">
            {actions.map((a, i) => (
              <span key={i} className="flex-1 rounded-md bg-muted py-1 text-center text-xs font-medium">{a.label || `Button ${i + 1}`}</span>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

export function PopupPreview({ template, format, headline }: { template?: Template; format: string; headline?: string }) {
  const title = headline || template?.name || 'Pop-up preview'
  const bar = format.includes('bar')
  const slide = format.includes('Slide')
  const teaser = format.includes('teaser')
  const full = format.includes('Full')
  return (
    <div className="relative mx-auto h-64 w-full max-w-md overflow-hidden rounded-lg border bg-muted/50">
      <div className="space-y-2 p-3">
        <div className="h-3 w-1/3 rounded bg-muted" /><div className="h-3 w-2/3 rounded bg-muted" /><div className="h-16 rounded bg-muted" />
      </div>
      {!teaser && (
        <div
          className={cn(
            'absolute border bg-card p-4 text-center shadow-md',
            bar && 'inset-x-0 bottom-0 flex items-center justify-center gap-3 py-3',
            slide && 'bottom-3 right-3 w-44 rounded-lg',
            full && 'inset-0 flex flex-col items-center justify-center',
            !bar && !slide && !full && 'left-1/2 top-1/2 w-56 -translate-x-1/2 -translate-y-1/2 rounded-lg',
          )}
        >
          <p className="text-sm font-semibold">{title}</p>
          {!bar && <p className="mt-1 text-xs text-muted-foreground">{fillMergeTags(template?.preview ?? 'Enter your email to get your offer.')}</p>}
          <span className="mt-2 inline-block rounded-md bg-primary px-3 py-1 text-xs font-medium text-primary-foreground">Send my code</span>
        </div>
      )}
      {teaser && <div className="absolute right-0 top-1/2 -translate-y-1/2 rounded-l-md bg-primary px-2 py-3 text-xs font-medium text-primary-foreground [writing-mode:vertical-rl]">10% off</div>}
    </div>
  )
}

/** What the customer saw for a template, on any channel. */
export function TemplatePreviewBody({ template, channel }: { template: Template; channel: Channel }) {
  switch (channel) {
    case 'email': return <EmailPreview fromName="Mendeez" fromLocal="hello" subject={template.subject ?? template.name} preheader={template.preview} template={template} />
    case 'sms': return <SmsPreview text={template.preview.replace(OPT_OUT_LINE, '').trim()} optOut />
    case 'whatsapp': return <WhatsAppPreview template={template} vars={{}} />
    case 'push': return <PushPreview title={template.name} message={template.preview} actions={[]} browser="chrome-windows" />
    case 'popup': return <PopupPreview template={template} format="Centre pop-up" />
  }
}
