"use client"

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { ArrowLeft, GitMerge, MousePointerClick, Plus, Search, ShoppingBag, Users } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/app/page-header'
import { EmptyState } from '@/components/app/empty-state'
import { ChannelBadge, channelMeta } from '@/components/app/channel'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { api, useApiQuery, withQuery } from '@/lib/api-client'
import { fmtNum, fmtRs } from '@/lib/format'
import { SectionCard } from '@/components/app/section-card'
import { ErrorState } from '@/components/app/error-state'
import { Skeleton } from '@/components/ui/skeleton'
import type { ConsentChannel, ProfileDetail, ProfileList, ProfileRow } from '@/server/admin/audience-types'
import { fmtDate, fmtDateTime } from './lib'
import { lifecycleVariant } from './ProfilesPage'
import { profileName, Txt } from './parts'

type Channel = ConsentChannel
const daysSince = (iso: string | null | undefined): number | null => (iso ? Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)) : null)
const daysText = (d: number | null) => (d === null ? 'Never' : d === 0 ? 'Today' : d === 1 ? 'Yesterday' : `${d} days ago`)

export default function ProfileDetailPage() {
  const params = useParams<{ id: string }>()
  const id = params?.id ?? ''
  const q = useApiQuery<ProfileDetail>(`/api/admin/profiles/${id}`)
  const back = <Button variant="outline" nativeButton={false} render={<Link href="/audience/profiles" />}><ArrowLeft />All profiles</Button>
  if (q.loading && !q.data) {
    return (
      <div>
        <PageHeader title="Customer profile" description="Loading…" actions={back} />
        <div className="grid gap-4 lg:grid-cols-[minmax(300px,4fr)_8fr]" aria-busy="true">
          <Card><CardContent className="space-y-3"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-24 w-full" /><Skeleton className="h-4 w-1/2" /><Skeleton className="h-24 w-full" /></CardContent></Card>
          <Card><CardContent className="space-y-3"><Skeleton className="h-8 w-2/3" /><Skeleton className="h-16 w-full" /><Skeleton className="h-16 w-full" /><Skeleton className="h-16 w-full" /></CardContent></Card>
        </div>
      </div>
    )
  }
  if (!q.data) {
    const missing = q.error?.toLowerCase().includes('not found') || q.error?.toLowerCase().includes('invalid')
    return (
      <div>
        <PageHeader title={missing ? 'Customer not found' : 'Customer profile'} description={missing ? 'This profile does not exist or was removed.' : 'The profile could not be loaded.'} actions={back} />
        <SectionCard>
          {missing
            ? <EmptyState title="Customer not found" description="No customer has this ID. Open the profiles list to find them." action={<Button nativeButton={false} render={<Link href="/audience/profiles" />}>Go to profiles</Button>} />
            : <ErrorState title="Could not load this profile" description={q.error ?? undefined} onRetry={q.reload} />}
        </SectionCard>
      </div>
    )
  }
  return <Detail key={q.data.profile.id} d={q.data} reload={q.reload} />
}

function Fields({ items }: { items: [string, React.ReactNode][] }) {
  return (
    <dl className="space-y-2.5 text-sm">
      {items.map(([k, v]) => (
        <div key={k} className="flex items-start justify-between gap-4">
          <dt className="shrink-0 text-muted-foreground">{k}</dt>
          <dd className="text-right font-medium tabular-nums">{v ?? '—'}</dd>
        </div>
      ))}
    </dl>
  )
}

