"use client"

import { useState } from 'react'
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
import { CodeBlock, FieldRow, SettingCard, ToggleRow } from './shared'
import { SimpleSelect } from '@/components/app/simple-select'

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

interface Member { id: string; name: string; email: string; role: Role; twoFA: boolean; lastActive: string; status: 'active' | 'invited' }

const activity = [
  { id: 'a1', user: 'Sameer', at: '2026-12-20 09:41', action: 'Published campaign "White Friday Early Access"', kind: 'send' },
  { id: 'a2', user: 'Hira', at: '2026-12-20 09:12', action: 'Created draft campaign "Eid Collection Teaser" (AI-generated, prompt: "push teaser for VIP about Eid collection")', kind: 'ai' },
  { id: 'a3', user: 'Sameer', at: '2026-12-19 17:30', action: 'Exported segment "VIP" to CSV (3,730 rows)', kind: 'export' },
  { id: 'a4', user: 'Hira', at: '2026-12-19 15:02', action: 'Edited journey "Abandoned cart" (unpublished changes)', kind: 'edit' },
  { id: 'a5', user: 'Zain', at: '2026-12-19 11:20', action: 'Closed 14 conversations in the inbox', kind: 'edit' },
  { id: 'a6', user: 'Sameer', at: '2026-12-18 18:05', action: 'Changed frequency cap to 3 per week, 1 per day', kind: 'edit' },
  { id: 'a7', user: 'Hira', at: '2026-12-18 10:44', action: 'Deleted segment "Test audience"', kind: 'delete' },
  { id: 'a8', user: 'Sameer', at: '2026-12-17 16:10', action: 'Uploaded customer CSV "outlet-lahore-dec.csv" (2,140 rows)', kind: 'edit' },
  { id: 'a9', user: 'Sameer', at: '2026-12-16 09:00', action: 'Invited Zain as Support agent', kind: 'edit' },
]

function Perm({ v }: { v: boolean | 'draft' }) {
  if (v === true) return <Check className="mx-auto size-4 text-success" aria-label="Allowed" />
  if (v === 'draft') return <Badge variant="outline" className="mx-auto">Drafts</Badge>
  return <Minus className="mx-auto size-4 text-muted-foreground" aria-label="Not allowed" />
}

