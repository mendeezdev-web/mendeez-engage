"use client"

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Check, Download, KeyRound, Minus, Plus, Trash2 } from 'lucide-react'
import { EmptyState } from '@/components/app/empty-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { users } from '@/lib/auth/users'
import type { DemoUser } from '@/lib/auth/users'
import { CodeBlock, FieldRow, SettingCard } from './shared'

export const roles = ['Admin', 'Marketing manager', 'Marketing executive', 'Support agent', 'Viewer'] as const
export type Role = (typeof roles)[number]

const roleDescriptions: Record<Role, string> = {
  Admin: 'Everything, including channel setup, users, billing and data export',
  'Marketing manager': 'Create and send campaigns and journeys, approve large sends, see all reports',
  'Marketing executive': 'Create campaigns and journeys as drafts, see reports',
  'Support agent': 'Use the shared inbox, view customer profiles, no sending to segments',
  Viewer: 'Reports only',
}

// true = allowed, 'draft' = drafts only
const permissions: { action: string; access: Record<Role, boolean | 'draft'> }[] = [
  { action: 'View reports', access: { Admin: true, 'Marketing manager': true, 'Marketing executive': true, 'Support agent': false, Viewer: true } },
  { action: 'Use shared inbox', access: { Admin: true, 'Marketing manager': true, 'Marketing executive': false, 'Support agent': true, Viewer: false } },
  { action: 'View customer profiles', access: { Admin: true, 'Marketing manager': true, 'Marketing executive': true, 'Support agent': true, Viewer: false } },
  { action: 'Create segments', access: { Admin: true, 'Marketing manager': true, 'Marketing executive': true, 'Support agent': false, Viewer: false } },
  { action: 'Create campaigns and journeys', access: { Admin: true, 'Marketing manager': true, 'Marketing executive': 'draft', 'Support agent': false, Viewer: false } },
  { action: 'Send and publish campaigns', access: { Admin: true, 'Marketing manager': true, 'Marketing executive': false, 'Support agent': false, Viewer: false } },
  { action: 'Approve large sends', access: { Admin: true, 'Marketing manager': true, 'Marketing executive': false, 'Support agent': false, Viewer: false } },
  { action: 'Upload customer data', access: { Admin: true, 'Marketing manager': true, 'Marketing executive': false, 'Support agent': false, Viewer: false } },
  { action: 'Export data', access: { Admin: true, 'Marketing manager': false, 'Marketing executive': false, 'Support agent': false, Viewer: false } },
  { action: 'Channel and store setup', access: { Admin: true, 'Marketing manager': false, 'Marketing executive': false, 'Support agent': false, Viewer: false } },
  { action: 'Manage users and billing', access: { Admin: true, 'Marketing manager': false, 'Marketing executive': false, 'Support agent': false, Viewer: false } },
]

interface Member { id: string; name: string; email: string; role: Role }

// Real login accounts (never the credentials).
const roleLabel: Record<DemoUser['role'], Role> = { admin: 'Admin', manager: 'Marketing manager', executive: 'Marketing executive', support: 'Support agent', viewer: 'Viewer' }
const members: Member[] = users.map((u) => ({ id: u.id, name: u.name, email: u.email, role: roleLabel[u.role] }))

type LogEntry = { id: string; user: string; at: string; action: string; kind: string }
const activity: LogEntry[] = []

function Perm({ v }: { v: boolean | 'draft' }) {
  if (v === true) return <Check className="mx-auto size-4 text-success" aria-label="Allowed" />
  if (v === 'draft') return <Badge variant="outline" className="mx-auto">Drafts</Badge>
  return <Minus className="mx-auto size-4 text-muted-foreground" aria-label="Not allowed" />
}

