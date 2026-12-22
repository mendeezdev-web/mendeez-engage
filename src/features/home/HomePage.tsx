"use client"

import { useState } from 'react'
import Link from 'next/link'
import { Check, Circle } from 'lucide-react'
import { ChannelPicker } from '@/components/app/channel-picker'
import { EmptyState } from '@/components/app/empty-state'
import { ErrorState } from '@/components/app/error-state'
import { Field } from '@/components/app/field'
import { PageHeader } from '@/components/app/page-header'
import { SectionCard } from '@/components/app/section-card'
import { StatCard } from '@/components/app/stat-card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { useApiQuery, withQuery } from '@/lib/api-client'
import { fmtNum, fmtRs } from '@/lib/format'
import { PanelBoundary } from '@/features/reports/shared'
import { AssistantDialog } from './AssistantDialog'
import { ComingUp } from './ComingUp'
import type { HomeProduct, HomeSummary, SuggestionsData } from './data'
import { FindBuyersDialog } from './FindBuyersDialog'
import { ReachShortcuts } from './ReachShortcuts'
import { textProps } from './urdu'

const examples = [
  { launch: 'Launch our new collection with an introductory offer', audience: 'Customers who bought from a similar collection before' },
  { launch: 'Win back customers with a free-delivery offer', audience: 'Customers who stopped ordering in the last 3 months' },
  { launch: 'Early access to our next sale', audience: 'Our top spenders' },
]

const sentHint = (s: HomeSummary) => {
  const parts = (Object.entries(s.sentToday.byChannel) as [keyof HomeSummary['sentToday']['byChannel'], number][]).filter(([, n]) => n > 0).map(([c, n]) => `${fmtNum(n)} ${c}`)
  return parts.length > 0 ? parts.join(' · ') : 'Nothing sent yet today'
}

