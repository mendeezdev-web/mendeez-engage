"use client"

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowDown, ArrowUp, Download, Search, Users, X } from 'lucide-react'
import { PageHeader } from '@/components/app/page-header'
import { FilterBar } from '@/components/app/filter-bar'
import { SectionCard } from '@/components/app/section-card'
import { channelMeta } from '@/components/app/channel'
import { EmptyState } from '@/components/app/empty-state'
import { ErrorState } from '@/components/app/error-state'
import { StatCard } from '@/components/app/stat-card'
import { TableSkeleton } from '@/components/app/table-skeleton'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useApiQuery, withQuery } from '@/lib/api-client'
import { fmtNum, fmtRs } from '@/lib/format'
import type { ProfileList, ProfileRow, ProfileStats } from '@/server/admin/audience-types'
import { fmtDate } from './lib'
import { CITIES } from './rules'
import { useSegmentDefs } from './store'
import { exportCsv, profileName, Txt } from './parts'
import { SimpleSelect } from '@/components/app/simple-select'

const PAGE = 50
const ALL = 'all'
type SortKey = 'name' | 'totalOrders' | 'totalSpent' | 'lastOrder'
type Channel = 'whatsapp' | 'sms' | 'email' | 'push'
const CHANNELS: Channel[] = ['whatsapp', 'sms', 'email', 'push']

export const lifecycleVariant = (l: string) => (l === 'active' ? 'success' : l === 'new' ? 'info' : l === 'at-risk' ? 'warning' : 'outline') as 'success' | 'info' | 'warning' | 'outline'

/** The value after a short pause, so a request is not sent on every keystroke. */
function useDebounced<T>(value: T, ms = 350): T {
  const [v, setV] = useState(value)
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t) }, [value, ms])
  return v
}

