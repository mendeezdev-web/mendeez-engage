"use client"

import { useState } from 'react'
import { toast } from 'sonner'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { fmtNum, fmtRs } from '@/data/mock'
import { ConnectionBadge, FieldRow, Metric, MetricGrid, SettingCard, ToggleRow } from './shared'
import { SimpleSelect } from '@/components/app/simple-select'

type DnsState = 'verified' | 'pending' | 'failed'

const dnsRecords: { name: string; type: string; host: string; value: string; status: DnsState }[] = [
  { name: 'SPF', type: 'TXT', host: 'mendeez.com', value: 'v=spf1 include:amazonses.com ~all', status: 'verified' },
  { name: 'DKIM', type: 'CNAME', host: 'mdz._domainkey.mendeez.com', value: 'mdz.dkim.amazonses.com', status: 'verified' },
  { name: 'DMARC', type: 'TXT', host: '_dmarc.mendeez.com', value: 'v=DMARC1; p=none; rua=mailto:dmarc@mendeez.com', status: 'pending' },
]

function DnsBadge({ status }: { status: DnsState }) {
  if (status === 'verified') return <Badge variant="success">Verified</Badge>
  if (status === 'failed') return <Badge variant="destructive">Failed</Badge>
  return <Badge variant="warning">Pending</Badge>
}