export default function HomePage() {
  const [launch, setLaunch] = useState('')
  const [audience, setAudience] = useState('')
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const [target, setTarget] = useState<HomeProduct | null>(null)
  const summary = useApiQuery<HomeSummary>('/api/admin/home/summary')
  const suggestions = useApiQuery<SuggestionsData>('/api/admin/home/suggestions')
  const products = summary.data?.products ?? []
  const buyers = useApiQuery<{ likely: Record<string, number> }>(products.length > 0 ? withQuery('/api/admin/home/buyers', { ids: products.map((p) => p.id).join(',') }) : null)

  const start = () => {
    if (!launch.trim()) return setError('Tell the assistant what you are launching.')
    setError('')
    setOpen(true)
  }

  return (
    <div className="space-y-6">
      <PageHeader title="What are we launching today?" description="Describe the campaign and the assistant will draft it, or start from a shortcut below." />

      <Card>
        <CardContent className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <Field label="What are we launching?" error={error}>
              <Textarea rows={3} value={launch} onChange={(e) => { setLaunch(e.target.value); setError('') }} placeholder="e.g. Our new collection with an introductory offer for 5 days" aria-invalid={!!error} {...textProps(launch)} />
            </Field>
            <Field label="Who should we reach?">
              <Textarea rows={3} value={audience} onChange={(e) => setAudience(e.target.value)} placeholder="Describe the customers, e.g. customers who ordered in the last 6 months" {...textProps(audience)} />
            </Field>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Example briefs">
              <span className="text-sm text-muted-foreground">Examples:</span>
              {examples.map((e) => (
                <Button key={e.launch} variant="outline" size="sm" title={e.launch} onClick={() => { setLaunch(e.launch); setAudience(e.audience); setError('') }}>{e.launch.length > 38 ? `${e.launch.slice(0, 38)}...` : e.launch}</Button>
              ))}
            </div>
            <Button onClick={start}>Draft campaign</Button>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t pt-4">
            <span className="text-sm text-muted-foreground">Or start directly:</span>
            <ChannelPicker trigger={<Button variant="outline">New campaign</Button>} />
            <Button variant="outline" nativeButton={false} render={<Link href="/journeys/new" />}>New journey</Button>
            <Button variant="outline" nativeButton={false} render={<Link href="/audience/segments/new" />}>New segment</Button>
            <Button variant="outline" nativeButton={false} render={<Link href="/audience/upload" />}>Upload customers</Button>
          </div>
        </CardContent>
      </Card>

      {summary.error && !summary.data && <Card><ErrorState title="Could not load your workspace summary" description={summary.error} onRetry={summary.reload} /></Card>}

      {(summary.data || (summary.loading && !summary.error)) && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Sent today" value={fmtNum(summary.data?.sentToday.total ?? 0)} hint={summary.data ? sentHint(summary.data) : undefined} loading={!summary.data} />
          <StatCard label="Customers" value={fmtNum(summary.data?.audience.customers ?? 0)} hint={summary.data ? `${fmtNum(summary.data.audience.segments)} segments` : undefined} loading={!summary.data} />
          <StatCard label="Opted in to WhatsApp" value={fmtNum(summary.data?.audience.optedIn.whatsapp ?? 0)} hint={summary.data ? `${fmtNum(summary.data.audience.optedIn.email)} email · ${fmtNum(summary.data.audience.optedIn.sms)} SMS` : undefined} loading={!summary.data} />
          <StatCard label="Campaigns" value={fmtNum(summary.data?.campaigns.total ?? 0)} hint={summary.data ? `${fmtNum(summary.data.campaigns.drafts)} in draft · ${fmtNum(summary.data.upcoming.length)} scheduled` : undefined} loading={!summary.data} />
        </div>
      )}

      {summary.data && summary.data.setup.items.some((i) => !i.done) && (
        <SectionCard title="Get set up" description={`${summary.data.setup.items.filter((i) => i.done).length} of ${summary.data.setup.items.length} done`}>
          <ul className="space-y-2">
            {summary.data.setup.items.map((i) => (
              <li key={i.id} className="flex items-center gap-2 text-sm">
                {i.done ? <Check aria-label="Done" className="size-4 text-success" /> : <Circle aria-label="To do" className="size-4 text-muted-foreground" />}
                {!i.done && i.href ? <Link href={i.href} className="underline-offset-4 hover:underline">{i.label}</Link> : <span className={i.done ? 'text-muted-foreground' : undefined}>{i.label}</span>}
              </li>
            ))}
          </ul>
        </SectionCard>
      )}

      <SectionCard title="Suggestions from your data" description="Worked out from your customers and results. No AI model is involved.">
        {suggestions.loading && !suggestions.data ? (
          <div className="space-y-2" aria-busy="true" aria-label="Loading suggestions"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-4 w-1/2" /></div>
        ) : suggestions.error && !suggestions.data ? (
          <ErrorState title="Could not load suggestions" description={suggestions.error} onRetry={suggestions.reload} />
        ) : (suggestions.data?.suggestions.length ?? 0) === 0 ? (
          <EmptyState title="Nothing to suggest right now" description="Suggestions appear here when your data shows something worth acting on, like lapsed customers or draft campaigns." />
        ) : (
          <ul className="divide-y">
            {suggestions.data!.suggestions.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0 flex-1 basis-64">
                  <p className="text-sm font-medium">{x.title}</p>
                  <p className="text-xs text-muted-foreground">{x.detail}</p>
                </div>
                <Button variant="outline" size="sm" nativeButton={false} render={<Link href={x.href} />}>Open</Button>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <section className="space-y-3" aria-labelledby="find-buyers">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="find-buyers">Find buyers for</h2>
            <p className="mt-1 text-sm text-muted-foreground">Pick a product from Shopify and we find the customers most likely to buy it.</p>
          </div>
        </div>
        {summary.loading && !summary.data ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-busy="true" aria-label="Loading products">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-60 w-full" />)}</div>
        ) : summary.error && !summary.data ? null : products.length === 0 ? (
          <Card><EmptyState title="Connect Shopify to find buyers for new products" description="Your products appear here, and we find the customers most likely to buy each one." action={<Button variant="outline" nativeButton={false} render={<Link href="/settings/store" />}>Connect Shopify</Button>} /></Card>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {products.map((p) => {
              const price = p.salePrice ?? p.price
              const likely = buyers.data?.likely[p.id]
              return (
                <Card key={p.id} size="sm" className="overflow-hidden">
                  {p.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.image} alt="" loading="lazy" className="h-32 w-full object-cover dark:brightness-75" />
                  ) : (
                    <div className="flex h-32 items-center justify-center bg-muted text-sm text-muted-foreground">Product</div>
                  )}
                  <CardHeader>
                    <Badge variant="secondary" className="w-fit">{p.category ?? 'Product'}</Badge>
                    <CardTitle className="truncate">{p.title}</CardTitle>
                    <CardDescription>{p.salePrice !== null ? `${fmtRs(price)} · was ${fmtRs(p.price)}` : fmtRs(price)}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <p className="text-sm">
                      {likely === undefined ? <Skeleton className="h-5 w-24" /> : <><span className="font-semibold tabular-nums">{fmtNum(likely)}</span> <span className="text-muted-foreground">likely buyers</span></>}
                    </p>
                    <Button variant="outline" className="w-full" onClick={() => setTarget(p)} aria-label={`Find buyers for ${p.title}`}>Find buyers</Button>
                  </CardContent>
                </Card>
              )
            })}
          </div>
        )}
      </section>

      <div className="grid gap-6 xl:grid-cols-2">
        <PanelBoundary title="Coming up">
          {summary.data ? <ComingUp summary={summary.data} onChanged={summary.reload} /> : summary.error ? <SectionCard title="Coming up"><ErrorState title="Could not load what is coming up" description={summary.error} onRetry={summary.reload} /></SectionCard> : <SectionCard title="Coming up"><Skeleton className="h-32 w-full" /></SectionCard>}
        </PanelBoundary>
        <PanelBoundary title="Ready-made audiences"><ReachShortcuts /></PanelBoundary>
      </div>

      <AssistantDialog open={open} onOpenChange={setOpen} launch={launch} audience={audience} />
      <FindBuyersDialog target={target} onClose={() => setTarget(null)} />
    </div>
  )
}

