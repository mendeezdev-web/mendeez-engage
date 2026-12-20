// Regression tests for the backend review findings (frequency-cap self-block, COD recovery, token confusion, public-endpoint abuse, ...).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { MemoryDb } from './testing/memdb'
import { testEnv } from './testing/env'
import { installFakeProviders, type FakeProvider } from './testing/fake-provider'
import { drainQueues } from './queue/drain'
import { enqueueMessage, releaseSlot, STATUS_RANK } from './core/send'
import { startCodFlow } from './core/cod-runner'
import { dispatchTriggers } from './core/triggers'
import { resolveCustomer } from './core/identity'
import { recordConsent } from './core/consent'
import { renderTemplate, stripLinks } from './core/render'
import { requestOptIn, readOptInToken, confirmOptIn } from './core/optin'
import { signToken, verifyTypedToken } from './lib/crypto'
import { assertDefinedFilter, createDb, one, DbError } from './db/rest'
import { runKeyForPhase } from './jobs/campaigns'
import { updateEmailReputation } from './jobs/warmup'
import { isPublicHttpsUrl, isPublicIp, safePost } from './lib/safe-fetch'
import { allowedHosts, hostAllowed, unsubscribeUrl } from './core/links'
import { clientIp } from '@/app/api/_lib/ratelimit'
import { submitForm } from '@/app/api/_lib/handlers/public'
import { clearSettingsCache } from './lib/settings'
import { resetProviderBuckets } from './lib/ratelimit'
import type { Env } from './types'

const T0 = new Date('2026-12-20T07:00:00Z') // 12:00 PKT, outside quiet hours
let db: MemoryDb
let env: Env
let fake: FakeProvider
const deps = () => ({ db, env, queue: db.queue, log: () => undefined })
const advance = (ms: number) => vi.setSystemTime(new Date(Date.now() + ms))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(T0)
  resetProviderBuckets()
  clearSettingsCache()
  db = new MemoryDb()
  env = testEnv()
  fake = installFakeProviders()
  db.rows('customer_identities').push({ customer_id: 'c1', type: 'phone', value: '+923001234567' }, { customer_id: 'c1', type: 'email', value: 'a@x.pk' })
  db.rows('customers').push({ id: 'c1', name: 'Ayesha', phone_e164: '+923001234567', email: 'a@x.pk', total_orders: 1, whatsapp_valid: null, whatsapp_last_inbound_at: null, custom: {}, merged_into: null, language: 'English' })
})
afterEach(() => { fake.restore(); vi.useRealTimers() })

describe('frequency cap', () => {
  it('a marketing message that is retried after a provider hiccup is NOT blocked by its own reservation', async () => {
    db.rows('consents').push({ customer_id: 'c1', channel: 'sms', status: 'opted_in' })
    const { id } = await enqueueMessage(env, db, { idempotencyKey: 'mk1', customerId: 'c1', channel: 'sms', purpose: 'marketing', payload: { text: 'sale' }, applyQuietHours: false })
    fake.failWith(503, 'down', 1)
    await drainQueues(deps(), { concurrency: 1 })
    const row = db.rows('messages').find((m) => m.id === id)!
    expect(row.status).toBe('queued')
    expect(row.freq_slot_consumed).toBe(true)
    advance(60_000)
    await drainQueues(deps(), { concurrency: 1 })
    expect(row.status).toBe('sent')
    expect(fake.calls).toHaveLength(2) // the retry reached the provider
    expect(db.rows('frequency_counters').find((c) => c.window_type === 'day')!.count).toBe(1) // one slot, not two
  })

  it('a second marketing message the same day IS still blocked by the cap', async () => {
    db.rows('consents').push({ customer_id: 'c1', channel: 'sms', status: 'opted_in' })
    const mk = (k: string) => enqueueMessage(env, db, { idempotencyKey: k, customerId: 'c1', channel: 'sms', purpose: 'marketing', payload: { text: 'sale' }, applyQuietHours: false })
    const a = await mk('a'); const b = await mk('b')
    await drainQueues(deps(), { concurrency: 1 })
    expect(db.rows('messages').find((m) => m.id === a.id)!.status).toBe('sent')
    expect(db.rows('messages').find((m) => m.id === b.id)!.status_reason).toBe('frequency_cap')
  })

  it('releaseSlot gives the reservation back (WhatsApp failure -> SMS fallback is not blocked by the cap)', async () => {
    await db.rpc('consume_frequency_slot', { p_customer: 'c1', p_day: '2026-12-20', p_week: '2026-W51', p_daily: 1, p_weekly: 3 })
    await releaseSlot(db, { id: 'm', freq_slot_consumed: true, customer_id: 'c1' }, null, T0)
    expect(await db.rpc('consume_frequency_slot', { p_customer: 'c1', p_day: '2026-12-20', p_week: '2026-W51', p_daily: 1, p_weekly: 3 })).toBe(true)
  })
})

