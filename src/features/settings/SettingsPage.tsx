"use client"

import Link from 'next/link'
import { useParams } from 'next/navigation'
import { Calendar, Globe, KeyRound, Link2, ListChecks, Palette, Radio, Send, ShieldCheck, Store, Ticket, Users } from 'lucide-react'
import type { ReactNode } from 'react'
import { PageHeader } from '@/components/app/page-header'
import { Button } from '@/components/ui/button'
import { BrandSection, ConsentSection } from './BrandConsentSections'
import { ChannelsSection } from './ChannelsSection'
import { CalendarSection, CustomFieldsSection } from './FieldsCalendarSections'
import { SendingRulesSection, TrackingLinksSection, VouchersSection } from './RulesSections'
import { StoreSection, WebsiteSection } from './StoreWebsiteSections'
import { ApiSection, TeamSection } from './TeamApiSections'

const sections: { slug: string; label: string; description: string; icon: typeof Radio; render: () => ReactNode }[] = [
  { slug: 'channels', label: 'Channels', description: 'Connect and test WhatsApp, SMS, email and web push.', icon: Radio, render: () => <ChannelsSection /> },
  { slug: 'store', label: 'Store connection', description: 'Shopify, OMS and GTECH connections and sync.', icon: Store, render: () => <StoreSection /> },
  { slug: 'website', label: 'Website', description: 'Tracking script, push permission prompt and pop-up defaults.', icon: Globe, render: () => <WebsiteSection /> },
  { slug: 'sending-rules', label: 'Sending rules', description: 'Frequency cap, quiet hours, Smart Send, time zone and throttling.', icon: Send, render: () => <SendingRulesSection /> },
  { slug: 'tracking-links', label: 'Tracking links', description: 'UTM naming and the link shortener domain.', icon: Link2, render: () => <TrackingLinksSection /> },
  { slug: 'vouchers', label: 'Vouchers', description: 'Discount code rules, limits and expiry, synced to Shopify.', icon: Ticket, render: () => <VouchersSection /> },
  { slug: 'brand', label: 'Brand', description: 'Logo, colours, fonts, email header and footer, and the AI brand guide.', icon: Palette, render: () => <BrandSection /> },
  { slug: 'consent', label: 'Consent', description: 'Opt-in sources, unsubscribe wording and the suppression list.', icon: ShieldCheck, render: () => <ConsentSection /> },
  { slug: 'custom-fields', label: 'Custom fields and events', description: 'Add and manage profile fields and custom events.', icon: ListChecks, render: () => <CustomFieldsSection /> },
  { slug: 'calendar', label: 'Calendar', description: 'Occasions shown on the home screen, plus your own dates.', icon: Calendar, render: () => <CalendarSection /> },
  { slug: 'team', label: 'Team', description: 'Users, roles, two-factor login and the activity log.', icon: Users, render: () => <TeamSection /> },
  { slug: 'api', label: 'API', description: 'API keys and outgoing webhooks.', icon: KeyRound, render: () => <ApiSection /> },
]

export default function SettingsPage() {
  const params = useParams<{ section?: string }>()
  const slug = params?.section ?? 'channels'
  const current = sections.find((s) => s.slug === slug) ?? sections[0]

  return (
    <div>
      <PageHeader title="Settings" description="Channels, store connections, sending rules, brand, team and API." />
      <div className="grid gap-6 lg:grid-cols-[208px_minmax(0,1fr)]">
        <nav aria-label="Settings sections" className="lg:sticky lg:top-0 lg:self-start">
          <ul className="flex gap-1 overflow-x-auto pb-1 lg:max-h-[calc(100vh-10rem)] lg:flex-col lg:overflow-y-auto lg:overflow-x-visible lg:pb-0">
            {sections.map((s) => {
              const Icon = s.icon
              const active = s.slug === current.slug
              return (
                <li key={s.slug} className="shrink-0">
                  <Button
                    variant={active ? 'secondary' : 'ghost'}
                    className="w-full justify-start"
                    nativeButton={false}
                    render={<Link href={`/settings/${s.slug}`} aria-current={active ? 'page' : undefined} />}
                  >
                    <Icon aria-hidden /> {s.label}
                  </Button>
                </li>
              )
            })}
          </ul>
        </nav>
        <div className="min-w-0 max-w-5xl space-y-6">
          <div>
            <h2>{current.label}</h2>
            <p className="mt-1 max-w-prose text-sm text-muted-foreground">{current.description}</p>
          </div>
          {current.render()}
        </div>
      </div>
    </div>
  )
}
