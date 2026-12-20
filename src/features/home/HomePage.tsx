"use client"

import { useState } from 'react'
import Link from 'next/link'
import { ChannelPicker } from '@/components/app/channel-picker'
import { EmptyState } from '@/components/app/empty-state'
import { Field } from '@/components/app/field'
import { PageHeader } from '@/components/app/page-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { fmtNum } from '@/data/mock'
import { PanelBoundary } from '@/features/reports/shared'
import { AssistantDialog } from './AssistantDialog'
import { ComingUp } from './ComingUp'
import { buyerFilters, buyerTargets, type BuyerTarget } from './data'
import { FindBuyersDialog } from './FindBuyersDialog'
import { ReachShortcuts } from './ReachShortcuts'
import { textProps } from './urdu'

const examples = [
  { launch: 'Launch our new winter kurta collection with 15% off for 5 days', audience: 'Women who bought kurtas or shawls before' },
  { launch: 'Win back customers with a free-delivery offer', audience: 'Customers who stopped ordering in the last 3 months' },
  { launch: 'Early access to White Friday sale', audience: 'Our top spenders' },
]

export default function HomePage() {
  const [launch, setLaunch] = useState('')
  const [audience, setAudience] = useState('')
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState('all')
  const [target, setTarget] = useState<BuyerTarget | null>(null)

  const start = () => {
    if (!launch.trim()) return setError('Tell the assistant what you are launching.')
    setError('')
    setOpen(true)
  }

  const kinds = buyerFilters.find((f) => f.value === filter)?.kinds ?? []
  const shownTargets = kinds.length ? buyerTargets.filter((t) => kinds.includes(t.kind)) : buyerTargets

  return (
    <div className="space-y-6">
      <PageHeader title="What are we launching today?" description="Describe the campaign and the assistant will draft it, or start from a shortcut below." />

      <Card>
        <CardContent className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <Field label="What are we launching?" error={error}>
              <Textarea rows={3} value={launch} onChange={(e) => { setLaunch(e.target.value); setError('') }} placeholder="e.g. Our new winter kurta collection with 15% off for 5 days" aria-invalid={!!error} {...textProps(launch)} />
            </Field>
            <Field label="Who should we reach?">
              <Textarea rows={3} value={audience} onChange={(e) => setAudience(e.target.value)} placeholder="Describe the customers, e.g. women who bought kurtas in the last 6 months" {...textProps(audience)} />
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

      <section className="space-y-3" aria-labelledby="find-buyers">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="find-buyers">Find buyers for</h2>
            <p className="mt-1 text-sm text-muted-foreground">Pick something from Shopify and we find the customers most likely to buy it.</p>
          </div>
          <Tabs value={filter} onValueChange={setFilter}>
            <TabsList aria-label="Filter by what is new">
              {buyerFilters.map((f) => <TabsTrigger key={f.value} value={f.value}>{f.label}</TabsTrigger>)}
            </TabsList>
          </Tabs>
        </div>
        {shownTargets.length === 0 ? (
          <Card><EmptyState title="Nothing to promote here" description="New products, collections and discounts from Shopify appear here." action={<Button variant="outline" onClick={() => setFilter('all')}>Show all</Button>} /></Card>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {shownTargets.map((t) => (
              <Card key={t.id} size="sm" className="overflow-hidden">
                {t.image ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={t.image} alt="" loading="lazy" className="h-32 w-full object-cover dark:brightness-75" />
                ) : (
                  <div className="flex h-32 items-center justify-center bg-muted text-sm text-muted-foreground">{t.kind}</div>
                )}
                <CardHeader>
                  <Badge variant="secondary" className="w-fit">{t.kind}</Badge>
                  <CardTitle className="truncate">{t.title}</CardTitle>
                  <CardDescription>{t.subtitle}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <p className="text-sm"><span className="font-semibold tabular-nums">{fmtNum(t.likely)}</span> <span className="text-muted-foreground">likely buyers</span></p>
                  <Button variant="outline" className="w-full" onClick={() => setTarget(t)} aria-label={`Find buyers for ${t.title}`}>Find buyers</Button>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </section>

      <div className="grid gap-6 xl:grid-cols-2">
        <PanelBoundary title="Coming up"><ComingUp /></PanelBoundary>
        <PanelBoundary title="Ready-made audiences"><ReachShortcuts /></PanelBoundary>
      </div>

      <AssistantDialog open={open} onOpenChange={setOpen} launch={launch} audience={audience} />
      <FindBuyersDialog target={target} onClose={() => setTarget(null)} />
    </div>
  )
}

