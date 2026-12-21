"use client"

import { useDeferredValue, useMemo, useState } from 'react'
import Link from 'next/link'
import { ArrowDown, ArrowUp, Download, Search, Users, X } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/app/page-header'
import { FilterBar } from '@/components/app/filter-bar'
import { SectionCard } from '@/components/app/section-card'
import { channelMeta } from '@/components/app/channel'
import { EmptyState } from '@/components/app/empty-state'
import { StatCard } from '@/components/app/stat-card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { fmtNum, fmtRs } from '@/lib/format'
import type { Channel } from '@/data/types'
import { CITIES, fmtDate, getPool, phoneDigits } from './pool'
import type { Profile } from './pool'
import { computeAudience } from './rules'
import { logExport, useMerges, useSegmentDefs } from './store'
import { downloadCsv } from '@/lib/csv'
import { PROFILE_HEAD, profileRow } from './parts'
import { SimpleSelect } from '@/components/app/simple-select'

const PAGE = 25
const ALL = 'all'
type SortKey = 'name' | 'totalOrders' | 'totalSpent' | 'lastOrder'

export const lifecycleVariant = (l: string) => (l === 'active' ? 'success' : l === 'new' ? 'info' : l === 'at-risk' ? 'warning' : 'outline') as 'success' | 'info' | 'warning' | 'outline'