describe('delivery status', () => {
  it('failed outranks sent (a failed receipt for a message already marked sent changes its status)', () => {
    expect(STATUS_RANK.failed!).toBeGreaterThan(STATUS_RANK.sent!)
    expect(STATUS_RANK.failed!).toBeLessThan(STATUS_RANK.delivered!)
  })
})

describe('COD recovery', () => {
  const placeOrderRow = () => {
    db.rows('orders').push({ id: 'o1', order_number: '#1', customer_id: 'c1', payment_method: 'cod', source: 'online', total: 1000, shipping_address: {}, city: 'Lahore', placed_at: new Date().toISOString() })
  }
  it('an enqueue failure while starting the flow is recovered by the redelivered webhook (no lost confirmation)', async () => {
    placeOrderRow()
    const real = db.rpc.bind(db)
    let failed = false
    db.rpc = (async (fn: string, a?: Record<string, unknown>) => {
      if (fn === 'enqueue_message' && !failed) { failed = true; throw new Error('db blip') }
      return real(fn, a)
    }) as typeof db.rpc
    await expect(startCodFlow(env, db, 'o1')).rejects.toThrow('db blip')
    await startCodFlow(env, db, 'o1') // Shopify redelivers
    expect(db.rows('messages').filter((m) => m.purpose_tag === 'cod_confirm')).toHaveLength(1)
    await startCodFlow(env, db, 'o1') // and a third time: still exactly one
    expect(db.rows('messages').filter((m) => m.purpose_tag === 'cod_confirm')).toHaveLength(1)
  })
})

describe('trigger dispatch', () => {
  it('a failing trigger step is not swallowed on the ingest path (the API answers 5xx so the client retries)', async () => {
    db.rows('journeys').push({ id: 'j1', status: 'active', type: 'event', published_version: 1, trigger: { kind: 'event', event: 'Signed Up' }, entry: {}, segment_id: null })
    const real = db.select.bind(db)
    db.select = (async (t: string, o?: never) => { if (t === 'journey_nodes') throw new Error('db blip'); return real(t, o) }) as typeof db.select
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await expect(dispatchTriggers(env, db, { name: 'Signed Up', customerId: 'c1', eventKey: 'k' })).rejects.toThrow('db blip')
    await expect(dispatchTriggers(env, db, { name: 'Signed Up', customerId: 'c1', eventKey: 'k' }, { strict: false })).resolves.toBeUndefined()
    spy.mockRestore()
  })
})

describe('email reputation pause', () => {
  it('clears itself once there is too little recent volume to judge (a pause cannot be permanent)', async () => {
    db.rows('ip_warmup_state').push({ id: 1, total_sent: 0, paused: true, slowdown_factor: 0, slowdown_reason: 'bounce rate 9%' })
    await updateEmailReputation(env, db)
    expect(db.rows('ip_warmup_state')[0]).toMatchObject({ paused: false, slowdown_factor: 1, slowdown_reason: null })
  })
  it('transactional email is not held back by the marketing pause', async () => {
    db.rows('ip_warmup_state').push({ id: 1, total_sent: 0, paused: true, slowdown_factor: 0 })
    const { id } = await enqueueMessage(env, db, { idempotencyKey: 'em1', customerId: 'c1', channel: 'email', purpose: 'transactional', payload: { fromName: 'M', fromLocal: 'hi', subject: 's', html: '<p>x</p>' } })
    await drainQueues(deps())
    expect(db.rows('messages').find((m) => m.id === id)!.status).toBe('sent')
  })
})

