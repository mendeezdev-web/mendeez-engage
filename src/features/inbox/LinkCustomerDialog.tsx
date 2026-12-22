"use client"

// "Link to existing customer": find the customer by name, phone or email and merge this Instagram / Messenger / live-chat thread into their profile.
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Link2, Search } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { api, withQuery } from '@/lib/api-client'
import { cn } from '@/lib/utils'

interface Hit { id: string; name: string | null; phone: string | null; email: string | null }

export function LinkCustomerDialog({ open, onOpenChange, threadKey, who, onLinked }: { open: boolean; onOpenChange: (o: boolean) => void; threadKey: string; who: string; onLinked: (customerId: string) => void }) {
  const [q, setQ] = useState('')
  const [debounced, setDebounced] = useState('')
  const [hits, setHits] = useState<Hit[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [picked, setPicked] = useState<Hit | null>(null)
  const [needsConfirm, setNeedsConfirm] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => { if (open) { setQ(''); setDebounced(''); setHits(null); setPicked(null); setNeedsConfirm(null) } }, [open])
  useEffect(() => { const t = setTimeout(() => setDebounced(q.trim()), 300); return () => clearTimeout(t) }, [q])
  useEffect(() => {
    if (debounced.length < 2) { setHits(null); return }
    let live = true
    setSearching(true)
    void api.get<{ customers: Hit[] }>(withQuery('/api/admin/inbox/customer-search', { q: debounced })).then((r) => {
      if (!live) return
      setSearching(false)
      if (r.ok) setHits(r.data.customers); else { setHits([]); toast.error(r.error) }
    })
    return () => { live = false }
  }, [debounced])

  async function link(confirm: boolean) {
    if (!picked) return
    setBusy(true)
    const r = await api.post<{ customerId: string }>(`/api/admin/inbox/customers/${threadKey}/link`, { targetCustomerId: picked.id, ...(confirm ? { confirm: true } : {}) })
    setBusy(false)
    if (r.ok) { toast.success(`Linked to ${picked.name || picked.phone || picked.email}. The conversations now show as one thread.`); onOpenChange(false); onLinked(r.data.customerId); return }
    if (r.status === 409) { setNeedsConfirm(r.error); return }
    toast.error(r.error)
  }

  const label = (h: Hit) => h.name || h.phone || h.email || 'Customer'
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Link {who} to an existing customer</DialogTitle>
          <DialogDescription>Search by name, phone or email. The conversation is merged into that customer&apos;s profile, so their orders and other messages appear in one thread. This is recorded in the audit log.</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search aria-hidden className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground" />
          <Input aria-label="Search customers" className="pl-8" type="search" placeholder="Name, phone or email" value={q} onChange={(e) => { setQ(e.target.value); setPicked(null); setNeedsConfirm(null) }} autoFocus />
        </div>
        <div className="max-h-56 overflow-y-auto" aria-live="polite">
          {searching ? <Skeleton className="h-10 w-full" /> : hits === null ? <p className="text-sm text-muted-foreground">Type at least 2 characters.</p> : hits.length === 0 ? <p className="text-sm text-muted-foreground">No customer found.</p> : (
            <ul className="space-y-1" role="listbox" aria-label="Matching customers">
              {hits.map((h) => (
                <li key={h.id} role="option" aria-selected={picked?.id === h.id}>
                  <button type="button" onClick={() => { setPicked(h); setNeedsConfirm(null) }} className={cn('flex w-full flex-col rounded-md border px-3 py-2 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50', picked?.id === h.id && 'border-primary bg-accent')}>
                    <span className="font-medium">{label(h)}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">{[h.phone, h.email].filter(Boolean).join(' · ') || 'No phone or email'}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {needsConfirm && (
          <Alert variant="destructive">
            <AlertTitle>Confirm the merge</AlertTitle>
            <AlertDescription>{needsConfirm}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          {needsConfirm
            ? <Button variant="destructive" disabled={busy} onClick={() => void link(true)}><Link2 /> Confirm and merge</Button>
            : <Button disabled={!picked || busy} onClick={() => void link(false)}><Link2 /> Link customer</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