export default function ProfilesPage() {
  const defs = useSegmentDefs()
  useMerges()
  const [q, setQ] = useState('')
  const dq = useDeferredValue(q)
  const [city, setCity] = useState(ALL)
  const [lifecycle, setLifecycle] = useState(ALL)
  const [gender, setGender] = useState(ALL)
  const [language, setLanguage] = useState(ALL)
  const [optin, setOptin] = useState(ALL)
  const [segment, setSegment] = useState(ALL)
  const [buyer, setBuyer] = useState(ALL)
  const [pageState, setPageState] = useState({ key: '', n: 0 })
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'totalSpent', dir: -1 })

  const pool = getPool()
  const filtersActive = [city, lifecycle, gender, language, optin, segment, buyer].some((f) => f !== ALL) || q !== ''

  const result = useMemo(() => {
    const qq = dq.trim().toLowerCase()
    const qd = qq.replace(/\D/g, '')
    const qdLocal = qd.replace(/^0+/, '')
    const segIds = segment !== ALL ? new Set(computeAudience(defs.find((d) => d.id === segment)?.rules ?? []).ids) : null
    const list = pool.filter((c) => {
      if (c.mergedInto) return false
      if (city !== ALL && c.city !== city) return false
      if (lifecycle !== ALL && c.lifecycle !== lifecycle) return false
      if (gender !== ALL && c.gender !== gender) return false
      if (language !== ALL && c.language !== language) return false
      if (optin !== ALL && !c.consent[optin as Channel]?.optedIn) return false
      if (buyer === 'bought' && c.totalOrders === 0) return false
      if (buyer === 'never' && c.totalOrders > 0) return false
      if (segIds && !segIds.has(c.idx)) return false
      if (qq) {
        const hit = c.name.toLowerCase().includes(qq) || (c.email ?? '').toLowerCase().includes(qq) || (qd.length >= 3 && phoneDigits(c.phone).includes(qdLocal || qd))
        if (!hit) return false
      }
      return true
    })
    const { key, dir } = sort
    list.sort((a, b) => {
      const av = key === 'name' ? a.name : key === 'lastOrder' ? a.lastOrder ?? '' : a[key]
      const bv = key === 'name' ? b.name : key === 'lastOrder' ? b.lastOrder ?? '' : b[key]
      return (av < bv ? -1 : av > bv ? 1 : 0) * dir
    })
    return list
  }, [pool, dq, city, lifecycle, gender, language, optin, segment, buyer, sort, defs])

  const filterKey = [dq, city, lifecycle, gender, language, optin, segment, buyer, sort.key, sort.dir].join('|')
  const page = pageState.key === filterKey ? pageState.n : 0
  const setPage = (fn: (p: number) => number) => setPageState({ key: filterKey, n: fn(page) })

  const pages = Math.max(1, Math.ceil(result.length / PAGE))
  const rows = result.slice(page * PAGE, page * PAGE + PAGE)
  const active = pool.filter((c) => !c.mergedInto)
  const reachable = active.filter((c) => c.consent.whatsapp.optedIn || c.consent.sms.optedIn || c.consent.email.optedIn).length

  const reset = () => { setQ(''); setCity(ALL); setLifecycle(ALL); setGender(ALL); setLanguage(ALL); setOptin(ALL); setSegment(ALL); setBuyer(ALL) }
  const toggleSort = (key: SortKey) => setSort((s) => (s.key === key ? { key, dir: (s.dir * -1) as 1 | -1 } : { key, dir: key === 'name' ? 1 : -1 }))
  const sortIcon = (k: SortKey) => (sort.key === k ? (sort.dir === 1 ? <ArrowUp className="size-3" aria-hidden /> : <ArrowDown className="size-3" aria-hidden />) : null)
  const ariaSort = (k: SortKey) => (sort.key === k ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none') as 'ascending' | 'descending' | 'none'
  const sortHead = (k: SortKey, label: string, right?: boolean) => (
    <TableHead aria-sort={ariaSort(k)} className={right ? 'text-right' : undefined}>
      <Button type="button" variant="ghost" size="sm" className={right ? '-mr-2' : '-ml-2'} onClick={() => toggleSort(k)}>{label}{sortIcon(k)}</Button>
    </TableHead>
  )

  const exportList = () => {
    downloadCsv('customer_profiles.csv', [PROFILE_HEAD, ...result.map(profileRow)])
    logExport('Customer profiles (filtered list)', result.length)
    toast.success(`Exported ${fmtNum(result.length)} profiles`, { description: 'The export has been logged.' })
  }

  const allOpt = (label: string, o: { value: string; label: string }[]) => [{ value: ALL, label }, ...o]

  if (active.length === 0) {
    return (
      <div>
        <PageHeader title="Customer profiles" description="One profile per customer, combining online and in-store data from every source." />
        <SectionCard>
          <EmptyState icon={Users} title="No customers yet" description="Import a CSV or connect Shopify to create customer profiles." action={<Button nativeButton={false} render={<Link href="/audience/upload" />}>Upload customer data</Button>} />
        </SectionCard>
      </div>
    )
  }

  return (
    <div>
      <PageHeader
        title="Customer profiles"
        description="One profile per customer, combining online and in-store data from every source."
        actions={
          <>
            <Button variant="outline" onClick={exportList} disabled={!result.length}><Download />Export CSV</Button>
            <Button nativeButton={false} render={<Link href="/audience/upload" />}>Upload customer data</Button>
          </>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Profiles" value={fmtNum(active.length)} hint="After merging duplicates" />
        <StatCard label="Have ordered" value={fmtNum(active.filter((c) => c.totalOrders > 0).length)} hint="Online or in-store" />
        <StatCard label="Reachable (any channel)" value={fmtNum(reachable)} hint="Opted in on WhatsApp, SMS or email" />
        <StatCard label="Matching filters" value={fmtNum(result.length)} hint={filtersActive ? 'Filters applied' : 'No filters'} />
      </div>

      <SectionCard
        flush
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
            <span className="tabular-nums">{result.length ? `${fmtNum(page * PAGE + 1)}–${fmtNum(Math.min(result.length, (page + 1) * PAGE))} of ${fmtNum(result.length)} customers` : '0 customers'}</span>
            <nav aria-label="Pagination" className="flex items-center gap-2">
              <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Previous</Button>
              <span className="tabular-nums">Page {fmtNum(page + 1)} of {fmtNum(pages)}</span>
              <Button variant="outline" size="sm" disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)}>Next</Button>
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
            <SimpleSelect aria-label="Filter by consent" className="w-40" value={optin} onChange={setOptin} options={allOpt('Any consent', (['whatsapp', 'sms', 'email', 'push'] as Channel[]).map((c) => ({ value: c, label: `Opted in: ${channelMeta[c].label}` })))} />
            <SimpleSelect aria-label="Filter by segment" className="w-44" value={segment} onChange={setSegment} options={allOpt('Any segment', defs.map((d) => ({ value: d.id, label: d.name })))} />
            <SimpleSelect aria-label="Filter by order history" className="w-36" value={buyer} onChange={setBuyer} options={allOpt('Buyers & non-buyers', [{ value: 'bought', label: 'Has ordered' }, { value: 'never', label: 'Never ordered' }])} />
            {filtersActive && <Button variant="ghost" size="sm" onClick={reset}><X />Reset filters</Button>}
          </FilterBar>
        </div>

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
              {rows.map((c) => <ProfileRow key={c.id} c={c} />)}
            </TableBody>
          </Table>
      </SectionCard>
    </div>
  )
}

function ProfileRow({ c }: { c: Profile }) {
  return (
    <TableRow>
      <TableCell>
        <Link href={`/audience/profiles/${c.id}`} className="font-medium hover:underline">{c.name}</Link>
        <p className="text-xs text-muted-foreground">{c.email ?? 'No email'}</p>
      </TableCell>
      <TableCell className="tabular-nums">{c.phone}</TableCell>
      <TableCell>{c.city}</TableCell>
      <TableCell className="text-right tabular-nums">{c.totalOrders}</TableCell>
      <TableCell className="text-right tabular-nums">{fmtRs(c.totalSpent)}</TableCell>
      <TableCell className="text-muted-foreground tabular-nums">{fmtDate(c.lastOrder)}</TableCell>
      <TableCell><Badge variant={lifecycleVariant(c.lifecycle)} className="capitalize">{c.lifecycle.replace('-', ' ')}</Badge></TableCell>
      <TableCell>
        <div className="flex gap-1.5">
          {(['whatsapp', 'sms', 'email', 'push'] as Channel[]).map((ch) => {
            const Icon = channelMeta[ch].icon
            const on = c.consent[ch].optedIn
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