export function TeamSection() {
  const [members, setMembers] = useState<Member[]>([
    { id: 'u1', name: 'Sameer Malik', email: 'sameer@mendeez.com', role: 'Admin', twoFA: true, lastActive: 'Now', status: 'active' },
    { id: 'u2', name: 'Hira Anwar', email: 'hira@mendeez.com', role: 'Marketing manager', twoFA: true, lastActive: '2 hours ago', status: 'active' },
    { id: 'u3', name: 'Zain Abbas', email: 'zain@mendeez.com', role: 'Support agent', twoFA: false, lastActive: 'Yesterday', status: 'active' },
    { id: 'u4', name: 'Maryam Sheikh', email: 'maryam@mendeez.com', role: 'Marketing executive', twoFA: true, lastActive: '3 days ago', status: 'active' },
    { id: 'u5', name: 'Finance team', email: 'finance@mendeez.com', role: 'Viewer', twoFA: false, lastActive: '-', status: 'invited' },
  ])
  const [require2fa, setRequire2fa] = useState(true)
  const [open, setOpen] = useState(false)
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Role>('Marketing executive')
  const [err, setErr] = useState<string>()
  const [filter, setFilter] = useState('all')

  function invite() {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { setErr('Enter a valid email address'); return }
    if (members.some((m) => m.email === email.toLowerCase())) { setErr('This person is already on the team'); return }
    const name = email.split('@')[0].replace(/[._]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
    setMembers((m) => [...m, { id: `u${Date.now()}`, name, email: email.toLowerCase(), role, twoFA: false, lastActive: '-', status: 'invited' }])
    setOpen(false); setEmail(''); setErr(undefined)
    toast.success(`Invitation sent to ${email}`)
  }

  const admins = members.filter((m) => m.role === 'Admin').length
  function changeRole(m: Member, r: Role) {
    if (m.role === 'Admin' && r !== 'Admin' && admins <= 1) { toast.error('There must be at least one Admin'); return }
    setMembers((l) => l.map((x) => (x.id === m.id ? { ...x, role: r } : x)))
    toast.success(`${m.name} is now ${r} (logged)`)
  }

  const log = filter === 'all' ? activity : activity.filter((a) => a.kind === filter)

  return (
    <div className="space-y-6">
      <SettingCard
        title="Users"
        description="Every action is recorded in the activity log with user and time."
        action={<Button size="sm" onClick={() => setOpen(true)}><Plus /> Invite user</Button>}
      >
        <Table>
          <TableHeader><TableRow><TableHead>User</TableHead><TableHead>Role</TableHead><TableHead>2FA</TableHead><TableHead>Last active</TableHead><TableHead className="w-10"><span className="sr-only">Actions</span></TableHead></TableRow></TableHeader>
          <TableBody>
            {members.map((m) => (
              <TableRow key={m.id}>
                <TableCell>
                  <p className="font-medium">{m.name} {m.status === 'invited' && <Badge variant="warning" className="ml-1">Invited</Badge>}</p>
                  <p className="text-xs text-muted-foreground">{m.email}</p>
                </TableCell>
                <TableCell><SimpleSelect size="sm" aria-label={`Role for ${m.name}`} className="w-44" value={m.role} onChange={(v) => changeRole(m, v as Role)} options={roles.map((r) => ({ value: r, label: r }))} /></TableCell>
                <TableCell>{m.twoFA ? <Badge variant="success">On</Badge> : <Badge variant={require2fa ? 'destructive' : 'outline'}>Off</Badge>}</TableCell>
                <TableCell className="text-muted-foreground">{m.lastActive}</TableCell>
                <TableCell>
                  <Button variant="ghost" size="icon-sm" aria-label={`Remove ${m.name}`} onClick={() => {
                    if (m.role === 'Admin' && admins <= 1) { toast.error('There must be at least one Admin'); return }
                    setMembers((l) => l.filter((x) => x.id !== m.id)); toast(`${m.name} removed (logged)`)
                  }}><Trash2 /></Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </SettingCard>

      <SettingCard title="Roles and permissions" description="Five roles. Admins can change a person's role in the table above.">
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

      <SettingCard title="Two-factor authentication" description="Login supports a time-based code from an authenticator app." onSave={() => toast.success('Security settings saved')}>
        <ToggleRow title="Require 2FA for all users" description="Users without 2FA are asked to set it up at next login."><Switch checked={require2fa} onCheckedChange={setRequire2fa} /></ToggleRow>
        <p className="text-sm text-muted-foreground">{members.filter((m) => m.twoFA).length} of {members.length} users have 2FA enabled.</p>
      </SettingCard>

      <SettingCard title="Activity log" description="Every send, edit, export and delete, with user and time. AI-generated drafts are marked with the prompt that created them."
        action={<Button size="sm" variant="outline" onClick={() => toast.success('Activity log exported (logged)')}><Download /> Export</Button>}>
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
                {log.length === 0 && <TableRow className="hover:bg-transparent"><TableCell colSpan={3}><EmptyState title="No activity of this type" description="Choose All to see every logged action." action={<Button variant="outline" onClick={() => setFilter('all')}>Show all activity</Button>} /></TableCell></TableRow>}
              </TableBody>
            </Table>
          </TabsContent>
        </Tabs>
      </SettingCard>

      <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) setErr(undefined) }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Invite a user</DialogTitle>
            <DialogDescription>They will get an email with a link to set a password and enable 2FA.</DialogDescription>
          </DialogHeader>
          <FieldRow label="Email" htmlFor="inv-email" error={err}><Input id="inv-email" type="email" value={email} onChange={(e) => { setEmail(e.target.value); setErr(undefined) }} aria-invalid={!!err} /></FieldRow>
          <FieldRow label="Role" hint={roleDescriptions[role]}><SimpleSelect value={role} onChange={(v) => setRole(v as Role)} options={roles.map((r) => ({ value: r, label: r }))} /></FieldRow>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={invite}>Send invitation</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

interface ApiKey { id: string; name: string; key: string; scopes: string[]; created: string; lastUsed: string }
interface Hook { id: string; url: string; events: string[]; active: boolean; lastStatus: string }

const hookEvents = ['message.replied', 'message.delivered', 'message.failed', 'order.confirmation.answered', 'profile.updated', 'unsubscribed']
const scopes = ['events:write', 'profiles:write', 'profiles:read', 'segments:read']

export function ApiSection() {
  const [keys, setKeys] = useState<ApiKey[]>([
    { id: 'k1', name: 'Website chatbot', key: 'mdz_live_8f3a91c2d7e04b19a6c5', scopes: ['events:write', 'profiles:write'], created: '2026-09-02', lastUsed: '2 minutes ago' },
    { id: 'k2', name: 'GTECH outlets', key: 'mdz_live_51b7c0ee9a2f4d38b1a0', scopes: ['events:write'], created: '2026-10-12', lastUsed: 'Today 03:00' },
  ])
  const [hooks, setHooks] = useState<Hook[]>([
    { id: 'h1', url: 'https://oms.mendeez.com/hooks/engage', events: ['order.confirmation.answered', 'message.replied'], active: true, lastStatus: '200 OK, 12 min ago' },
  ])
  const [keyOpen, setKeyOpen] = useState(false)
  const [keyName, setKeyName] = useState('')
  const [keyScopes, setKeyScopes] = useState<string[]>(['events:write'])
  const [keyErr, setKeyErr] = useState<string>()
  const [hookOpen, setHookOpen] = useState(false)
  const [hookUrl, setHookUrl] = useState('')
  const [hookSel, setHookSel] = useState<string[]>(['message.replied'])
  const [hookErr, setHookErr] = useState<string>()

  const mask = (k: string) => `${k.slice(0, 9)}${'•'.repeat(14)}${k.slice(-4)}`
  const toggle = (arr: string[], v: string) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v])

  function createKey() {
    if (!keyName.trim()) { setKeyErr('Name should not be empty'); return }
    if (!keyScopes.length) { setKeyErr('Pick at least one scope'); return }
    const k = `mdz_live_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`
    setKeys((l) => [...l, { id: `k${Date.now()}`, name: keyName.trim(), key: k, scopes: keyScopes, created: '2026-12-20', lastUsed: 'Never' }])
    setKeyOpen(false); setKeyName(''); setKeyScopes(['events:write']); setKeyErr(undefined)
    void navigator.clipboard?.writeText(k)
    toast.success('API key created and copied. It is shown in full only now, so store it safely.')
  }

  function createHook() {
    if (!/^https:\/\/[^\s/]+\.[^\s]+$/.test(hookUrl)) { setHookErr('Enter a valid https:// URL'); return }
    if (!hookSel.length) { setHookErr('Pick at least one event'); return }
    setHooks((l) => [...l, { id: `h${Date.now()}`, url: hookUrl, events: hookSel, active: true, lastStatus: 'Never called' }])
    setHookOpen(false); setHookUrl(''); setHookSel(['message.replied']); setHookErr(undefined)
    toast.success('Webhook added')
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
                <TableCell className="font-mono text-xs">{mask(k.key)}</TableCell>
                <TableCell><div className="flex flex-wrap gap-1">{k.scopes.map((s) => <Badge key={s} variant="outline">{s}</Badge>)}</div></TableCell>
                <TableCell className="tabular-nums">{k.created}</TableCell>
                <TableCell className="text-muted-foreground">{k.lastUsed}</TableCell>
                <TableCell>
                  <div className="flex">
                    <Button variant="ghost" size="icon-sm" aria-label={`Revoke key ${k.name}`} onClick={() => { setKeys((l) => l.filter((x) => x.id !== k.id)); toast('Key revoked (logged)') }}><Trash2 /></Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
            {keys.length === 0 && <TableRow className="hover:bg-transparent"><TableCell colSpan={6}><EmptyState title="No API keys yet" description="Create a key so another system can send events and update profiles." action={<Button onClick={() => setKeyOpen(true)}><KeyRound /> Create key</Button>} /></TableCell></TableRow>}
          </TableBody>
        </Table>
        <CodeBlock>{`POST https://api.mendeez.com/v1/events
Authorization: Bearer mdz_live_...
{ "event": "Chatbot Lead Captured", "phone": "+92 300 1234567", "properties": { "intent": "order_status" } }`}</CodeBlock>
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
                    <Button variant="ghost" size="sm" aria-label={`Send test event to ${h.url}`} onClick={() => toast.success('Test event delivered: 200 OK')}>Send test</Button>
                    <Button variant="ghost" size="icon-sm" aria-label={`Delete webhook ${h.url}`} onClick={() => { setHooks((l) => l.filter((x) => x.id !== h.id)); toast('Webhook deleted (logged)') }}><Trash2 /></Button>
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
          <DialogFooter><Button variant="ghost" onClick={() => setKeyOpen(false)}>Cancel</Button><Button onClick={createKey}>Create key</Button></DialogFooter>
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
          <DialogFooter><Button variant="ghost" onClick={() => setHookOpen(false)}>Cancel</Button><Button onClick={createHook}>Add webhook</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
