// Inbound SMS / email replies reach the shared inbox (and STOP / START keep working). No network: Resend body fetches are stubbed.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryDb } from '@/server/testing/memdb'

const h = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('server-only', () => ({}))
vi.mock('@/server/db/client', () => ({ getDb: () => h.db }))
vi.mock('@/server/core/cod-runner', () => ({ registerCodHooks: () => undefined, onOmsStageChanged: vi.fn(), handleCodReply: vi.fn(), applyEvent: vi.fn() }))

let db: MemoryDb
beforeEach(async () => {
  db = new MemoryDb()
  h.db = db
  db.uniques.webhook_events = ['provider', 'event_id']
  Object.assign(process.env, { SUPABASE_URL: 'http://localhost:54321', SMS_WEBHOOK_SECRET: 'sms-secret', EMAIL_FROM_DOMAIN: 'mendeez.com', RESEND_API_KEY: 're_test', RESEND_WEBHOOK_SECRET: 'whsec_x', SES_WEBHOOK_TOKEN: 'ses-token', EMAIL_PROVIDER: 'ses' })
  const { resetEnvCache } = await import('@/server/env')
  resetEnvCache()
  await db.insert('customers', { id: 'c1', name: 'Ayesha', phone_e164: '+923001234567', email: 'ayesha@example.com', merged_into: null })
  await db.insert('customer_identities', { customer_id: 'c1', type: 'phone', value: '+923001234567' })
  await db.insert('customer_identities', { customer_id: 'c1', type: 'email', value: 'ayesha@example.com' })
})
afterEach(() => vi.unstubAllGlobals())

const sms = (body: unknown) => new Request('http://app.test/api/webhooks/sms?token=sms-secret', { method: 'POST', body: JSON.stringify(body) })

describe('inbound SMS', () => {
  it('a plain reply is stored in the customer\'s SMS conversation (unread +1); the next one with no id is not swallowed by the dedupe key', async () => {
    const { processSms } = await import('./providers')
    expect((await processSms(sms({ from: '0300-1234567', text: 'Where is my parcel?', at: '2026-12-21T10:00:00Z' }))).status).toBe(200)
    expect((await processSms(sms({ from: '+923001234567', text: 'Hello??', at: '2026-12-21T10:05:00Z' }))).status).toBe(200)
    expect((await processSms(sms({ from: '+923001234567', text: 'Hello??', at: '2026-12-21T10:05:00Z' }))).status).toBe(200) // redelivery
    expect(db.rows('conversation_messages').map((m) => m.body)).toEqual(['Where is my parcel?', 'Hello??'])
    expect(db.rows('conversations')[0]).toMatchObject({ customer_id: 'c1', channel: 'sms', external_id: '+923001234567', unread: 2 })
  })

  it('STOP still opts out, is shown in the thread, and does not count as unread; a STOP from a stranger creates no profile', async () => {
    const { processSms } = await import('./providers')
    await processSms(sms({ from: '+923001234567', text: 'STOP' }))
    expect(db.rows('consents')[0]).toMatchObject({ customer_id: 'c1', channel: 'sms', status: 'opted_out' })
    expect(db.rows('conversations')[0]!.unread).toBe(0)
    expect(db.rows('conversation_messages')).toHaveLength(1)
    await processSms(sms({ from: '+923009876543', text: 'stop' }))
    expect(db.rows('customers')).toHaveLength(1)
    expect(db.rows('suppression_list')[0]).toMatchObject({ type: 'phone', value: '+923009876543' })
  })

  it('an unknown sender gets a minimal profile with no consent', async () => {
    const { processSms } = await import('./providers')
    await processSms(sms({ from: '+923215551111', text: 'Do you deliver to Multan?', id: 'agg-1' }))
    expect(db.rows('customers')).toHaveLength(2)
    expect(db.rows('consents')).toHaveLength(0)
    expect(db.rows('activity_log')[0]).toMatchObject({ action: 'create', entity_type: 'customer' })
  })

  it('rejects a bad token', async () => {
    const { processSms } = await import('./providers')
    expect((await processSms(new Request('http://app.test/api/webhooks/sms?token=nope', { method: 'POST', body: '{}' }))).status).toBe(401)
  })
})

describe('inbound email', () => {
  it('SES "Received" notification: the text part joins the customer\'s email conversation; quoted history is cut; our own domain is ignored', async () => {
    const { processSes } = await import('./providers')
    const mime = ['Content-Type: text/plain', '', 'Please resend the invoice.', '', 'On Mon, 21 Dec 2026, Mendeez <hello@mendeez.com> wrote:', '> old'].join('\r\n')
    const notification = (from: string, id: string) => new Request('http://app.test/api/webhooks/ses?token=ses-token', {
      method: 'POST',
      body: JSON.stringify({ Type: 'Notification', MessageId: `sns-${id}`, Message: JSON.stringify({ notificationType: 'Received', mail: { messageId: id, timestamp: '2026-12-21T10:00:00Z', commonHeaders: { from: [from], subject: 'Re: Order 1001' } }, content: mime }) }),
    })
    expect((await processSes(notification('Ayesha <Ayesha@Example.com>', 'm1'))).status).toBe(200)
    expect((await processSes(notification('Mendeez <hello@mendeez.com>', 'm2'))).status).toBe(200)
    expect(db.rows('conversation_messages')).toHaveLength(1)
    expect(db.rows('conversation_messages')[0]).toMatchObject({ body: 'Please resend the invoice.', media: { type: 'email', subject: 'Re: Order 1001' }, direction: 'in' })
    expect(db.rows('conversations')[0]).toMatchObject({ customer_id: 'c1', channel: 'email', external_id: 'ayesha@example.com', unread: 1 })
  })

  it('Resend "email.received": envelope from the webhook, body from the receiving API (stubbed); falls back to the subject when the body cannot be read', async () => {
    vi.doMock('@/server/lib/crypto', async (orig) => ({ ...(await orig<typeof import('@/server/lib/crypto')>()), verifySvix: async () => true }))
    vi.resetModules()
    vi.doMock('@/server/db/client', () => ({ getDb: () => db }))
    vi.doMock('@/server/core/cod-runner', () => ({ registerCodHooks: () => undefined }))
    const calls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => { calls.push(String(url)); return String(url).includes('/emails/receiving/rcv-1') ? new Response(JSON.stringify({ text: 'Is the kurta available in L?' }), { status: 200 }) : new Response('{}', { status: 404 }) }))
    const { resetEnvCache } = await import('@/server/env')
    resetEnvCache()
    const { processResend } = await import('./providers')
    const ev = (id: string, emailId: string, subject: string) => new Request('http://app.test/api/webhooks/resend', {
      method: 'POST', headers: { 'svix-id': id, 'svix-timestamp': '1', 'svix-signature': 'v1,x' },
      body: JSON.stringify({ type: 'email.received', created_at: '2026-12-21T10:00:00Z', data: { email_id: emailId, from: 'ayesha@example.com', subject } }),
    })
    expect((await processResend(ev('e1', 'rcv-1', 'Size question'))).status).toBe(200)
    expect((await processResend(ev('e2', 'rcv-2', 'Another one'))).status).toBe(200)
    expect(db.rows('conversation_messages').map((m) => m.body)).toEqual(['Is the kurta available in L?', 'Another one'])
    expect(calls.every((u) => u.startsWith('https://api.resend.com/emails/receiving/'))).toBe(true)
  })
})