describe('link tokens (purpose + shape)', () => {
  const cod = z.object({ typ: z.literal('cod').optional(), o: z.guid(), c: z.undefined().optional() })
  const OID = '8f14e45f-ceea-467f-a0e6-1f2a3b4c5d6e'
  it('an unsubscribe token is not a COD token, and a COD token needs a real order id', async () => {
    const unsub = (await unsubscribeUrl(env, '8f14e45f-ceea-467f-a0e6-1f2a3b4c5d6f', 'email')).split('/').pop()!
    expect(await verifyTypedToken(env.LINK_SIGNING_SECRET, unsub, cod)).toBeNull()
    expect(await verifyTypedToken(env.LINK_SIGNING_SECRET, await signToken(env.LINK_SIGNING_SECRET, { typ: 'cod', o: 'not-a-uuid' }), cod)).toBeNull()
    expect(await verifyTypedToken(env.LINK_SIGNING_SECRET, await signToken(env.LINK_SIGNING_SECRET, { typ: 'cod', o: OID }, 60), cod)).toMatchObject({ o: OID })
  })
  it('unsubscribe links now expire', async () => {
    const t = (await unsubscribeUrl(env, 'c1', 'email')).split('/').pop()!
    const payload = JSON.parse(Buffer.from(t.split('.')[0]!, 'base64url').toString())
    expect(payload).toMatchObject({ typ: 'unsub', c: 'c1', ch: 'email' })
    expect(payload.exp).toBeGreaterThan(Date.now() / 1000)
  })
})

describe('database filters', () => {
  it('an undefined filter value is refused instead of silently matching every row', async () => {
    expect(() => assertDefinedFilter('cod_confirmations', { order_id: undefined })).toThrow(/undefined filter value/)
    await expect(one(db, 'cod_confirmations', { order_id: undefined })).rejects.toThrow(DbError)
  })
  it('DbError messages carry no filter values or key details (PII stays out of logs)', async () => {
    const rest = createDb({ url: 'https://x.supabase.co', serviceKey: 'k' })
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: '23505', details: 'Key (phone_e164)=(+923001234567) already exists.' }), { status: 409 })))
    const err = await rest.select('customer_identities', { where: { value: '+923001234567' } }).catch((e: unknown) => e as DbError) as DbError
    expect(String(err.message)).not.toMatch(/923001234567/)
    expect(err.message).toContain('customer_identities')
    expect(err.code).toBe('23505')
    expect(JSON.stringify(err)).not.toMatch(/923001234567/) // body is not enumerable
    vi.unstubAllGlobals()
  })
})

describe('campaign resume', () => {
  it('maps the stored phase back to the run key', () => {
    expect(runKeyForPhase('ab_winner')).toBe('winner')
    expect(runKeyForPhase('ab_test')).toBe('once')
    expect(runKeyForPhase('full')).toBe('once')
  })
})

describe('public endpoints are claims, not facts', () => {
  it('an untrusted identify never attaches an attacker email to an existing customer, nor fills blanks', async () => {
    await resolveCustomer(db, { phone: '03001234567', source: 'whatsapp' }) // victim with a phone only
    const before = db.rows('customers').length
    const res = await resolveCustomer(db, { phone: '03001234567', email: 'attacker@evil.test', name: 'Hacked', source: 'tracking_script' }, { untrusted: true })
    expect(res?.created).toBe(false)
    const victim = db.rows('customers').find((c) => c.phone_e164 === '+923001234567')!
    expect(victim.email).not.toBe('attacker@evil.test')
    expect(db.rows('customer_identities').some((i) => i.value === 'attacker@evil.test')).toBe(false)
    expect(victim.name).not.toBe('Hacked')
    expect(db.rows('customers').length).toBe(before)
  })

  it('the sign-up form with double opt-in records NO consent, starts NO journey and issues NO code until the owner confirms the link', async () => {
    db.rows('settings').push({ key: 'signup', value: { double_opt_in: true } })
    const r = await submitForm(env, db, { key: 'pk', fields: { phone: '03001234567', email: 'a@x.pk' }, consents: { sms: true, email: true }, source: 'forged source' })
    expect(r).toMatchObject({ ok: true, pending_confirmation: true, discount_code: null })
    expect(db.rows('consents')).toHaveLength(0)
    expect(db.rows('events')).toHaveLength(0)
    // one confirmation per proof group, sent to the address on the profile
    const conf = db.rows('messages').filter((m) => m.purpose_tag === 'optin_confirm')
    expect(conf.map((m) => m.channel).sort()).toEqual(['email', 'sms'])
    expect(JSON.stringify(db.rows('consent_log'))).not.toMatch(/forged source/)
  })

  it('opting in after STOP needs the verified link; the anonymous form cannot reverse an opt-out and does not even message the person', async () => {
    db.rows('settings').push({ key: 'signup', value: { double_opt_in: true } })
    await recordConsent(db, 'c1', 'sms', 'opted_out', 'sms reply STOP')
    await submitForm(env, db, { key: 'pk', fields: { phone: '03001234567' }, consents: { sms: true } })
    expect(db.rows('messages').filter((m) => m.purpose_tag === 'optin_confirm')).toHaveLength(0)
    expect(db.rows('consents').find((c) => c.customer_id === 'c1')!.status).toBe('opted_out')
    // double opt-in off: still never reverses an opt-out
    db.rows('settings').length = 0; clearSettingsCache()
    db.rows('settings').push({ key: 'signup', value: { double_opt_in: false } })
    await submitForm(env, db, { key: 'pk', fields: { phone: '03001234567' }, consents: { sms: true } })
    expect(db.rows('consents').find((c) => c.customer_id === 'c1')!.status).toBe('opted_out')
  })

  it('the confirmation link (purpose optin) records the explicit consent once the owner opens it; other token types are refused', async () => {
    const customer = db.rows('customers')[0]! as never
    await requestOptIn(env, db, customer, { channels: ['sms'], source: 'web form', campaignId: null, address: { phone: '+923001234567', email: null } })
    const msg = db.rows('messages').find((m) => m.purpose_tag === 'optin_confirm')!
    const token = /\/api\/v\/(\S+) /.exec((msg.payload as { text: string }).text)![1]!
    const t = await readOptInToken(env, token)
    expect(t).toMatchObject({ typ: 'optin', c: 'c1', g: 'phone', chs: ['sms'] })
    expect(await readOptInToken(env, (await unsubscribeUrl(env, 'c1', 'sms')).split('/').pop()!)).toBeNull()
    expect(await confirmOptIn(env, db, t!)).toBe('confirmed')
    expect(db.rows('consents').find((c) => c.customer_id === 'c1' && c.channel === 'sms')!.status).toBe('opted_in')
  })
})