function Group({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className="border-b py-4 first:pt-0 last:border-b-0 last:pb-0">
      <h2>{title}</h2>
      {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
      <div className="mt-3">{children}</div>
    </section>
  )
}

function Detail({ d, reload }: { d: ProfileDetail; reload: () => void }) {
  const p = d.profile
  const name = profileName(p)
  const [newField, setNewField] = useState({ name: '', value: '' })
  const [saving, setSaving] = useState(false)
  const [pending, setPending] = useState<string | null>(null)
  const [filter, setFilter] = useState<string[]>(['all'])
  const [mergeOpen, setMergeOpen] = useState(false)

  const shownTimeline = d.timeline.filter((t) => filter[0] === 'all' || t.kind === filter[0])
  const custom = Object.entries(p.custom)
  const duplicateCount = d.duplicates.length

  const addCustom = async () => {
    const n = newField.name.trim()
    if (!n) { toast.error('Give the custom field a name.'); return }
    if (custom.some(([k]) => k.toLowerCase() === n.toLowerCase())) { toast.error('A field with that name already exists.'); return }
    setSaving(true)
    const r = await api.patch(`/api/admin/profiles/${p.id}`, { custom: { ...p.custom, [n]: newField.value.trim() } })
    setSaving(false)
    if (!r.ok) { toast.error(r.error); return }
    setNewField({ name: '', value: '' })
    toast.success(`Added custom field “${n}”`)
    reload()
  }

  const setConsent = async (ch: Channel, on: boolean) => {
    setPending(ch)
    const r = await api.put(`/api/admin/profiles/${p.id}/consent`, { channel: ch, status: on ? 'opted_in' : 'opted_out' })
    setPending(null)
    if (!r.ok) { toast.error(r.error); return }
    toast.success(`${channelMeta[ch].label} ${on ? 'opt-in recorded' : 'opt-out recorded'}`, { description: 'Logged against this profile with today’s date.' })
    reload()
  }

  const iconFor = (k: string, ch?: Channel) => {
    if (k === 'order') return <ShoppingBag className="size-4" aria-hidden />
    if (k === 'message' && ch) { const I = channelMeta[ch].icon; return <I className="size-4" aria-hidden /> }
    return <MousePointerClick className="size-4" aria-hidden />
  }

  const lastVisit = daysSince(p.lastSiteVisitAt)
  const badRate = p.codOrders ? Math.round(((p.codRefused + p.codReturned) / p.codOrders) * 100) : 0
  const channelsShown: Array<'whatsapp' | 'sms' | 'email' | 'push'> = ['whatsapp', 'sms', 'email', 'push']

  return (
    <div>
      <PageHeader
        title={name}
        description={`${p.phone ?? 'no phone'} · ${p.email ?? 'no email'} · ${p.city ?? 'no city'}`}
        actions={
          <>
            <Button variant="outline" nativeButton={false} render={<Link href="/audience/profiles" />}><ArrowLeft />All profiles</Button>
            <Button onClick={() => setMergeOpen(true)} disabled={!!p.mergedInto}><GitMerge />Merge duplicate{duplicateCount > 0 && <Badge variant="secondary" className="tabular-nums">{duplicateCount}</Badge>}</Button>
          </>
        }
      />

      {p.mergedInto && (
        <Alert className="mb-4">
          <GitMerge />
          <AlertTitle>This profile was merged</AlertTitle>
          <AlertDescription>Its data now lives on <Link className="underline" href={`/audience/profiles/${p.mergedInto}`}>{d.mergedIntoName ?? p.mergedInto}</Link>. It no longer appears in lists or segments.</AlertDescription>
        </Alert>
      )}
      {!p.mergedInto && duplicateCount > 0 && (
        <Alert className="mb-4">
          <Users />
          <AlertTitle>Possible duplicate{duplicateCount > 1 ? 's' : ''} found</AlertTitle>
          <AlertDescription>
            {duplicateCount} other profile{duplicateCount > 1 ? 's look' : ' looks'} like the same customer (one identifier matched this profile and another matched a different one).{' '}
            <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => setMergeOpen(true)}>Review and merge</Button>
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(300px,4fr)_8fr]">
        <Card className="self-start">
         <CardContent>
          <Group title="Basics">
            <Fields items={[
              ['Name', p.name ? <Txt key="n">{p.name}</Txt> : null], ['Phone', p.phone], ['Email', p.email], ['City', p.city],
              ['Gender', p.gender ? <span key="g" className="capitalize">{p.gender}</span> : null], ['Birthday', p.birthday ? fmtDate(p.birthday) : null],
              ['Signup date', fmtDate(p.signupAt)], ['Preferred language', p.language],
            ]} />
          </Group>
          <Group title="Purchase history">
            <Fields items={[
              ['Total orders', fmtNum(p.totalOrders)], ['Total spent', fmtRs(p.totalSpent)], ['Average order value', fmtRs(p.aov)],
              ['First order', p.firstOrderAt ? fmtDate(p.firstOrderAt) : null], ['Last order', p.lastOrderAt ? fmtDate(p.lastOrderAt) : null],
              ['Online vs in-store', p.totalOrders === 0 ? null : <span key="m" className="capitalize">{p.onlineOrders > 0 && p.instoreOrders > 0 ? `Both (${p.onlineOrders} online, ${p.instoreOrders} in-store)` : p.instoreOrders > 0 ? 'In-store' : 'Online'}</span>],
            ]} />
          </Group>
          <Group title="COD behaviour">
            <Fields items={[
              ['COD orders', p.codOrders], ['Delivered', p.codDelivered], ['Refused or returned', p.codRefused + p.codReturned],
              ['Return rate', <Badge key="r" className="tabular-nums" variant={p.codReturnRate >= 40 ? 'destructive' : 'outline'}>{`${p.codOrders ? Math.round(p.codReturnRate || badRate) : 0}%`}</Badge>],
            ]} />
          </Group>
          <Group title="Product interest" description="Bought or viewed most">
            <Fields items={[
              ['Categories', <Chips key="a" items={p.interest.categories} />],
              ['Sizes', <Chips key="c" items={p.interest.sizes} />],
              ['Colours', <Chips key="d" items={p.interest.colors} />],
            ]} />
          </Group>
          <Group title="Engagement" description="Last message opened or clicked, by channel">
            <div className="space-y-2.5 text-sm">
              {channelsShown.map((ch) => (
                <div key={ch} className="flex items-start justify-between gap-4">
                  <span className="text-muted-foreground">{channelMeta[ch].label}</span>
                  <span className="text-right">
                    <span className="block font-medium">Opened: {daysText(daysSince(p.engagement[ch]?.openedAt))}</span>
                    <span className="block text-xs text-muted-foreground">Clicked: {daysText(daysSince(p.engagement[ch]?.clickedAt))}</span>
                  </span>
                </div>
              ))}
              <div className="flex items-center justify-between border-t pt-2.5">
                <span className="text-muted-foreground">Last site visit</span>
                <span className="font-medium tabular-nums">{daysText(lastVisit)}</span>
              </div>
            </div>
          </Group>
          <Group title="Consent" description="Opt-in status per channel, with date and source">
            <div className="space-y-3">
              {d.consent.map(({ channel: ch, status, source, changedAt }) => {
                const Icon = channelMeta[ch].icon
                const on = status === 'opted_in'
                return (
                  <div key={ch} className="flex items-center justify-between gap-3 text-sm">
                    <div className="flex items-center gap-2">
                      <Icon className="size-4 text-muted-foreground" aria-hidden />
                      <div>
                        <p className="font-medium">{channelMeta[ch].label}</p>
                        <p className="text-xs text-muted-foreground">{status === 'opted_in' ? `${fmtDate(changedAt)} · ${source ?? 'Manual'}` : status === 'opted_out' ? `Opted out ${fmtDate(changedAt)}` : 'Not opted in'}</p>
                      </div>
                    </div>
                    <Switch checked={on} disabled={pending === ch || !!p.mergedInto} aria-label={`${channelMeta[ch].label} consent`} onCheckedChange={(v) => void setConsent(ch, v)} />
                  </div>
                )
              })}
            </div>
          </Group>
          <Group title="Calculated">
            <Fields items={[
              ['RFM score', p.rfm ? <span key="rfm" className="flex justify-end gap-1"><Badge variant="outline" className="tabular-nums">R {p.rfm.r}</Badge><Badge variant="outline" className="tabular-nums">F {p.rfm.f}</Badge><Badge variant="outline" className="tabular-nums">M {p.rfm.m}</Badge></span> : null],
              ['Lifecycle stage', <Badge key="l" variant={lifecycleVariant(p.lifecycle)} className="capitalize">{p.lifecycle.replace('-', ' ')}</Badge>],
            ]} />
          </Group>
          <Group title="Custom fields" description="Any extra fields added from uploads or the API">
            <div className="space-y-3">
              {custom.length > 0 ? <Fields items={custom.map(([k, v]) => [k, v ? <Txt key={k}>{v}</Txt> : '—'])} /> : <p className="text-sm text-muted-foreground">No custom fields yet.</p>}
              <div className="grid grid-cols-[1fr_1fr_auto] gap-2">
                <Input aria-label="Custom field name" placeholder="Field name" value={newField.name} onChange={(e) => setNewField((f) => ({ ...f, name: e.target.value }))} />
                <Input aria-label="Custom field value" placeholder="Value" value={newField.value} onChange={(e) => setNewField((f) => ({ ...f, value: e.target.value }))} />
                <Button variant="outline" size="icon" aria-label="Add custom field" disabled={saving || !!p.mergedInto} onClick={() => void addCustom()}><Plus /></Button>
              </div>
            </div>
          </Group>
         </CardContent>
        </Card>

        <Card className="min-w-0 self-start">
          <CardContent>
            <Tabs defaultValue="timeline">
              <TabsList>
                <TabsTrigger value="timeline">Timeline</TabsTrigger>
                <TabsTrigger value="received">Campaigns and journeys ({d.received.length})</TabsTrigger>
                <TabsTrigger value="segments">Segments ({d.segments.length})</TabsTrigger>
                <TabsTrigger value="merges">Merge history ({d.merges.length})</TabsTrigger>
              </TabsList>

              <TabsContent value="timeline" className="space-y-4 pt-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm text-muted-foreground">Every order, event and message, newest first.</p>
                  <ToggleGroup aria-label="Filter timeline" value={filter} onValueChange={(v) => setFilter(v.length ? [v[v.length - 1]] : ['all'])} variant="outline" size="sm">
                    <ToggleGroupItem value="all">All</ToggleGroupItem>
                    <ToggleGroupItem value="order">Orders</ToggleGroupItem>
                    <ToggleGroupItem value="event">Events</ToggleGroupItem>
                    <ToggleGroupItem value="message">Messages</ToggleGroupItem>
                  </ToggleGroup>
                </div>
                {shownTimeline.length === 0 ? (
                  <EmptyState title="No activity to show" description={filter[0] === 'all' ? 'No orders, events or messages are recorded for this customer yet.' : 'Nothing of this type is recorded for this customer. Switch the filter to All.'} action={filter[0] === 'all' ? undefined : <Button variant="outline" onClick={() => setFilter(['all'])}>Show all activity</Button>} />
                ) : (
                  <ol>
                    {shownTimeline.slice(0, 60).map((t) => (
                      <li key={t.id} className="relative flex gap-3 pb-5 last:pb-0">
                        <span className="absolute top-7 bottom-0 left-3 w-px bg-border" aria-hidden />
                        <span className="z-10 flex size-6 shrink-0 items-center justify-center bg-card text-muted-foreground">{iconFor(t.kind, t.channel)}</span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-medium"><Txt>{t.title}</Txt></p>
                            {t.channel && <ChannelBadge channel={t.channel} />}
                          </div>
                          {t.detail && <p className="text-sm text-muted-foreground"><Txt>{t.detail}</Txt></p>}
                          <p className="text-xs text-muted-foreground tabular-nums">{fmtDateTime(t.at)}</p>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
                {shownTimeline.length > 60 && <p className="text-center text-xs text-muted-foreground tabular-nums">Showing the latest 60 of {fmtNum(shownTimeline.length)} items.</p>}
              </TabsContent>

              <TabsContent value="received" className="pt-2">
                {d.received.length === 0 ? <EmptyState title="No messages sent yet" description="This customer has not received a campaign or journey message." action={<Button variant="outline" nativeButton={false} render={<Link href="/campaigns" />}>View campaigns</Button>} /> : (
                  <Table>
                    <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Type</TableHead><TableHead>Channel</TableHead><TableHead>Sent</TableHead><TableHead>Result</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {d.received.map((r) => (
                        <TableRow key={r.ref + r.channel}>
                          <TableCell><Link className="font-medium hover:underline" href={r.kind === 'campaign' ? `/campaigns/${r.ref}` : `/journeys/${r.ref}`}>{r.name}</Link></TableCell>
                          <TableCell className="capitalize">{r.kind}</TableCell>
                          <TableCell><ChannelBadge channel={r.channel} /></TableCell>
                          <TableCell className="text-muted-foreground tabular-nums">{fmtDate(r.sentAt)}</TableCell>
                          <TableCell><Badge variant={r.status === 'Clicked' || r.status === 'Replied' ? 'success' : r.status === 'Opened' ? 'info' : r.status === 'Failed' ? 'destructive' : 'outline'}>{r.status}</Badge></TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </TabsContent>

              <TabsContent value="segments" className="pt-2">
                {d.segments.length === 0 ? <EmptyState icon={Users} title="Not in any segment" description="This customer is not a member of any saved segment right now. Segment membership is refreshed daily and whenever a segment is saved." action={<Button variant="outline" nativeButton={false} render={<Link href="/audience/segments" />}>View segments</Button>} /> : (
                  <div className="space-y-2">
                    {d.segments.map((s) => (
                      <Link key={s.id} href={`/audience/segments/${s.id}`} className="flex items-center justify-between gap-3 rounded-lg border bg-card p-3 text-sm transition-colors outline-none hover:bg-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50">
                        <span><span className="font-medium">{s.name}</span><span className="block text-xs text-muted-foreground">{s.description}</span></span>
                        {s.prebuilt && <Badge variant="secondary">Ready-made</Badge>}
                      </Link>
                    ))}
                  </div>
                )}
              </TabsContent>

              <TabsContent value="merges" className="pt-2">
                {d.merges.length === 0 ? <EmptyState icon={GitMerge} title="No merges recorded" description="Merged duplicates appear here with when they were merged and why." /> : (
                  <Table>
                    <TableHeader><TableRow><TableHead>When</TableHead><TableHead>Merged profile</TableHead><TableHead>Reason</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {d.merges.map((m) => (
                        <TableRow key={m.id}>
                          <TableCell className="text-muted-foreground tabular-nums">{fmtDateTime(m.mergedAt)}</TableCell>
                          <TableCell><p className="font-medium"><Txt>{m.secondaryName ?? 'Unnamed customer'}</Txt></p><p className="text-xs text-muted-foreground">{[m.secondaryPhone, m.secondaryEmail].filter(Boolean).join(' · ') || '—'}</p></TableCell>
                          <TableCell className="whitespace-normal text-muted-foreground">{m.reason || '—'}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      </div>

      <MergeDialog open={mergeOpen} onOpenChange={setMergeOpen} primary={p} suggestions={d.duplicates} onMerged={reload} />
    </div>
  )
}

function Chips({ items }: { items: string[] }) {
  if (!items.length) return <span className="text-muted-foreground">—</span>
  return <span className="flex flex-wrap justify-end gap-1">{items.map((i) => <Badge key={i} variant="secondary">{i}</Badge>)}</span>
}

// ---------------------------------------------------------------------------------------------
// Merge duplicate

type Side = 'primary' | 'secondary'
const MERGE_FIELDS: { key: 'name' | 'phone' | 'email' | 'city'; label: string }[] = [
  { key: 'name', label: 'Name' }, { key: 'phone', label: 'Phone' }, { key: 'email', label: 'Email' }, { key: 'city', label: 'City' },
]

function MergeDialog({ open, onOpenChange, primary, suggestions, onMerged }: { open: boolean; onOpenChange: (o: boolean) => void; primary: ProfileDetail['profile']; suggestions: ProfileRow[]; onMerged: () => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        {open && <MergeBody key={primary.id} primary={primary} suggestions={suggestions} onClose={() => onOpenChange(false)} onMerged={onMerged} />}
      </DialogContent>
    </Dialog>
  )
}

function MergeBody({ primary, suggestions, onClose, onMerged }: { primary: ProfileDetail['profile']; suggestions: ProfileRow[]; onClose: () => void; onMerged: () => void }) {
  const [search, setSearch] = useState('')
  const [pick, setPick] = useState<ProfileRow | null>(null)
  const [choices, setChoices] = useState<Record<string, Side>>({})
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [dq, setDq] = useState('')
  useEffect(() => { const t = setTimeout(() => setDq(search.trim()), 350); return () => clearTimeout(t) }, [search])
  const searching = dq.length >= 2
  const found = useApiQuery<ProfileList>(searching ? withQuery('/api/admin/profiles', { q: dq, limit: 7 }) : null)
  const results = (found.data?.rows ?? []).filter((c) => c.id !== primary.id).slice(0, 6)
  const list = searching ? results : suggestions

  const differing = pick ? MERGE_FIELDS.filter((f) => (primary[f.key] ?? '') !== (pick[f.key] ?? '')) : []
  const choiceFor = (k: string): Side => choices[k] ?? ((primary[k as 'email'] ?? '') === '' ? 'secondary' : 'primary')

  const confirm = async () => {
    if (!pick) return
    setBusy(true)
    const keep = Object.fromEntries(differing.map((f) => [f.key, choiceFor(f.key)]))
    const r = await api.post(`/api/admin/profiles/${primary.id}/merge`, { secondaryId: pick.id, reason: note.trim() || undefined, keep })
    setBusy(false)
    if (!r.ok) { toast.error(r.error); return }
    toast.success(`Merged ${profileName(pick)} into ${profileName(primary)}`, { description: 'The merge was recorded in this profile’s history.' })
    onMerged()
    onClose()
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Merge duplicate into {profileName(primary)}</DialogTitle>
        <DialogDescription>Orders, events, messages and consent from the duplicate move onto this profile. The duplicate is hidden and the merge is recorded.</DialogDescription>
      </DialogHeader>
      <div className="max-h-[55vh] space-y-4 overflow-y-auto pr-1">
        <div className="space-y-2">
          <Label htmlFor="merge-search">1. Choose the duplicate</Label>
          <InputGroup>
            <InputGroupAddon><Search /></InputGroupAddon>
            <InputGroupInput id="merge-search" placeholder="Search another profile by name, phone or email" value={search} onChange={(e) => setSearch(e.target.value)} />
          </InputGroup>
          {searching && found.loading ? (
            <div className="space-y-2" aria-busy="true"><Skeleton className="h-12 w-full" /><Skeleton className="h-12 w-full" /></div>
          ) : searching && found.error ? (
            <ErrorState className="py-4" title="Search failed" description={found.error} onRetry={found.reload} />
          ) : list.length === 0 ? (
            <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">{searching ? 'No matching profiles.' : 'No likely duplicates found. Search above to pick one by hand.'}</p>
          ) : (
            <RadioGroup value={pick?.id ?? ''} onValueChange={(v) => { setPick(list.find((c) => c.id === String(v)) ?? null); setChoices({}) }}>
              {list.map((c) => (
                <label key={c.id} className="flex cursor-pointer items-center gap-3 rounded-md border p-3 text-sm transition-colors hover:bg-muted has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50">
                  <RadioGroupItem value={c.id} />
                  <span className="flex-1">
                    <span className="font-medium"><Txt>{profileName(c)}</Txt></span>
                    <span className="block text-xs text-muted-foreground">{c.phone ?? 'no phone'} · {c.email ?? 'no email'} · {c.city ?? 'no city'} · {c.totalOrders} orders</span>
                  </span>
                  {suggestions.some((d) => d.id === c.id) && <Badge variant="secondary">Likely duplicate</Badge>}
                </label>
              ))}
            </RadioGroup>
          )}
        </div>

        {pick && (
          <div className="space-y-2">
            <h3>2. Pick the value to keep</h3>
            <Table>
              <TableHeader><TableRow><TableHead>Field</TableHead><TableHead>This profile</TableHead><TableHead>Duplicate</TableHead></TableRow></TableHeader>
              <TableBody>
                {differing.length === 0 && <TableRow><TableCell colSpan={3} className="text-muted-foreground">Name, phone, email and city are identical. Nothing to choose.</TableCell></TableRow>}
                {differing.map((f) => (
                  <TableRow key={f.key}>
                    <TableCell className="font-medium">{f.label}</TableCell>
                    <TableCell colSpan={2} className="whitespace-normal">
                      <RadioGroup aria-label={`${f.label} to keep`} className="grid-cols-2" value={choiceFor(f.key)} onValueChange={(v) => setChoices((c) => ({ ...c, [f.key]: v as Side }))}>
                        <label className="flex items-center gap-2"><RadioGroupItem value="primary" />{primary[f.key] || '—'}</label>
                        <label className="flex items-center gap-2"><RadioGroupItem value="secondary" />{pick[f.key] || '—'}</label>
                      </RadioGroup>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <p className="text-xs text-muted-foreground">
              Combined result: {fmtNum(primary.totalOrders + pick.totalOrders)} orders, {fmtRs(primary.totalSpent + pick.totalSpent)} spent. Consent stays opted out on any channel where either profile has opted out.
            </p>
          </div>
        )}

        {pick && (
          <div className="space-y-2">
            <Label htmlFor="merge-note">3. Reason (kept in the merge record)</Label>
            <Textarea id="merge-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Same customer, signed up at outlet with a different number" />
          </div>
        )}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button disabled={!pick || busy} onClick={() => void confirm()}><GitMerge />{busy ? 'Merging…' : 'Merge profiles'}</Button>
      </DialogFooter>
    </>
  )
}