export default function ProfilesPage() {
  const defs = useSegmentDefs()
  const [q, setQ] = useState('')
  const dq = useDebounced(q.trim())
  const [city, setCity] = useState(ALL)
  const [lifecycle, setLifecycle] = useState(ALL)
  const [gender, setGender] = useState(ALL)
  const [language, setLanguage] = useState(ALL)
  const [optin, setOptin] = useState(ALL)
  const [segment, setSegment] = useState(ALL)
  const [buyer, setBuyer] = useState(ALL)
  const [pageState, setPageState] = useState({ key: '', n: 0 })
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'totalSpent', dir: -1 })
  const [exporting, setExporting] = useState(false)

  const filtersActive = [city, lifecycle, gender, language, optin, segment, buyer].some((f) => f !== ALL) || q !== ''
  const filters = {
    q: dq || undefined, city: city === ALL ? undefined : city, lifecycle: lifecycle === ALL ? undefined : lifecycle, gender: gender === ALL ? undefined : gender,
    language: language === ALL ? undefined : language, consent: optin === ALL ? undefined : optin, segment: segment === ALL ? undefined : segment, buyer: buyer === ALL ? undefined : buyer,
    sort: sort.key, dir: sort.dir === 1 ? 'asc' : 'desc',
  }
  const filterKey = JSON.stringify(filters)
  const page = pageState.key === filterKey ? pageState.n : 0
  const setPage = (fn: (p: number) => number) => setPageState({ key: filterKey, n: fn(page) })

  const list = useApiQuery<ProfileList>(withQuery('/api/admin/profiles', { ...filters, limit: PAGE, offset: page * PAGE }))
  const stats = useApiQuery<ProfileStats>('/api/admin/profiles/stats')

  const rows = list.data?.rows ?? []
  const total = list.data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE))
  const noCustomersAtAll = !!stats.data && stats.data.total === 0 && !filtersActive

  const reset = () => { setQ(''); setCity(ALL); setLifecycle(ALL); setGender(ALL); setLanguage(ALL); setOptin(ALL); setSegment(ALL); setBuyer(ALL) }
  const toggleSort = (key: SortKey) => setSort((s) => (s.key === key ? { key, dir: (s.dir * -1) as 1 | -1 } : { key, dir: key === 'name' ? 1 : -1 }))
  const sortIcon = (k: SortKey) => (sort.key === k ? (sort.dir === 1 ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden />) : null)
  const ariaSort = (k: SortKey) => (sort.key === k ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none') as 'ascending' | 'descending' | 'none'
  const sortHead = (k: SortKey, label: string, right?: boolean) => (
    <TableHead aria-sort={ariaSort(k)} className={right ? 'text-right' : undefined}>
      <Button type="button" variant="ghost" size="sm" className={right ? '-mr-2' : '-ml-2'} onClick={() => toggleSort(k)}>{label}{sortIcon(k)}</Button>
    </TableHead>
  )

  const exportList = async () => {
    setExporting(true)
    await exportCsv('/api/admin/profiles/export', filters, 'customer_profiles.csv')
    setExporting(false)
  }

  const allOpt = (label: string, o: { value: string; label: string }[]) => [{ value: ALL, label }, ...o]

  if (noCustomersAtAll) {
    return (
      <div>
        <PageHeader title="Customer profiles" description="One profile per customer, combining online and in-store data from every source." />
        <SectionCard>
          <EmptyState icon={Users} title="No customers yet" description="Import a CSV or connect Shopify to create customer profiles." action={<Button nativeButton={false} render={<Link href="/audience/upload" />}>Upload customer data</Button>} />
        </SectionCard>
      </div>
    )
  }

  const s = stats.data
  const optedLine = s ? CHANNELS.filter((c) => c !== 'whatsapp').map((c) => `${channelMeta[c].label} ${fmtNum(s.optedIn[c])}`).join(' · ') : undefined

  return (
    <div>
      <PageHeader
        title="Customer profiles"
        description="One profile per customer, combining online and in-store data from every source."
        actions={
          <>
            <Button variant="outline" onClick={exportList} disabled={!total || exporting}><Download />{exporting ? 'Exporting…' : 'Export CSV'}</Button>
            <Button nativeButton={false} render={<Link href="/audience/upload" />}>Upload customer data</Button>
          </>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Profiles" value={s ? fmtNum(s.total) : '–'} loading={stats.loading && !s} hint="After merging duplicates" />
        <StatCard label="Have ordered" value={s ? fmtNum(s.ordered) : '–'} loading={stats.loading && !s} hint="Online or in-store" />
        <StatCard label="Opted in on WhatsApp" value={s ? fmtNum(s.optedIn.whatsapp) : '–'} loading={stats.loading && !s} hint={optedLine} />
        <StatCard label="Matching filters" value={list.data ? fmtNum(total) : '–'} loading={list.loading && !list.data} hint={filtersActive ? 'Filters applied' : 'No filters'} />
      </div>
      {stats.error && !s && <p role="alert" className="mb-4 text-sm text-destructive">Could not load the totals: {stats.error}</p>}

      <SectionCard
        flush
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
            <span className="tabular-nums">{total ? `${fmtNum(page * PAGE + 1)}–${fmtNum(Math.min(total, (page + 1) * PAGE))} of ${fmtNum(total)} customers${list.data?.capped ? ' (first matches only: narrow the search)' : ''}` : list.loading ? 'Loading…' : '0 customers'}</span>
            <nav aria-label="Pagination" className="flex items-center gap-2">
              <Button variant="outline" size="sm" disabled={page === 0 || list.loading} onClick={() => setPage((p) => p - 1)}>Previous</Button>
              <span className="tabular-nums">Page {fmtNum(page + 1)} of {fmtNum(pages)}</span>
              <Button variant="outline" size="sm" disabled={page >= pages - 1 || list.loading} onClick={() => setPage((p) => p + 1)}>Next</Button>
            </nav>
          </div>
        }
      >
        <div className="px-4">
          <FilterBar className="mb-0 pb-3">
            <InputGroup className="w-full sm:w-80">
              <InputGroupAddon><Search /></InputGroupAddon>
              <InputGroupInput aria-label="Search customers" placeholder="Search name, phone or email" value={q} onChange={(e) => setQ(e.target.value)} />
            </InputGroup>
            <SimpleSelect aria-label="Filter by city" className="w-36" value={city} onChange={setCity} options={allOpt('All cities', CITIES.map((c) => ({ value: c, label: c })))} />
            <SimpleSelect aria-label="Filter by lifecycle" className="w-36" value={lifecycle} onChange={setLifecycle} options={allOpt('Any lifecycle', [['new', 'New'], ['active', 'Active'], ['at-risk', 'At risk'], ['lapsed', 'Lapsed']].map(([c, l]) => ({ value: c, label: l })))} />
            <SimpleSelect aria-label="Filter by gender" className="w-32" value={gender} onChange={setGender} options={allOpt('Any gender', [{ value: 'female', label: 'Female' }, { value: 'male', label: 'Male' }])} />
            <SimpleSelect aria-label="Filter by language" className="w-36" value={language} onChange={setLanguage} options={allOpt('Any language', [{ value: 'English', label: 'English' }, { value: 'Urdu', label: 'Urdu' }])} />
            <SimpleSelect aria-label="Filter by consent" className="w-40" value={optin} onChange={setOptin} options={allOpt('Any consent', CHANNELS.map((c) => ({ value: c, label: `Opted in: ${channelMeta[c].label}` })))} />
            <SimpleSelect aria-label="Filter by segment" className="w-44" value={segment} onChange={setSegment} options={allOpt('Any segment', defs.map((d) => ({ value: d.id, label: d.name })))} />
            <SimpleSelect aria-label="Filter by order history" className="w-36" value={buyer} onChange={setBuyer} options={allOpt('Buyers & non-buyers', [{ value: 'bought', label: 'Has ordered' }, { value: 'never', label: 'Never ordered' }])} />
            {filtersActive && <Button variant="ghost" size="sm" onClick={reset}><X />Reset filters</Button>}
          </FilterBar>
        </div>

        {list.error && !list.data ? (
          <ErrorState title="Could not load customers" description={list.error} onRetry={list.reload} />
        ) : list.loading && !list.data ? (
          <TableSkeleton rows={8} columns={8} />
        ) : (
          <div className={list.loading ? 'opacity-60 transition-opacity' : undefined} aria-busy={list.loading}>
            {list.error && <p role="alert" className="px-4 pb-2 text-sm text-destructive">Could not refresh: {list.error} <Button variant="link" size="sm" className="h-auto p-0" onClick={list.reload}>Try again</Button></p>}
            <Table stickyHeader maxHeightClassName="max-h-[calc(100vh-24rem)]">
              <TableHeader>
                <TableRow>
                  {sortHead('name', 'Customer')}
                  <TableHead>Phone</TableHead>
                  <TableHead>City</TableHead>
                  {sortHead('totalOrders', 'Orders', true)}
                  {sortHead('totalSpent', 'Spent', true)}
                  {sortHead('lastOrder', 'Last order')}
                  <TableHead>Lifecycle</TableHead>
                  <TableHead>Opted in</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 && (
                  <TableRow><TableCell colSpan={8}><EmptyState icon={Users} title="No customers match" description={filtersActive ? 'No customer matches the current search and filters.' : 'There are no customer profiles yet.'} action={filtersActive ? <Button variant="outline" onClick={reset}>Reset filters</Button> : <Button nativeButton={false} render={<Link href="/audience/upload" />}>Upload customer data</Button>} /></TableCell></TableRow>
                )}
                {rows.map((c) => <ProfileRowView key={c.id} c={c} />)}
              </TableBody>
            </Table>
          </div>
        )}
      </SectionCard>
    </div>
  )
}