describe('email HTML and links', () => {
  it('customer-controlled values are HTML-escaped in email, template markup stays raw', () => {
    const out = renderTemplate('<p>Hi {{name}} {{city|there}}</p>', { name: '"><a href="https://evil">Verify</a>' }, [], { escape: 'html' }).text
    expect(out).not.toContain('<a href')
    expect(out).toContain('&lt;a href=&quot;https://evil&quot;&gt;')
    expect(out.startsWith('<p>Hi ')).toBe(true)
    expect(stripLinks('see https://evil.example/x now')).toBe('see now')
  })
  it('only vouched hosts are shortened / redirected (no open redirector behind our domain)', () => {
    const hosts = allowedHosts(env, ['partner.pk'])
    expect(hostAllowed('https://engage.test/api/c/x', hosts)).toBe(true)
    expect(hostAllowed('https://shop.partner.pk/a', hosts)).toBe(true)
    expect(hostAllowed('https://evil.example/phish', hosts)).toBe(false)
    expect(hostAllowed('javascript:alert(1)', hosts)).toBe(false)
  })
})

describe('outgoing webhook SSRF guard', () => {
  it('rejects private / metadata / mapped addresses and DNS names that resolve to them', async () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '192.168.0.9', '100.64.0.1', '::1', 'fd00::1', '::ffff:10.0.0.1', '0.0.0.0']) expect(isPublicIp(ip), ip).toBe(false)
    for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700::1111']) expect(isPublicIp(ip), ip).toBe(true)
    expect(isPublicHttpsUrl('https://127.0.0.1.nip.io/x')).toBe(true) // literal check passes: the DNS check at delivery time is what refuses it
    await expect(safePost('https://127.0.0.1.nip.io/x', { headers: {}, body: '{}', timeoutMs: 1000, resolve: async () => ['127.0.0.1'] })).rejects.toThrow(/non-public/)
    await expect(safePost('https://evil.example/x', { headers: {}, body: '{}', timeoutMs: 1000, resolve: async () => ['93.184.216.34', '10.0.0.5'] })).rejects.toThrow(/non-public/)
    await expect(safePost('http://evil.example/x', { headers: {}, body: '{}', timeoutMs: 1000 })).rejects.toThrow(/public https/)
  })
})

describe('rate limit client IP', () => {
  const req = (h: Record<string, string>) => new Request('http://x.test', { headers: h })
  it('counts x-forwarded-for from the right (the entries our proxy wrote), ignoring what the client prepended', () => {
    expect(clientIp(req({ 'x-forwarded-for': '1.2.3.4, 9.9.9.9' }), 1)).toBe('9.9.9.9')
    expect(clientIp(req({ 'x-forwarded-for': '6.6.6.6, 1.2.3.4, 9.9.9.9' }), 2)).toBe('1.2.3.4')
    expect(clientIp(req({ 'x-forwarded-for': '9.9.9.9' }), 1)).toBe('9.9.9.9')
    expect(clientIp(req({ 'x-forwarded-for': '1.2.3.4' }), 0)).toBe('direct')
  })
})