export function ChannelsSection() {
  const [waConnected, setWaConnected] = useState(true)
  const [waQuality, setWaQuality] = useState<'High' | 'Medium' | 'Low'>('High')
  const [smsBalance] = useState(18_450)
  const [lowBalance, setLowBalance] = useState('10000')
  const [senderId, setSenderId] = useState('MENDEEZ')
  const [smsProvider, setSmsProvider] = useState('veevotech')
  const [smsKey, setSmsKey] = useState('')
  const [domain] = useState('mendeez.com')
  const [fromLocal, setFromLocal] = useState('hello')
  const [replyTo, setReplyTo] = useState('support@mendeez.com')
  const [dns, setDns] = useState(dnsRecords)
  const [emailProvider, setEmailProvider] = useState('ses')
  const [pushEnabled, setPushEnabled] = useState(true)
  const [fcmKey, setFcmKey] = useState('')
  const [phone, setPhone] = useState('+92 300 0000000')
  const [wabaId, setWabaId] = useState('1098765432101234')
  const [testing, setTesting] = useState<string | null>(null)

  function testConnection(name: string) {
    setTesting(name)
    setTimeout(() => {
      setTesting(null)
      toast.success(`${name} connection test passed`)
    }, 900)
  }

  function verifyDns() {
    setDns((d) => d.map((r) => (r.status === 'pending' ? { ...r, status: 'verified' as const } : r)))
    toast.success('DNS records re-checked: all verified')
  }

  const lowSms = smsBalance < Number(lowBalance || 0)
  const allDnsOk = dns.every((r) => r.status === 'verified')

  return (
    <div className="space-y-6">
      <SettingCard
        title="WhatsApp (Meta Cloud API)"
        description="Connect your Meta Business account and WhatsApp number. Opt-out by replying STOP is always on."
        action={<ConnectionBadge state={waConnected ? 'connected' : 'off'}>{waConnected ? 'Connected' : 'Not connected'}</ConnectionBadge>}
        onSave={() => toast.success('WhatsApp settings saved')}
      >
        {waQuality !== 'High' && (
          <Alert variant="destructive">
            <AlertTriangle />
            <AlertTitle>Quality rating dropped to {waQuality}</AlertTitle>
            <AlertDescription>Your messaging limit may be reduced. Pause marketing sends and review recent template feedback.</AlertDescription>
          </Alert>
        )}
        <div className="grid gap-4 md:grid-cols-2">
          <FieldRow label="Meta Business account ID" htmlFor="waba" hint="Found in Meta Business Settings > WhatsApp accounts.">
            <Input id="waba" value={wabaId} onChange={(e) => setWabaId(e.target.value)} />
          </FieldRow>
          <FieldRow label="Phone number" htmlFor="wa-phone">
            <Input id="wa-phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </FieldRow>
          <FieldRow label="Display name" htmlFor="wa-name" hint="Approved by Meta">
            <Input id="wa-name" defaultValue="Mendeez" readOnly />
          </FieldRow>
          <FieldRow label="Access token" htmlFor="wa-token" hint="Stored on the server only. Never shown after saving.">
            <Input id="wa-token" type="password" defaultValue="EAAGxxxxxxxxxxxxxxxx" />
          </FieldRow>
        </div>
        <MetricGrid>
          <Metric label="Quality rating" hint="Alert when it drops">
            <Badge variant={waQuality === 'High' ? 'success' : 'destructive'}>{waQuality}</Badge>
          </Metric>
          <Metric label="Messaging limit" hint="Tier 4">{fmtNum(100_000)} customers per 24 hours</Metric>
          <Metric label="Today's usage">
            {fmtNum(21_400)} of {fmtNum(100_000)}
            <Progress value={21.4} aria-label="Messaging limit used today" className="mt-2" />
          </Metric>
        </MetricGrid>
        <ToggleRow title="Fall back to SMS if WhatsApp fails" description="If a number is not on WhatsApp, send the same message by SMS automatically.">
          <Switch defaultChecked />
        </ToggleRow>
        <ToggleRow title="Alert me when quality rating or messaging limit drops" description="Sent to the bell and by email.">
          <Switch defaultChecked />
        </ToggleRow>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" disabled={testing === 'WhatsApp'} onClick={() => testConnection('WhatsApp')}>
            {testing === 'WhatsApp' ? 'Testing...' : 'Test connection'}
          </Button>
          <Button variant="outline" size="sm" onClick={() => setWaQuality((q) => (q === 'High' ? 'Medium' : 'High'))}>
            Simulate quality change
          </Button>
          <Button variant="outline" size="sm" className="text-destructive" onClick={() => { setWaConnected((c) => !c); toast(waConnected ? 'WhatsApp disconnected' : 'WhatsApp reconnected') }}>
            {waConnected ? 'Disconnect' : 'Reconnect'}
          </Button>
        </div>
      </SettingCard>

      <SettingCard
        title="SMS"
        description="Pakistan SMS aggregator with a PTA-registered sender ID."
        action={<ConnectionBadge state="connected">Connected</ConnectionBadge>}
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
            <Input id="sms-key" type="password" placeholder="Paste a new key to replace" value={smsKey} onChange={(e) => setSmsKey(e.target.value)} />
          </FieldRow>
          <FieldRow label="Low-balance alert below (Rs)" htmlFor="sms-low">
            <Input id="sms-low" type="number" value={lowBalance} onChange={(e) => setLowBalance(e.target.value)} />
          </FieldRow>
        </div>
        <MetricGrid>
          <Metric label="SMS balance" hint={`About ${fmtNum(Math.floor(smsBalance / 1.6))} English SMS parts at Rs 1.60`}>{fmtRs(smsBalance)}</Metric>
          <Metric label="Balance status">{lowSms ? <Badge variant="destructive">Low balance</Badge> : <Badge variant="success">Healthy</Badge>}</Metric>
        </MetricGrid>
        <Button variant="outline" size="sm" disabled={testing === 'SMS'} onClick={() => testConnection('SMS')}>
          {testing === 'SMS' ? 'Sending...' : 'Send test SMS'}
        </Button>
      </SettingCard>

      <SettingCard
        title="Email sending domain"
        description="Emails only go out from your verified domain. Authentication records protect deliverability."
        action={<ConnectionBadge state={allDnsOk ? 'connected' : 'pending'}>{allDnsOk ? 'Domain verified' : 'Action needed'}</ConnectionBadge>}
        onSave={() => toast.success('Email settings saved')}
      >
        <div className="grid gap-4 md:grid-cols-2">
          <FieldRow label="Provider">
            <SimpleSelect value={emailProvider} onChange={setEmailProvider} options={[{ value: 'ses', label: 'Amazon SES' }, { value: 'resend', label: 'Resend' }]} />
          </FieldRow>
          <FieldRow label="Sending domain" htmlFor="email-domain">
            <Input id="email-domain" value={domain} readOnly />
          </FieldRow>
          <FieldRow label="Default from address" htmlFor="email-from" hint="Only the part before @ is editable.">
            <div className="flex items-center gap-2">
              <Input id="email-from" value={fromLocal} onChange={(e) => setFromLocal(e.target.value.replace(/[^a-z0-9._-]/gi, ''))} />
              <span className="text-sm text-muted-foreground">@{domain}</span>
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
        action={<ConnectionBadge state={pushEnabled ? 'connected' : 'off'}>{pushEnabled ? 'Enabled' : 'Disabled'}</ConnectionBadge>}
        onSave={() => toast.success('Web push settings saved')}
      >
        <ToggleRow title="Enable web push" description="Turns the push channel on for campaigns and journeys.">
          <Switch checked={pushEnabled} onCheckedChange={setPushEnabled} />
        </ToggleRow>
        <div className="grid gap-4 md:grid-cols-2">
          <FieldRow label="Firebase project ID" htmlFor="fcm-proj">
            <Input id="fcm-proj" defaultValue="mendeez-engage-prod" />
          </FieldRow>
          <FieldRow label="Server key" htmlFor="fcm-key" hint="Stored on the server only.">
            <Input id="fcm-key" type="password" placeholder="Paste a new key to replace" value={fcmKey} onChange={(e) => setFcmKey(e.target.value)} />
          </FieldRow>
        </div>
        <MetricGrid><Metric label="Subscribed browsers">{fmtNum(2_140)}</Metric></MetricGrid>
        <Button variant="outline" size="sm" onClick={() => toast.success('Test notification sent to this browser')}>Send test notification</Button>
      </SettingCard>
    </div>
  )
}
