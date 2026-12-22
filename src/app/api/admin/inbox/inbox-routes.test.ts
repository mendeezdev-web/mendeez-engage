// Route-level checks for /api/admin/inbox/*: role gate, validation, the 24-hour window rejection. No provider is called.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryDb } from '@/server/testing/memdb'

const h = vi.hoisted(() => ({ db: null as unknown, session: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: (fn: () => unknown) => void fn() }))
vi.mock('@/server/db/client', () => ({ getDb: () => h.db }))
vi.mock('@/lib/auth/server', () => ({ getSession: h.session }))

const CUSTOMER = '8f14e45f-ceea-467f-a0e6-1f2a3b4c5d6f'
const CONV = '9a14e45f-ceea-467f-a0e6-1f2a3b4c5d6f'
const as = (role: string | null) => h.session.mockResolvedValue(role ? { sub: 'admin', name: 'A', email: 'a@mendeez.com', role } : null)
const call = (url: string, init?: RequestInit) => new Request(`http://app.test${url}`, init)
const ctx = (params: Record<string, string>) => ({ params: Promise.resolve(params) })
const json = (method: string, body: unknown) => ({ method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })

let db: MemoryDb
beforeEach(async () => {
  vi.resetAllMocks()
  db = new MemoryDb()
  h.db = db
  Object.assign(process.env, { SUPABASE_URL: 'http://localhost:54321', CRON_SECRET: 'c', SHOPIFY_WEBHOOK_SECRET: 's', OMS_WEBHOOK_SECRET: 'o', WA_APP_SECRET: 'w', WA_VERIFY_TOKEN: 'v', SMS_WEBHOOK_SECRET: 'sms', LINK_SIGNING_SECRET: 'l' })
  const { resetEnvCache } = await import('@/server/env')
  resetEnvCache()
  await db.insert('customers', { id: CUSTOMER, name: 'Ayesha', phone_e164: '+923001234567', email: null, total_orders: 1, whatsapp_valid: true, whatsapp_last_inbound_at: new Date(Date.now() - 30 * 3_600_000).toISOString(), merged_into: null })
  await db.insert('conversations', { id: CONV, customer_id: CUSTOMER, channel: 'whatsapp', status: 'open', external_id: '+923001234567', tags: [], unread: 1, last_message_at: new Date().toISOString(), last_inbound_at: new Date(Date.now() - 30 * 3_600_000).toISOString() })
})

type Route = { GET?: (r: Request, c?: never) => Promise<Response>; POST?: (r: Request, c?: never) => Promise<Response>; PATCH?: (r: Request, c?: never) => Promise<Response> }
const routes = async (): Promise<Array<[string, Route, string, Record<string, string>, unknown?]>> => [
  ['GET meta', await import('./meta/route'), 'GET', {}],
  ['GET customers', await import('./customers/route'), 'GET', {}],
  ['GET customer', await import('./customers/[customerId]/route'), 'GET', { customerId: CUSTOMER }],
  ['PATCH customer', await import('./customers/[customerId]/route'), 'PATCH', { customerId: CUSTOMER }, { status: 'closed' }],
  ['POST customer reply', await import('./customers/[customerId]/reply/route'), 'POST', { customerId: CUSTOMER }, { channel: 'sms', text: 'x' }],
  ['POST customer read', await import('./customers/[customerId]/read/route'), 'POST', { customerId: CUSTOMER }, {}],
  ['POST customer handover', await import('./customers/[customerId]/handover/route'), 'POST', { customerId: CUSTOMER }, {}],
  ['GET conversations', await import('./conversations/route'), 'GET', {}],
  ['GET conversation', await import('./conversations/[id]/route'), 'GET', { id: CONV }],
  ['PATCH conversation', await import('./conversations/[id]/route'), 'PATCH', { id: CONV }, { status: 'closed' }],
  ['POST conversation reply', await import('./conversations/[id]/reply/route'), 'POST', { id: CONV }, { text: 'x' }],
  ['POST conversation read', await import('./conversations/[id]/read/route'), 'POST', { id: CONV }, {}],
  ['POST conversation handover', await import('./conversations/[id]/handover/route'), 'POST', { id: CONV }, {}],
]
const run = (route: Route, method: string, params: Record<string, string>, body?: unknown) =>
  (route[method as 'GET'] as (r: Request, c: unknown) => Promise<Response>)(call('/api/admin/inbox/x', method === 'GET' ? undefined : json(method, body)), ctx(params))

