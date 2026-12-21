"use client"

import { useMemo, useState } from 'react'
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
import { fmtNum, fmtRs } from '@/lib/format'
import { SectionCard } from '@/components/app/section-card'
import type { Channel } from '@/data/types'
import { fmtDate, getPool, getProfile, phoneDigits, receivedMessages } from './pool'
import type { Profile } from './pool'
import { matchRules } from './rules'
import { effectiveProfile, effectiveTimeline, mergeProfiles, useMerges, useSegmentDefs } from './store'
import type { EffectiveProfile } from './store'
import { lifecycleVariant } from './ProfilesPage'
import { Txt } from './parts'

const daysText = (d: number | null) => (d === null ? 'Never' : d === 0 ? 'Today' : d === 1 ? 'Yesterday' : `${d} days ago`)
const consentChannels: Channel[] = ['whatsapp', 'sms', 'email', 'push', 'popup']

export default function ProfileDetailPage() {
  const params = useParams<{ id: string }>()
  const base = getProfile(params?.id ?? '')
  if (!base) {
    return (
      <div>
        <PageHeader title="Customer not found" description="This profile does not exist or was removed." actions={<Button variant="outline" nativeButton={false} render={<Link href="/audience/profiles" />}><ArrowLeft />All profiles</Button>} />
        <SectionCard>
          <EmptyState title="Customer not found" description="No customer has this ID. Open the profiles list to find them." action={<Button nativeButton={false} render={<Link href="/audience/profiles" />}>Go to profiles</Button>} />
        </SectionCard>
      </div>
    )
  }
  return <Detail key={base.id} base={base} />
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

function minDays(p: Profile, names: string[], channel?: string): number | null {
  let m: number | null = null
  for (const e of p.ev) if (names.includes(e.n) && (!channel || e.p.channel === channel) && (m === null || e.d < m)) m = e.d
  return m
}

function Detail({ base }: { base: Profile }) {
  const merges = useMerges()
  const defs = useSegmentDefs()
  const p: EffectiveProfile = useMemo(() => effectiveProfile(base, merges), [base, merges])
  const [consent, setConsent] = useState(() => Object.fromEntries(consentChannels.map((c) => [c, base.consent[c].optedIn])) as Record<Channel, boolean>)
  const [custom, setCustom] = useState<[string, string][]>(() => Object.entries(base.custom))
  const [newField, setNewField] = useState({ name: '', value: '' })
  const [filter, setFilter] = useState<string[]>(['all'])
  const [mergeOpen, setMergeOpen] = useState(false)

  const timeline = useMemo(() => effectiveTimeline(p, merges), [p, merges])
  const shownTimeline = timeline.filter((t) => filter[0] === 'all' || t.kind === filter[0])
  const received = useMemo(() => receivedMessages(p), [p])
  const mySegments = useMemo(() => defs.filter((d) => matchRules(d.rules, p)), [defs, p])
  const myMerges = merges.filter((m) => m.primaryId === p.id)

  const viewedCats = useMemo(() => {
    const m = new Map<string, number>()
    for (const e of p.ev) if (e.n === 'Product Viewed' || e.n === 'Added to Cart') m.set(String(e.p.category), (m.get(String(e.p.category)) ?? 0) + 1)
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map((e) => e[0])
  }, [p])

  const duplicateCount = useMemo(() => findDuplicates(p).length, [p])
  const delivered = p.codOrders - p.codRefusedReturned
  const lastVisit = minDays(p, ['Page Viewed', 'Product Viewed', 'Collection Viewed', 'Added to Cart'])

  const addCustom = () => {
    const n = newField.name.trim()
    if (!n) { toast.error('Give the custom field a name.'); return }
    if (custom.some(([k]) => k.toLowerCase() === n.toLowerCase())) { toast.error('A field with that name already exists.'); return }
    setCustom((c) => [...c, [n, newField.value.trim()]])
    setNewField({ name: '', value: '' })
    toast.success(`Added custom field “${n}”`)
  }

  const iconFor = (k: string, ch?: Channel) => {
    if (k === 'order') return <ShoppingBag className="size-4" aria-hidden />
    if (k === 'message' && ch) { const I = channelMeta[ch].icon; return <I className="size-4" aria-hidden /> }
    return <MousePointerClick className="size-4" aria-hidden />
  }

  return (
    <div>
      <PageHeader
        title={p.name}
        description={`${p.phone} · ${p.email ?? 'no email'} · ${p.city}`}
        actions={
          <>
            <Button variant="outline" nativeButton={false} render={<Link href="/audience/profiles" />}><ArrowLeft />All profiles</Button>
            <Button onClick={() => setMergeOpen(true)} disabled={!!base.mergedInto}><GitMerge />Merge duplicate{duplicateCount > 0 && <Badge variant="secondary" className="tabular-nums">{duplicateCount}</Badge>}</Button>
          </>
        }
      />

      {base.mergedInto && (
        <Alert className="mb-4">
          <GitMerge />
          <AlertTitle>This profile was merged</AlertTitle>
          <AlertDescription>Its data now lives on <Link className="underline" href={`/audience/profiles/${base.mergedInto}`}>{getProfile(base.mergedInto)?.name ?? base.mergedInto}</Link>. It no longer appears in lists or segments.</AlertDescription>
        </Alert>
      )}
      {!base.mergedInto && duplicateCount > 0 && myMerges.length === 0 && (
        <Alert className="mb-4">
          <Users />
          <AlertTitle>Possible duplicate{duplicateCount > 1 ? 's' : ''} found</AlertTitle>
          <AlertDescription>
            {duplicateCount} other profile{duplicateCount > 1 ? 's look' : ' looks'} like the same customer (matching email, phone digits or a name match).{' '}
            <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => setMergeOpen(true)}>Review and merge</Button>
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(300px,4fr)_8fr]">
        <Card className="self-start">
         <CardContent>
          <Group title="Basics">
            <Fields items={[
              ['Name', p.name], ['Phone', p.phone], ['Email', p.email], ['City', p.city],
              ['Gender', <span key="g" className="capitalize">{p.gender}</span>], ['Birthday', fmtDate(p.birthday)],
              ['Signup date', fmtDate(p.signupDate)], ['Preferred language', p.language],
            ]} />
          </Group>
          <Group title="Purchase history">
            <Fields items={[
              ['Total orders', fmtNum(p.totalOrders)], ['Total spent', fmtRs(p.totalSpent)], ['Average order value', fmtRs(p.aov)],
              ['First order', fmtDate(p.firstOrder)], ['Last order', fmtDate(p.lastOrder)],
              ['Online vs in-store', <span key="m" className="capitalize">{p.channelMix === 'both' ? `Both (${p.onlineOrders} online, ${p.instoreOrders} in-store)` : p.channelMix}</span>],
            ]} />
          </Group>
          <Group title="COD behaviour">
            <Fields items={[
              ['COD orders', p.codOrders], ['Delivered', Math.max(0, delivered)], ['Refused or returned', p.codRefusedReturned],
              ['Return rate', <Badge key="r" className="tabular-nums" variant={p.codReturnRate >= 40 ? 'destructive' : 'outline'}>{p.codOrders ? `${Math.round((p.codRefusedReturned / p.codOrders) * 100)}%` : '0%'}</Badge>],
            ]} />
          </Group>
          <Group title="Product interest" description="Bought or viewed most">
            <Fields items={[
              ['Categories bought', <Chips key="a" items={p.topCategories} />],
              ['Categories viewed', <Chips key="b" items={viewedCats} />],
              ['Sizes', <Chips key="c" items={p.sizes} />],
              ['Colours', <Chips key="d" items={p.colours} />],
            ]} />
          </Group>
          <Group title="Engagement" description="Last message opened or clicked, by channel">
            <div className="space-y-2.5 text-sm">
              {(['whatsapp', 'sms', 'email', 'push'] as Channel[]).map((ch) => (
                <div key={ch} className="flex items-start justify-between gap-4">
                  <span className="text-muted-foreground">{channelMeta[ch].label}</span>
                  <span className="text-right">
                    <span className="block font-medium">Opened: {daysText(minDays(p, ['Message Opened'], ch))}</span>
                    <span className="block text-xs text-muted-foreground">Clicked: {daysText(minDays(p, ['Message Clicked'], ch))}</span>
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
              {consentChannels.map((ch) => {
                const c = p.consent[ch]
                const Icon = channelMeta[ch].icon
                return (
                  <div key={ch} className="flex items-center justify-between gap-3 text-sm">
                    <div className="flex items-center gap-2">
                      <Icon className="size-4 text-muted-foreground" aria-hidden />
                      <div>
                        <p className="font-medium">{channelMeta[ch].label}</p>
                        <p className="text-xs text-muted-foreground">{consent[ch] ? `${fmtDate(c.date)} · ${c.source ?? 'Manual'}` : c.optedIn ? 'Opted out just now' : 'Not opted in'}</p>
                      </div>
                    </div>
                    <Switch checked={consent[ch]} aria-label={`${channelMeta[ch].label} consent`} onCheckedChange={(v) => { setConsent((s) => ({ ...s, [ch]: v })); toast.success(`${channelMeta[ch].label} ${v ? 'opt-in recorded' : 'opt-out recorded'}`, { description: 'Logged against this profile with today’s date.' }) }} />
                  </div>
                )
              })}
            </div>
          </Group>
          <Group title="Calculated">
            <Fields items={[
              ['RFM score', <span key="rfm" className="flex justify-end gap-1"><Badge variant="outline" className="tabular-nums">R {p.rfm.r}</Badge><Badge variant="outline" className="tabular-nums">F {p.rfm.f}</Badge><Badge variant="outline" className="tabular-nums">M {p.rfm.m}</Badge></span>],
              ['Lifecycle stage', <Badge key="l" variant={lifecycleVariant(p.lifecycle)} className="capitalize">{p.lifecycle.replace('-', ' ')}</Badge>],
            ]} />
          </Group>
          <Group title="Custom fields" description="Any extra fields added from uploads or the API">
            <div className="space-y-3">
              {custom.length > 0 ? <Fields items={custom.map(([k, v]) => [k, v || '—'])} /> : <p className="text-sm text-muted-foreground">No custom fields yet.</p>}
              <div className="grid grid-cols-[1fr_1fr_auto] gap-2">
                <Input aria-label="Custom field name" placeholder="Field name" value={newField.name} onChange={(e) => setNewField((f) => ({ ...f, name: e.target.value }))} />
                <Input aria-label="Custom field value" placeholder="Value" value={newField.value} onChange={(e) => setNewField((f) => ({ ...f, value: e.target.value }))} />
                <Button variant="outline" size="icon" aria-label="Add custom field" onClick={addCustom}><Plus /></Button>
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
                <TabsTrigger value="received">Campaigns and journeys ({received.length})</TabsTrigger>
                <TabsTrigger value="segments">Segments ({mySegments.length})</TabsTrigger>
                <TabsTrigger value="merges">Merge history ({myMerges.length})</TabsTrigger>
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
                          <p className="text-xs text-muted-foreground tabular-nums">{t.at}</p>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
                {shownTimeline.length > 60 && <p className="text-center text-xs text-muted-foreground tabular-nums">Showing the latest 60 of {fmtNum(shownTimeline.length)} items.</p>}
              </TabsContent>

              <TabsContent value="received" className="pt-2">
                {received.length === 0 ? <EmptyState title="No messages sent yet" description="This customer has not received a campaign or journey message." action={<Button variant="outline" nativeButton={false} render={<Link href="/campaigns" />}>View campaigns</Button>} /> : (
                  <Table>
                    <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Type</TableHead><TableHead>Channel</TableHead><TableHead>Sent</TableHead><TableHead>Result</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {received.map((r) => (
                        <TableRow key={r.ref + r.channel}>
                          <TableCell><Link className="font-medium hover:underline" href={r.kind === 'campaign' ? `/campaigns/${r.ref}` : `/journeys/${r.ref}`}>{r.name}</Link></TableCell>
                          <TableCell className="capitalize">{r.kind}</TableCell>
                          <TableCell><ChannelBadge channel={r.channel} /></TableCell>
                          <TableCell className="text-muted-foreground tabular-nums">{fmtDate(r.sentOn)}</TableCell>
                          <TableCell><Badge variant={r.status === 'Clicked' || r.status === 'Replied' ? 'success' : r.status === 'Opened' ? 'info' : 'outline'}>{r.status}</Badge></TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </TabsContent>

              <TabsContent value="segments" className="pt-2">
                {mySegments.length === 0 ? <EmptyState icon={Users} title="Not in any segment" description="This customer does not match the rules of any saved segment right now." action={<Button variant="outline" nativeButton={false} render={<Link href="/audience/segments" />}>View segments</Button>} /> : (
                  <div className="space-y-2">
                    {mySegments.map((s) => (
                      <Link key={s.id} href={`/audience/segments/${s.id}`} className="flex items-center justify-between gap-3 rounded-lg border bg-card p-3 text-sm transition-colors outline-none hover:bg-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50">
                        <span><span className="font-medium">{s.name}</span><span className="block text-xs text-muted-foreground">{s.description}</span></span>
                        {s.prebuilt && <Badge variant="secondary">Ready-made</Badge>}
                      </Link>
                    ))}
                  </div>
                )}
              </TabsContent>

              <TabsContent value="merges" className="pt-2">
                {myMerges.length === 0 ? <EmptyState icon={GitMerge} title="No merges recorded" description="Merged duplicates appear here with who merged them and which values were kept." /> : (
                  <Table>
                    <TableHeader><TableRow><TableHead>When</TableHead><TableHead>Merged profile</TableHead><TableHead>By</TableHead><TableHead>Fields kept</TableHead><TableHead>Note</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {myMerges.map((m) => (
                        <TableRow key={m.id}>
                          <TableCell className="text-muted-foreground tabular-nums">{m.at}</TableCell>
                          <TableCell><p className="font-medium">{m.secondaryName}</p><p className="text-xs text-muted-foreground">{m.secondaryPhone}{m.secondaryEmail ? ` · ${m.secondaryEmail}` : ''}</p></TableCell>
                          <TableCell>{m.by}</TableCell>
                          <TableCell className="whitespace-normal text-xs">{Object.entries(m.choices).map(([k, v]) => `${k}: ${v === 'primary' ? 'this profile' : 'duplicate'}`).join(', ') || 'All identical'}</TableCell>
                          <TableCell className="whitespace-normal text-muted-foreground">{m.note || '—'}</TableCell>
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

      <MergeDialog open={mergeOpen} onOpenChange={setMergeOpen} primary={p} />
    </div>
  )
}

function Chips({ items }: { items: string[] }) {
  if (!items.length) return <span className="text-muted-foreground">—</span>
  return <span className="flex flex-wrap justify-end gap-1">{items.map((i) => <Badge key={i} variant="secondary">{i}</Badge>)}</span>
}

// ---------------------------------------------------------------------------------------------
// Merge duplicate

function findDuplicates(p: Profile): Profile[] {
  const last7 = phoneDigits(p.phone).slice(-7)
  return getPool().filter((c) => c.id !== p.id && !c.mergedInto && ((p.email && c.email === p.email) || phoneDigits(c.phone).slice(-7) === last7 || c.duplicateOf === p.id || p.duplicateOf === c.id))
}

const MERGE_FIELDS: { key: 'name' | 'phone' | 'email' | 'city'; label: string }[] = [
  { key: 'name', label: 'Name' }, { key: 'phone', label: 'Phone' }, { key: 'email', label: 'Email' }, { key: 'city', label: 'City' },
]

function MergeDialog({ open, onOpenChange, primary }: { open: boolean; onOpenChange: (o: boolean) => void; primary: EffectiveProfile }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        {open && <MergeBody key={primary.id} primary={primary} onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  )
}

function MergeBody({ primary, onClose }: { primary: EffectiveProfile; onClose: () => void }) {
  const [search, setSearch] = useState('')
  const [pickId, setPickId] = useState<string | null>(null)
  const [choices, setChoices] = useState<Record<string, 'primary' | 'secondary'>>({})
  const [note, setNote] = useState('')
  const candidates = useMemo(() => findDuplicates(primary), [primary])
  const results = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (q.length < 2) return []
    const qd = q.replace(/\D/g, '').replace(/^0+/, '')
    return getPool().filter((c) => c.id !== primary.id && !c.mergedInto && (c.name.toLowerCase().includes(q) || (c.email ?? '').toLowerCase().includes(q) || (qd.length >= 3 && phoneDigits(c.phone).includes(qd)))).slice(0, 6)
  }, [search, primary.id])
  const list = search.trim().length >= 2 ? results : candidates
  const sec = pickId ? getProfile(pickId) : undefined

  const differing = sec ? MERGE_FIELDS.filter((f) => (primary[f.key] ?? '') !== (sec[f.key] ?? '')) : []
  const choiceFor = (k: string) => choices[k] ?? ((primary[k as 'email'] ?? '') === '' ? 'secondary' : 'primary')

  const confirm = () => {
    if (!sec) return
    const overrides: Record<string, string | undefined> = {}
    const logged: Record<string, 'primary' | 'secondary'> = {}
    for (const f of differing) {
      const c = choiceFor(f.key)
      logged[f.label] = c
      if (c === 'secondary') overrides[f.key] = sec[f.key]
    }
    mergeProfiles({ primaryId: primary.id, secondaryId: sec.id, secondaryName: sec.name, secondaryPhone: sec.phone, secondaryEmail: sec.email, note: note.trim(), choices: logged, overrides })
    toast.success(`Merged ${sec.name} into ${primary.name}`, { description: 'The merge was recorded in this profile’s history.' })
    onClose()
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Merge duplicate into {primary.name}</DialogTitle>
        <DialogDescription>Orders, events, messages and consent from the duplicate move onto this profile. The duplicate is hidden and the merge is recorded.</DialogDescription>
      </DialogHeader>
      <div className="max-h-[55vh] space-y-4 overflow-y-auto pr-1">
        <div className="space-y-2">
          <Label htmlFor="merge-search">1. Choose the duplicate</Label>
          <InputGroup>
            <InputGroupAddon><Search /></InputGroupAddon>
            <InputGroupInput id="merge-search" placeholder="Search another profile by name, phone or email" value={search} onChange={(e) => setSearch(e.target.value)} />
          </InputGroup>
          {list.length === 0 ? (
            <p className="rounded-md border border-dashed p-4 text-center text-sm text-muted-foreground">{search.trim().length >= 2 ? 'No matching profiles.' : 'No likely duplicates found. Search above to pick one by hand.'}</p>
          ) : (
            <RadioGroup value={pickId ?? ''} onValueChange={(v) => { setPickId(String(v)); setChoices({}) }}>
              {list.map((c) => (
                <label key={c.id} className="flex cursor-pointer items-center gap-3 rounded-md border p-3 text-sm transition-colors hover:bg-muted has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50">
                  <RadioGroupItem value={c.id} />
                  <span className="flex-1">
                    <span className="font-medium">{c.name}</span>
                    <span className="block text-xs text-muted-foreground">{c.phone} · {c.email ?? 'no email'} · {c.city} · {c.totalOrders} orders</span>
                  </span>
                  {candidates.some((d) => d.id === c.id) && <Badge variant="secondary">Likely duplicate</Badge>}
                </label>
              ))}
            </RadioGroup>
          )}
        </div>

        {sec && (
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
                      <RadioGroup aria-label={`${f.label} to keep`} className="grid-cols-2" value={choiceFor(f.key)} onValueChange={(v) => setChoices((c) => ({ ...c, [f.key]: v as 'primary' | 'secondary' }))}>
                        <label className="flex items-center gap-2"><RadioGroupItem value="primary" />{primary[f.key] || '—'}</label>
                        <label className="flex items-center gap-2"><RadioGroupItem value="secondary" />{sec[f.key] || '—'}</label>
                      </RadioGroup>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <p className="text-xs text-muted-foreground">
              Combined result: {fmtNum(primary.totalOrders + sec.totalOrders)} orders, {fmtRs(primary.totalSpent + sec.totalSpent)} spent. Consent stays opted out on any channel where either profile has opted out.
            </p>
          </div>
        )}

        {sec && (
          <div className="space-y-2">
            <Label htmlFor="merge-note">3. Reason (kept in the merge record)</Label>
            <Textarea id="merge-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Same customer, signed up at outlet with a different number" />
          </div>
        )}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>Cancel</Button>
        <Button disabled={!sec} onClick={confirm}><GitMerge />Merge profiles</Button>
      </DialogFooter>
    </>
  )
}
