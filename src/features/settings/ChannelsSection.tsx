"use client"

import { useState } from 'react'
import { toast } from 'sonner'
import { RefreshCw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ConnectionBadge, FieldRow, SettingCard, ToggleRow } from './shared'
import { SimpleSelect } from '@/components/app/simple-select'

type DnsState = 'unchecked'

// Record templates. Status is unknown until the provider reports it, so nothing is shown as verified.
const dnsRecords: { name: string; type: string; host: string; value: string; status: DnsState }[] = [
  { name: 'SPF', type: 'TXT', host: '(your sending domain)', value: 'Provided by your email provider', status: 'unchecked' },
  { name: 'DKIM', type: 'CNAME', host: '(your sending domain)', value: 'Provided by your email provider', status: 'unchecked' },
  { name: 'DMARC', type: 'TXT', host: '_dmarc.(your sending domain)', value: 'v=DMARC1; p=none', status: 'unchecked' },
]

function DnsBadge({ status }: { status: DnsState }) {
  return <Badge variant="outline">{status === 'unchecked' ? 'Not checked' : status}</Badge>
}

export function ChannelsSection() {
  const [lowBalance, setLowBalance] = useState('')
  const [senderId, setSenderId] = useState('MENDEEZ')
  const [smsProvider, setSmsProvider] = useState('veevotech')
  const [smsKey, setSmsKey] = useState('')
  const [domain] = useState('')
  const [fromLocal, setFromLocal] = useState('hello')
  const [replyTo, setReplyTo] = useState('')
  const dns = dnsRecords
  const [emailProvider, setEmailProvider] = useState('ses')
  const [pushEnabled, setPushEnabled] = useState(false)
  const [fcmKey, setFcmKey] = useState('')
  const [phone, setPhone] = useState('')
  const [wabaId, setWabaId] = useState('')

  function testConnection(name: string) {
    toast.info(`Save your ${name} credentials first. Connection checks run on the server once they are set.`)
  }

  function verifyDns() {
    toast.info('DNS status is reported by your email provider once the domain is added.')
  }

  return (
    <div className="space-y-6">
      <SettingCard
        title="WhatsApp (Meta Cloud API)"
        description="Connect your Meta Business account and WhatsApp number. Opt-out by replying STOP is always on."
        action={<ConnectionBadge state="off">Not connected</ConnectionBadge>}
        onSave={() => toast.success('WhatsApp settings saved')}
      >
        <div className="grid gap-4 md:grid-cols-2">
          <FieldRow label="Meta Business account ID" htmlFor="waba" hint="Found in Meta Business Settings > WhatsApp accounts.">
            <Input id="waba" value={wabaId} onChange={(e) => setWabaId(e.target.value)} />
          </FieldRow>
          <FieldRow label="Phone number" htmlFor="wa-phone">
            <Input id="wa-phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </FieldRow>
          <FieldRow label="Display name" htmlFor="wa-name" hint="Approved by Meta">
            <Input id="wa-name" placeholder="Shown once Meta approves it" readOnly />
          </FieldRow>
          <FieldRow label="Access token" htmlFor="wa-token" hint="Stored on the server only. Never shown after saving.">
            <Input id="wa-token" type="password" placeholder="Paste access token" />
          </FieldRow>
        </div>
        <ToggleRow title="Fall back to SMS if WhatsApp fails" description="If a number is not on WhatsApp, send the same message by SMS automatically.">
          <Switch defaultChecked />
        </ToggleRow>
        <ToggleRow title="Alert me when quality rating or messaging limit drops" description="Sent to the bell and by email.">
          <Switch defaultChecked />
        </ToggleRow>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => testConnection('WhatsApp')}>
            Test connection
          </Button>
        </div>
      </SettingCard>

      <SettingCard
        title="SMS"
        description="Pakistan SMS aggregator with a PTA-registered sender ID."
        action={<ConnectionBadge state="off">Not connected</ConnectionBadge>}
        onSave={() => toast.success('SMS settings saved')}
      >
        <div className="grid gap-4 md:grid-cols-2">
          <FieldRow label="Provider">
            <SimpleSelect
              value={smsProvider}
              onChange={setSmsProvider}
              options={[
                { value: 'veevotech', label: 'Veevo Tech' },
                { value: 'jazz', label: 'Jazz Business SMS' },
                { value: 'telenor', label: 'Telenor Corporate SMS' },
                { value: 'other', label: 'Other (HTTP API)' },
              ]}
            />
          </FieldRow>
          <FieldRow label="Sender ID" htmlFor="sms-sender" hint="Must match the sender ID registered with PTA.">
            <Input id="sms-sender" value={senderId} maxLength={11} onChange={(e) => setSenderId(e.target.value.toUpperCase())} />
          </FieldRow>
          <FieldRow label="API key" htmlFor="sms-key" hint="Stored on the server only.">
            <Input id="sms-key" type="password" placeholder="Paste API key" value={smsKey} onChange={(e) => setSmsKey(e.target.value)} />
          </FieldRow>
          <FieldRow label="Low-balance alert below (Rs)" htmlFor="sms-low">
            <Input id="sms-low" type="number" value={lowBalance} onChange={(e) => setLowBalance(e.target.value)} />
          </FieldRow>
        </div>
        <Button variant="outline" size="sm" onClick={() => testConnection('SMS')}>
          Send test SMS
        </Button>
      </SettingCard>

      <SettingCard
        title="Email sending domain"
        description="Emails only go out from your verified domain. Authentication records protect deliverability."
        action={<ConnectionBadge state="off">Not configured</ConnectionBadge>}
        onSave={() => toast.success('Email settings saved')}
      >
        <div className="grid gap-4 md:grid-cols-2">
          <FieldRow label="Provider">
            <SimpleSelect value={emailProvider} onChange={setEmailProvider} options={[{ value: 'ses', label: 'Amazon SES' }, { value: 'resend', label: 'Resend' }]} />
          </FieldRow>
          <FieldRow label="Sending domain" htmlFor="email-domain">
            <Input id="email-domain" placeholder="mail.yourbrand.com" value={domain} readOnly />
          </FieldRow>
          <FieldRow label="Default from address" htmlFor="email-from" hint="Only the part before @ is editable.">
            <div className="flex items-center gap-2">
              <Input id="email-from" value={fromLocal} onChange={(e) => setFromLocal(e.target.value.replace(/[^a-z0-9._-]/gi, ''))} />
              <span className="text-sm text-muted-foreground">@{domain || 'your-domain'}</span>
            </div>
          </FieldRow>
          <FieldRow label="Reply-to address" htmlFor="reply-to">
            <Input id="reply-to" type="email" value={replyTo} onChange={(e) => setReplyTo(e.target.value)} />
          </FieldRow>
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Record</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Host</TableHead>
              <TableHead>Value</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {dns.map((r) => (
              <TableRow key={r.name}>
                <TableCell className="font-medium">{r.name}</TableCell>
                <TableCell>{r.type}</TableCell>
                <TableCell className="font-mono text-xs">{r.host}</TableCell>
                <TableCell className="max-w-64 truncate font-mono text-xs" title={r.value}>{r.value}</TableCell>
                <TableCell><DnsBadge status={r.status} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={verifyDns}><RefreshCw /> Re-check DNS</Button>
          <Button variant="outline" size="sm" onClick={() => testConnection('Email')}>Send test email</Button>
        </div>
        <p className="text-xs text-muted-foreground">Bounce and spam complaint rates are monitored. Hard bounces are suppressed automatically.</p>
      </SettingCard>

      <SettingCard
        title="Web push"
        description="Browser push through Firebase Cloud Messaging. Only visitors who allowed notifications are reachable."
        action={<ConnectionBadge state="off">{pushEnabled ? 'Not configured' : 'Disabled'}</ConnectionBadge>}
        onSave={() => toast.success('Web push settings saved')}
      >
        <ToggleRow title="Enable web push" description="Turns the push channel on for campaigns and journeys.">
          <Switch checked={pushEnabled} onCheckedChange={setPushEnabled} />
        </ToggleRow>
        <div className="grid gap-4 md:grid-cols-2">
          <FieldRow label="Firebase project ID" htmlFor="fcm-proj">
            <Input id="fcm-proj" placeholder="Firebase project ID" />
          </FieldRow>
          <FieldRow label="Server key" htmlFor="fcm-key" hint="Stored on the server only.">
            <Input id="fcm-key" type="password" placeholder="Paste server key" value={fcmKey} onChange={(e) => setFcmKey(e.target.value)} />
          </FieldRow>
        </div>
        <p className="text-sm text-muted-foreground">No subscribed browsers yet. Subscribers are counted once the website script is live.</p>
        <Button variant="outline" size="sm" onClick={() => testConnection('web push')}>Send test notification</Button>
      </SettingCard>
    </div>
  )
}