describe('/api/admin/inbox role gate', () => {
  it('anonymous -> 401 on every route', async () => {
    as(null)
    for (const [name, route, method, params, body] of await routes()) expect((await run(route, method, params, body)).status, name).toBe(401)
  })
  it.each(['viewer', 'executive'])('%s -> 403 on every route', async (role) => {
    as(role)
    for (const [name, route, method, params, body] of await routes()) expect((await run(route, method, params, body)).status, name).toBe(403)
    expect(db.rows('messages')).toHaveLength(0)
    expect(db.rows('activity_log')).toHaveLength(0)
  })
})

describe('/api/admin/inbox as support', () => {
  beforeEach(() => as('support'))

  it('lists customers and returns the merged thread', async () => {
    const { GET: list } = await import('./customers/route')
    const r = await list(call('/api/admin/inbox/customers?channel=whatsapp&status=open,bot&unread=true'))
    expect(r.status).toBe(200)
    expect(await r.json()).toMatchObject({ total: 1, rows: [{ customerId: CUSTOMER, unread: 1 }] })
    const { GET: one } = await import('./customers/[customerId]/route')
    const t = await one(call('/x'), ctx({ customerId: CUSTOMER }))
    expect(t.status).toBe(200)
    expect(await t.json()).toMatchObject({ customerId: CUSTOMER, defaultChannel: 'whatsapp' })
  })

  it('rejects bad queries and bodies with 422 and a bad id with 422, an unknown customer with 404', async () => {
    const { GET: list } = await import('./customers/route')
    expect((await list(call('/api/admin/inbox/customers?channel=fax'))).status).toBe(422)
    expect((await list(call('/api/admin/inbox/customers?status=weird'))).status).toBe(422)
    const { POST: reply } = await import('./customers/[customerId]/reply/route')
    expect((await reply(call('/x', json('POST', { channel: 'sms' })), ctx({ customerId: CUSTOMER }))).status).toBe(422) // no text
    expect((await reply(call('/x', json('POST', { channel: 'telegram', text: 'x' })), ctx({ customerId: CUSTOMER }))).status).toBe(422)
    expect((await reply(call('/x', json('POST', { text: 'x' })), ctx({ customerId: CUSTOMER }))).status).toBe(422) // channel missing
    expect((await reply(call('/x', json('POST', { channel: 'sms', text: 'x' })), ctx({ customerId: 'not-a-uuid' }))).status).toBe(422)
    const { GET: one } = await import('./customers/[customerId]/route')
    expect((await one(call('/x'), ctx({ customerId: '11111111-1111-4111-8111-111111111111' }))).status).toBe(404)
    const { PATCH } = await import('./customers/[customerId]/route')
    expect((await PATCH(call('/x', json('PATCH', {})), ctx({ customerId: CUSTOMER }))).status).toBe(422)
  })

  it('a WhatsApp reply outside the 24-hour window is 422 window_closed; nothing is queued or audited', async () => {
    const { POST } = await import('./conversations/[id]/reply/route')
    const r = await POST(call('/x', json('POST', { text: 'hello' })), ctx({ id: CONV }))
    expect(r.status).toBe(422)
    expect(await r.json()).toMatchObject({ code: 'unprocessable', details: { reason: 'window_closed', requiresTemplate: true } })
    expect(db.rows('messages')).toHaveLength(0)
    expect(db.rows('activity_log')).toHaveLength(0)
  })

  it('an in-window reply is queued (202) and audited without the message text', async () => {
    await db.update('customers', { id: CUSTOMER }, { whatsapp_last_inbound_at: new Date().toISOString() })
    await db.update('conversations', { id: CONV }, { last_inbound_at: new Date().toISOString() })
    const { POST } = await import('./conversations/[id]/reply/route')
    const r = await POST(call('/x', json('POST', { text: 'secret text 123' })), ctx({ id: CONV }))
    expect(r.status).toBe(202)
    expect(db.rows('messages')[0]).toMatchObject({ purpose: 'transactional', purpose_tag: 'service_reply', status: 'queued' })
    expect(JSON.stringify(db.rows('activity_log'))).not.toContain('secret text 123')
    expect(db.rows('activity_log')[0]).toMatchObject({ action: 'send', entity_type: 'conversation' })
  })

  it('handover and read', async () => {
    const { POST: handover } = await import('./conversations/[id]/handover/route')
    await db.update('conversations', { id: CONV }, { status: 'bot' })
    expect((await handover(call('/x', json('POST', {})), ctx({ id: CONV }))).status).toBe(200)
    expect(db.rows('conversations')[0]).toMatchObject({ status: 'open', tags: ['handover'] })
    const { POST: read } = await import('./customers/[customerId]/read/route')
    expect((await read(call('/x', json('POST', {})), ctx({ customerId: CUSTOMER }))).status).toBe(200)
    expect(db.rows('conversations')[0]!.unread).toBe(0)
  })
})