function ProfileRowView({ c }: { c: ProfileRow }) {
  return (
    <TableRow>
      <TableCell>
        <Link href={`/audience/profiles/${c.id}`} className="font-medium hover:underline"><Txt>{profileName(c)}</Txt></Link>
        <p className="text-xs text-muted-foreground">{c.email ?? 'No email'}</p>
      </TableCell>
      <TableCell className="tabular-nums">{c.phone ?? '—'}</TableCell>
      <TableCell>{c.city ?? '—'}</TableCell>
      <TableCell className="text-right tabular-nums">{c.totalOrders}</TableCell>
      <TableCell className="text-right tabular-nums">{fmtRs(c.totalSpent)}</TableCell>
      <TableCell className="text-muted-foreground tabular-nums">{fmtDate(c.lastOrderAt)}</TableCell>
      <TableCell><Badge variant={lifecycleVariant(c.lifecycle)} className="capitalize">{c.lifecycle.replace('-', ' ')}</Badge></TableCell>
      <TableCell>
        <div className="flex gap-1.5">
          {CHANNELS.map((ch) => {
            const Icon = channelMeta[ch].icon
            const on = c.consent[ch]
            return (
              <Tooltip key={ch}>
                <TooltipTrigger render={<span tabIndex={0} role="img" aria-label={`${channelMeta[ch].label}: ${on ? 'opted in' : 'not opted in'}`} className={`rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 ${on ? 'text-foreground' : 'text-muted-foreground/40'}`} />}><Icon className="size-4" /></TooltipTrigger>
                <TooltipContent>{channelMeta[ch].label}: {on ? 'opted in' : 'not opted in'}</TooltipContent>
              </Tooltip>
            )
          })}
        </div>
      </TableCell>
    </TableRow>
  )
}