export function TeamSection() {
  const [filter, setFilter] = useState('all')

  const log = filter === 'all' ? activity : activity.filter((a) => a.kind === filter)

  return (
    <div className="space-y-6">
      <SettingCard title="Users" description="The accounts that can sign in. Roles are fixed per account for now; user management arrives with Supabase Auth.">
        <Table>
          <TableHeader><TableRow><TableHead>User</TableHead><TableHead>Email</TableHead><TableHead>Role</TableHead></TableRow></TableHeader>
          <TableBody>
            {members.map((m) => (
              <TableRow key={m.id}>
                <TableCell className="font-medium">{m.name}</TableCell>
                <TableCell className="text-muted-foreground">{m.email}</TableCell>
                <TableCell><Badge variant="secondary">{m.role}</Badge></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </SettingCard>

      <SettingCard title="Roles and permissions" description="Five roles. Each user's role decides what they can open and do.">
        <dl className="divide-y border-y">
          {roles.map((r) => (
            <div key={r} className="grid gap-x-4 gap-y-0.5 py-2.5 sm:grid-cols-[180px_1fr]">
              <dt className="text-sm font-medium">{r}</dt>
              <dd className="text-sm text-muted-foreground">{roleDescriptions[r]}</dd>
            </div>
          ))}
        </dl>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Permission</TableHead>
              {roles.map((r) => <TableHead key={r} className="text-center">{r}</TableHead>)}
            </TableRow>
          </TableHeader>
          <TableBody>
            {permissions.map((p) => (
              <TableRow key={p.action}>
                <TableCell className="font-medium">{p.action}</TableCell>
                {roles.map((r) => <TableCell key={r}><Perm v={p.access[r]} /></TableCell>)}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </SettingCard>

      <SettingCard title="Activity log" description="Every send, edit, export and delete, with user and time. AI-generated drafts are marked with the prompt that created them."
        action={<Button size="sm" variant="outline" disabled={activity.length === 0} onClick={() => toast.success('Activity log exported')}><Download /> Export</Button>}>
        <Tabs value={filter} onValueChange={(v) => setFilter(String(v))}>
          <TabsList>
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="send">Sends</TabsTrigger>
            <TabsTrigger value="edit">Edits</TabsTrigger>
            <TabsTrigger value="export">Exports</TabsTrigger>
            <TabsTrigger value="delete">Deletes</TabsTrigger>
            <TabsTrigger value="ai">AI drafts</TabsTrigger>
          </TabsList>
          <TabsContent value={filter}>
            <Table>
              <TableHeader><TableRow><TableHead>User</TableHead><TableHead>Time</TableHead><TableHead>Action</TableHead></TableRow></TableHeader>
              <TableBody>
                {log.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell className="font-medium">{a.user}</TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">{a.at}</TableCell>
                    <TableCell className="whitespace-normal">{a.kind === 'ai' && <Badge variant="secondary" className="mr-2">AI-generated</Badge>}{a.action}</TableCell>
                  </TableRow>
                ))}
                {log.length === 0 && <TableRow className="hover:bg-transparent"><TableCell colSpan={3}><EmptyState title="No activity logged yet" description="Sends, edits, exports and deletes are recorded here with the user and time once the backend is connected." /></TableCell></TableRow>}
              </TableBody>
            </Table>
          </TabsContent>
        </Tabs>
      </SettingCard>

    </div>
  )
}

interface ApiKey { id: string; name: string; prefix: string; scopes: string[]; created: string; lastUsed: string }
interface Hook { id: string; url: string; events: string[]; active: boolean; lastStatus: string }

const day = (iso?: string | null) => (iso && !Number.isNaN(Date.parse(iso)) ? iso.slice(0, 10) : 'Never')
interface KeyDto { id: string; name: string; key_prefix: string; scopes: string[]; created_at: string; last_used_at: string | null; revoked_at: string | null }
interface HookDto { id: string; url: string; events: string[]; active: boolean; last_delivery?: { status: string } | null }
const toKey = (k: KeyDto): ApiKey => ({ id: k.id, name: k.name, prefix: k.key_prefix, scopes: k.scopes, created: day(k.created_at), lastUsed: day(k.last_used_at) })
const toHook = (h: HookDto): Hook => ({ id: h.id, url: h.url, events: h.events, active: h.active, lastStatus: h.last_delivery?.status ?? 'Never called' })

const hookEvents = ['message.replied', 'message.delivered', 'message.failed', 'order.confirmation.answered', 'profile.updated', 'unsubscribed']
const scopes = ['events:write', 'profiles:write', 'profiles:read', 'segments:read']

export function ApiSection() {
  const [keys, setKeys] = useState<ApiKey[]>([])
  const [hooks, setHooks] = useState<Hook[]>([])
  const [keyOpen, setKeyOpen] = useState(false)
  const [keyName, setKeyName] = useState('')
  const [keyScopes, setKeyScopes] = useState<string[]>(['events:write'])
  const [keyErr, setKeyErr] = useState<string>()
  const [hookOpen, setHookOpen] = useState(false)
  const [hookUrl, setHookUrl] = useState('')
  const [hookSel, setHookSel] = useState<string[]>(['message.replied'])
  const [hookErr, setHookErr] = useState<string>()

  const mask = (prefix: string) => `${prefix}${'•'.repeat(14)}`

  // Real keys and webhooks come from the backend; until it is connected the lists stay empty.
  useEffect(() => {
    void fetch('/api/admin/api-keys').then((r) => (r.ok ? r.json() : null)).then((d: { keys?: KeyDto[] } | null) => { if (d?.keys) setKeys(d.keys.filter((k) => !k.revoked_at).map(toKey)) }).catch(() => {})
    void fetch('/api/admin/webhooks').then((r) => (r.ok ? r.json() : null)).then((d: { webhooks?: HookDto[] } | null) => { if (d?.webhooks) setHooks(d.webhooks.map(toHook)) }).catch(() => {})
  }, [])
  const toggle = (arr: string[], v: string) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v])

  async function createKey() {
    if (!keyName.trim()) { setKeyErr('Name should not be empty'); return }
    if (!keyScopes.length) { setKeyErr('Pick at least one scope'); return }
    try {
      const r = await fetch('/api/admin/api-keys', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: keyName.trim(), scopes: keyScopes }) })
      const d = (await r.json().catch(() => null)) as (KeyDto & { key?: string; error?: string }) | null
      if (!r.ok || !d?.key) { toast.error(d?.error ?? 'Could not create the key. Check that the backend is connected.'); return }
      setKeys((l) => [toKey(d), ...l])
      setKeyOpen(false); setKeyName(''); setKeyScopes(['events:write']); setKeyErr(undefined)
      void navigator.clipboard?.writeText(d.key)
      toast.success('API key created and copied. It is shown in full only now, so store it safely.')
    } catch { toast.error('Could not reach the server.') }
  }

  async function revokeKey(k: ApiKey) {
    const r = await fetch(`/api/admin/api-keys/${k.id}`, { method: 'DELETE' }).catch(() => null)
    if (!r?.ok) { toast.error('Could not revoke the key.'); return }
    setKeys((l) => l.filter((x) => x.id !== k.id)); toast('Key revoked (logged)')
  }

  async function createHook() {
    if (!/^https:\/\/[^\s/]+\.[^\s]+$/.test(hookUrl)) { setHookErr('Enter a valid https:// URL'); return }
    if (!hookSel.length) { setHookErr('Pick at least one event'); return }
    try {
      const r = await fetch('/api/admin/webhooks', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: hookUrl, events: hookSel, active: true }) })
      const d = (await r.json().catch(() => null)) as (HookDto & { secret?: string; error?: string }) | null
      if (!r.ok || !d?.id) { toast.error(d?.error ?? 'Could not add the webhook. Check that the backend is connected.'); return }
      setHooks((l) => [toHook(d), ...l])
      setHookOpen(false); setHookUrl(''); setHookSel(['message.replied']); setHookErr(undefined)
      toast.success('Webhook added. The signing secret is shown only once on creation.')
    } catch { toast.error('Could not reach the server.') }
  }

  async function deleteHook(h: Hook) {
    const r = await fetch(`/api/admin/webhooks/${h.id}`, { method: 'DELETE' }).catch(() => null)
    if (!r?.ok) { toast.error('Could not delete the webhook.'); return }
    setHooks((l) => l.filter((x) => x.id !== h.id)); toast('Webhook deleted (logged)')
  }

  return (
    <div className="space-y-6">
      <SettingCard title="API keys" description="Used to add events and update profiles from other systems. Keys are used on the server only." action={<Button size="sm" onClick={() => setKeyOpen(true)}><KeyRound /> Create key</Button>}>
        <Table>
          <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Key</TableHead><TableHead>Scopes</TableHead><TableHead>Created</TableHead><TableHead>Last used</TableHead><TableHead className="w-32"><span className="sr-only">Actions</span></TableHead></TableRow></TableHeader>
          <TableBody>
            {keys.map((k) => (
              <TableRow key={k.id}>
                <TableCell className="font-medium">{k.name}</TableCell>
                <TableCell className="font-mono text-xs">{mask(k.prefix)}</TableCell>
                <TableCell><div className="flex flex-wrap gap-1">{k.scopes.map((s) => <Badge key={s} variant="outline">{s}</Badge>)}</div></TableCell>
                <TableCell className="tabular-nums">{k.created}</TableCell>
                <TableCell className="text-muted-foreground">{k.lastUsed}</TableCell>
                <TableCell>
                  <div className="flex">
                    <Button variant="ghost" size="icon-sm" aria-label={`Revoke key ${k.name}`} onClick={() => void revokeKey(k)}><Trash2 /></Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
            {keys.length === 0 && <TableRow className="hover:bg-transparent"><TableCell colSpan={6}><EmptyState title="No API keys yet" description="Create a key so another system can send events and update profiles." action={<Button onClick={() => setKeyOpen(true)}><KeyRound /> Create key</Button>} /></TableCell></TableRow>}
          </TableBody>
        </Table>
        <CodeBlock>{`POST https://api.mendeez.com/v1/events
Authorization: Bearer mdz_live_...
{ "event": "Chatbot Lead Captured", "phone": "+92 3xx xxxxxxx", "properties": { "intent": "order_status" } }`}</CodeBlock>
      </SettingCard>

      <SettingCard title="Outgoing webhooks" description="Let other systems, such as the OMS, react to replies and events." action={<Button size="sm" onClick={() => setHookOpen(true)}><Plus /> Add webhook</Button>}>
        <Table>
          <TableHeader><TableRow><TableHead>Endpoint</TableHead><TableHead>Events</TableHead><TableHead>Last delivery</TableHead><TableHead>Active</TableHead><TableHead className="w-32"><span className="sr-only">Actions</span></TableHead></TableRow></TableHeader>
          <TableBody>
            {hooks.map((h) => (
              <TableRow key={h.id}>
                <TableCell className="font-mono text-xs">{h.url}</TableCell>
                <TableCell><div className="flex flex-wrap gap-1">{h.events.map((e) => <Badge key={e} variant="outline">{e}</Badge>)}</div></TableCell>
                <TableCell className="text-muted-foreground">{h.lastStatus}</TableCell>
                <TableCell><Switch size="sm" aria-label={`Active: ${h.url}`} checked={h.active} onCheckedChange={(c) => setHooks((l) => l.map((x) => (x.id === h.id ? { ...x, active: c } : x)))} /></TableCell>
                <TableCell>
                  <div className="flex">
                    <Button variant="ghost" size="sm" aria-label={`Send test event to ${h.url}`} onClick={() => toast.info('Test deliveries run from the server once the backend is connected')}>Send test</Button>
                    <Button variant="ghost" size="icon-sm" aria-label={`Delete webhook ${h.url}`} onClick={() => void deleteHook(h)}><Trash2 /></Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
            {hooks.length === 0 && <TableRow className="hover:bg-transparent"><TableCell colSpan={5}><EmptyState title="No webhooks yet" description="Add an endpoint so your OMS can react to replies and events." action={<Button onClick={() => setHookOpen(true)}><Plus /> Add webhook</Button>} /></TableCell></TableRow>}
          </TableBody>
        </Table>
        <p className="text-xs text-muted-foreground">Requests are signed with an HMAC header. Failed deliveries are retried with backoff and then logged.</p>
      </SettingCard>

      <Dialog open={keyOpen} onOpenChange={(o) => { setKeyOpen(o); if (!o) setKeyErr(undefined) }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Create API key</DialogTitle><DialogDescription>Give each integration its own key so it can be revoked on its own.</DialogDescription></DialogHeader>
          <FieldRow label="Name" htmlFor="key-name" error={keyErr}><Input id="key-name" value={keyName} onChange={(e) => { setKeyName(e.target.value); setKeyErr(undefined) }} aria-invalid={!!keyErr} /></FieldRow>
          <FieldRow label="Scopes">
            <div className="space-y-2">
              {scopes.map((s) => (
                <label key={s} className="flex items-center gap-2 text-sm"><Checkbox aria-label={s} checked={keyScopes.includes(s)} onCheckedChange={() => setKeyScopes((x) => toggle(x, s))} /> <span className="font-mono text-xs">{s}</span></label>
              ))}
            </div>
          </FieldRow>
          <DialogFooter><Button variant="ghost" onClick={() => setKeyOpen(false)}>Cancel</Button><Button onClick={() => void createKey()}>Create key</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={hookOpen} onOpenChange={(o) => { setHookOpen(o); if (!o) setHookErr(undefined) }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Add webhook</DialogTitle><DialogDescription>We will POST a signed JSON payload to this URL.</DialogDescription></DialogHeader>
          <FieldRow label="Endpoint URL" htmlFor="hook-url" error={hookErr}><Input id="hook-url" placeholder="https://" value={hookUrl} onChange={(e) => { setHookUrl(e.target.value); setHookErr(undefined) }} aria-invalid={!!hookErr} /></FieldRow>
          <FieldRow label="Events">
            <div className="space-y-2">
              {hookEvents.map((s) => (
                <label key={s} className="flex items-center gap-2 text-sm"><Checkbox aria-label={s} checked={hookSel.includes(s)} onCheckedChange={() => setHookSel((x) => toggle(x, s))} /> <span className="font-mono text-xs">{s}</span></label>
              ))}
            </div>
          </FieldRow>
          <DialogFooter><Button variant="ghost" onClick={() => setHookOpen(false)}>Cancel</Button><Button onClick={() => void createHook()}>Add webhook</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
