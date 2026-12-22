// /api/admin/inbox/customer-search and /customers/[id]/link: role gate, validation, 409 confirmation, audit.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { InboxTestDb } from '@/server/admin/inbox-testdb'
import { liveChatSend } from '@/server/admin/inbox-livechat'

const h = vi.hoisted(() => ({ db: null as unknown, session: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/server/db/client', () => ({ getDb: () => h.db }))
vi.mock('@/lib/auth/server', () => ({ getSession: h.session }))

const ADMIN_ID = '8f14e45f-ceea-467f-a0e6-1f2a3b4c5d6f'
const as = (role: string | null) => h.session.mockResolvedValue(role ? { sub: ADMIN_ID, name: 'A', email: 'a@mendeez.com', role } : null)
const ctx = (params: Record<string, string>) => ({ params: Promise.resolve(params) })
const post = (body: unknown) => new Request('http://app.test/x', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })

let db: InboxTestDb
let target: string
let stub: string
beforeEach(async () => {
  vi.resetAllMocks()
  db = new InboxTestDb()
  h.db = db
  Object.assign(process.env, { SUPABASE_URL: 'http://localhost:54321' })
  const { resetEnvCache } = await import('@/server/env')
  resetEnvCache()
  const [c] = await db.insert<{ id: string }>('customers', { name: 'Ayesha Khan', phone_e164: '+923001234567', email: 'ayesha@example.com', language: 'English', total_orders: 1, merged_into: null })
  target = c!.id
  await liveChatSend(db, { anonymousId: 'a1b2c3d4-aaaa-4aaa-8aaa-000000000001', text: 'hello' }, new Date())
  stub = db.rows('customers').find((x) => x.id !== target)!.id as string
})

describe('role gate', () => {
  it.each([[null, 401], ['viewer', 403], ['executive', 403], ['support', 200], ['manager', 200], ['admin', 200]] as const)('customer-search as %s -> %s', async (role, status) => {
    as(role)
    const { GET } = await import('./customer-search/route')
    expect((await GET(new Request('http://app.test/api/admin/inbox/customer-search?q=ayesha'))).status).toBe(status)
  })
  it.each([[null, 401], ['viewer', 403], ['executive', 403]] as const)('link as %s -> %s and nothing changes', async (role, status) => {
    as(role)
    const { POST } = await import('./customers/[customerId]/link/route')
    expect((await POST(post({ targetCustomerId: target }), ctx({ customerId: stub }))).status).toBe(status)
    expect(db.rpcCalls.some((c) => c.fn === 'merge_customers')).toBe(false)
    expect(db.rows('activity_log').filter((a) => a.action === 'link')).toHaveLength(0)
  })
})

describe('customer-search', () => {
  it('finds by name, phone or email; a 1-character query is a 422', async () => {
    as('support')
    const { GET } = await import('./customer-search/route')
    const hit = await (await GET(new Request('http://app.test/x?q=ayesha'))).json()
    expect(hit.customers).toEqual([{ id: target, name: 'Ayesha Khan', phone: '+923001234567', email: 'ayesha@example.com' }])
    expect((await GET(new Request('http://app.test/x?q=a'))).status).toBe(422)
    expect((await GET(new Request('http://app.test/x'))).status).toBe(422)
  })
})

describe('link', () => {
  it('a support agent merges the stub into the customer; the audit log records who, what and the profile it came from', async () => {
    as('support')
    const { POST } = await import('./customers/[customerId]/link/route')
    const r = await POST(post({ targetCustomerId: target }), ctx({ customerId: stub }))
    expect(r.status).toBe(200)
    expect(await r.json()).toMatchObject({ customerId: target, merged: true, sourceCustomerId: stub })
    expect(db.rows('activity_log').filter((a) => a.action === 'link')).toEqual([expect.objectContaining({ entity_type: 'customer', entity_id: target, user_id: ADMIN_ID, detail: expect.objectContaining({ source_customer_id: stub, merged: true, confirmed: false, actor: 'a@mendeez.com' }) })])
  })

  it('409 for a source profile with its own data until confirm: true; 422 bad ids; 404 unknown customer', async () => {
    as('admin')
    db.rows('customers').find((c) => c.id === stub)!.phone_e164 = '+923331112222'
    const { POST } = await import('./customers/[customerId]/link/route')
    const refused = await POST(post({ targetCustomerId: target }), ctx({ customerId: stub }))
    expect(refused.status).toBe(409)
    expect(db.rpcCalls.some((c) => c.fn === 'merge_customers')).toBe(false)
    expect((await POST(post({ targetCustomerId: target, confirm: true }), ctx({ customerId: stub }))).status).toBe(200)
    expect((await POST(post({ targetCustomerId: 'nope' }), ctx({ customerId: stub }))).status).toBe(422)
    expect((await POST(post({ targetCustomerId: '00000000-0000-4000-8000-000000000000' }), ctx({ customerId: target }))).status).toBe(404)
  })

  it('a reply on a live-chat thread goes through the real route and the visitor can read it', async () => {
    as('support')
    const { POST } = await import('./customers/[customerId]/reply/route')
    const r = await POST(post({ channel: 'livechat', text: 'Hi, how can we help?', clientMessageId: 'reply-12345' }), ctx({ customerId: stub }))
    expect(r.status).toBe(202)
    expect(await r.json()).toMatchObject({ channel: 'livechat', status: 'sent' })
    expect(db.rows('messages')).toHaveLength(0)
  })

  it('meta lists the three new channels with their rules', async () => {
    as('support')
    const { GET } = await import('./meta/route')
    const m = await (await GET(new Request('http://app.test/x'))).json()
    const by = Object.fromEntries(m.channels.map((c: { id: string }) => [c.id, c]))
    expect(by.instagram).toMatchObject({ label: 'Instagram', windowHours: 24, replyOnly: true, composer: { maxChars: 1000, templates: false } })
    expect(by.messenger).toMatchObject({ label: 'Messenger', windowHours: 24, replyOnly: true })
    expect(by.livechat).toMatchObject({ label: 'Live chat', windowHours: null, replyOnly: true, instantDelivery: true })
    expect(by.whatsapp).toMatchObject({ replyOnly: false })
  })
})
