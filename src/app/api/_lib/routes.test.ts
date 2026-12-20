// Route-level tests: authentication (CRON_SECRET, signatures, API keys, admin roles), raw-body HMAC checks, error shape, URL guard.
// Server modules are mocked, so no database or network is involved.
import { createHmac } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  db: { select: vi.fn(), insert: vi.fn(), update: vi.fn(), delete: vi.fn(), rpc: vi.fn(), count: vi.fn() },
  runCron: vi.fn(),
  drain: vi.fn(),
  once: vi.fn(),
  shopify: vi.fn(),
  session: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('next/server', async (orig) => ({ ...(await orig<typeof import('next/server')>()), after: (fn: () => unknown) => void fn() }))
vi.mock('@/server/db/client', () => ({ getDb: () => h.db }))
vi.mock('@/server/jobs/cron', () => ({ runCron: h.runCron }))
vi.mock('@/server/queue/drain', () => ({ drainQueues: h.drain }))
vi.mock('@/server/queue/pgmq', () => ({ PgmqQueue: class {} }))
vi.mock('@/server/lib/webhook', () => ({ once: h.once }))
vi.mock('@/server/core/cod-runner', () => ({ registerCodHooks: () => undefined, onOmsStageChanged: vi.fn(), handleCodReply: vi.fn(), applyEvent: vi.fn() }))
vi.mock('./handlers/shopify', () => ({ handleShopifyTopic: h.shopify }))
vi.mock('./handlers/whatsapp', () => ({ handleWhatsAppPayload: vi.fn() }))
vi.mock('@/lib/auth/server', () => ({ getSession: h.session }))

const SECRETS = {
  SUPABASE_URL: 'http://localhost:54321', CRON_SECRET: 'cron-secret-123', SHOPIFY_WEBHOOK_SECRET: 'shop-secret', OMS_WEBHOOK_SECRET: 'oms-secret',
  WA_APP_SECRET: 'wa-secret', WA_VERIFY_TOKEN: 'verify-me', SMS_WEBHOOK_SECRET: 'sms-secret', LINK_SIGNING_SECRET: 'link-secret',
}
const post = (url: string, body: string, headers: Record<string, string> = {}) => new Request(`http://app.test${url}`, { method: 'POST', body, headers })
const bearer = (s: string) => ({ authorization: `Bearer ${s}` })

beforeEach(async () => {
  vi.resetAllMocks()
  h.db.select.mockResolvedValue([])
  h.db.insert.mockResolvedValue([])
  h.db.update.mockResolvedValue([])
  Object.assign(process.env, SECRETS)
  const { resetEnvCache } = await import('@/server/env')
  resetEnvCache()
  h.once.mockImplementation(async (_db: unknown, _p: string, _id: string, fn: () => Promise<unknown>) => fn())
})

describe('cron + drain (CRON_SECRET)', () => {
  it('rejects a missing or wrong bearer with the standard error shape', async () => {
    const { POST } = await import('../cron/campaigns/route')
    for (const headers of [{}, bearer('nope'), { authorization: 'Basic abc' }]) {
      const res = await POST(post('/api/cron/campaigns', '', headers))
      expect(res.status).toBe(401)
      expect(await res.json()).toMatchObject({ error: 'unauthorized', code: 'unauthorized' })
    }
    expect(h.runCron).not.toHaveBeenCalled()
  })
  it('fails closed (503) when CRON_SECRET is not configured', async () => {
    delete process.env.CRON_SECRET
    const { POST } = await import('../cron/cod/route')
    expect((await POST(post('/api/cron/cod', '', bearer('')))).status).toBe(503)
  })
  it('runs the job with the right secret and passes ?group= to daily', async () => {
    h.runCron.mockResolvedValue({ job: 'daily', locked: false, steps: [{ name: 'a', ok: true, ms: 1 }] })
    const { POST } = await import('../cron/daily/route')
    const res = await POST(post('/api/cron/daily?group=sql', '', bearer('cron-secret-123')))
    expect(res.status).toBe(200)
    expect(h.runCron).toHaveBeenCalledWith('daily', expect.anything(), h.db, { group: 'sql' })
    expect(await res.json()).toMatchObject({ ok: true, failed: 0 })
  })
  it('answers 202 when another run holds the job lock, and ok:false when a step failed', async () => {
    const { POST } = await import('../cron/journeys/route')
    h.runCron.mockResolvedValueOnce({ job: 'journeys', locked: true, steps: [] })
    expect((await POST(post('/api/cron/journeys', '', bearer('cron-secret-123')))).status).toBe(202)
    h.runCron.mockResolvedValueOnce({ job: 'journeys', locked: false, steps: [{ name: 'x', ok: false, ms: 1, error: 'boom' }] })
    expect(await (await POST(post('/api/cron/journeys', '', bearer('cron-secret-123')))).json()).toMatchObject({ ok: false, failed: 1 })
  })
  it('turns a crash into a JSON 500 (so pg_net / providers see a failure)', async () => {
    h.runCron.mockRejectedValue(new Error('db down'))
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { POST } = await import('../cron/hourly/route')
    const res = await POST(post('/api/cron/hourly', '', bearer('cron-secret-123')))
    expect(res.status).toBe(500)
    expect(await res.json()).toMatchObject({ code: 'internal_error' })
    spy.mockRestore()
  })
  it('drain needs the secret and caps the time budget', async () => {
    h.drain.mockResolvedValue({ perQueue: {}, processed: 0, stoppedBy: 'empty', durationMs: 1 })
    const { POST } = await import('../queue/drain/route')
    expect((await POST(post('/api/queue/drain', ''))).status).toBe(401)
    expect(h.drain).not.toHaveBeenCalled()
    const res = await POST(post('/api/queue/drain?budgetMs=999999&batchSize=5', '', bearer('cron-secret-123')))
    expect(res.status).toBe(200)
    expect(h.drain.mock.calls[0]![1]).toMatchObject({ budgetMs: 30_000, batchSize: 5 }) // clamped: leaves room for a 20 s provider call after the deadline
  })
})

describe('webhook signatures use the raw body', () => {
  const raw = '{"id": 1,   "email":"a@b.pk"}' // odd spacing: re-serialising the parsed JSON would change the signature

  it('shopify: base64 HMAC', async () => {
    const { POST } = await import('../webhooks/shopify/route')
    const good = createHmac('sha256', 'shop-secret').update(raw).digest('base64')
    expect((await POST(post('/api/webhooks/shopify', raw, { 'x-shopify-hmac-sha256': 'AAAA', 'x-shopify-topic': 'customers/create' }))).status).toBe(401)
    expect((await POST(post('/api/webhooks/shopify', raw, { 'x-shopify-topic': 'customers/create' }))).status).toBe(401)
    const reserialised = createHmac('sha256', 'shop-secret').update(JSON.stringify(JSON.parse(raw))).digest('base64')
    expect((await POST(post('/api/webhooks/shopify', raw, { 'x-shopify-hmac-sha256': reserialised }))).status).toBe(401)
    expect(h.shopify).not.toHaveBeenCalled()
    const ok = await POST(post('/api/webhooks/shopify', raw, { 'x-shopify-hmac-sha256': good, 'x-shopify-topic': 'customers/create', 'x-shopify-webhook-id': 'w1' }))
    expect(ok.status).toBe(200)
    expect(h.shopify).toHaveBeenCalledWith(expect.anything(), h.db, 'customers/create', { id: 1, email: 'a@b.pk' })
  })
  it('shopify: a handler error becomes 500 so Shopify retries', async () => {
    h.shopify.mockRejectedValue(new Error('db'))
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { POST } = await import('../webhooks/shopify/route')
    const order = '{"id": 1, "total_price": "100.00", "line_items": []}'
    const sig = createHmac('sha256', 'shop-secret').update(order).digest('base64')
    expect((await POST(post('/api/webhooks/shopify', order, { 'x-shopify-hmac-sha256': sig, 'x-shopify-topic': 'orders/create' }))).status).toBe(500)
  })
  it('shopify: the unsigned headers are checked against the signed body (topic family, shop, freshness) and dedupe uses the body, not the webhook id', async () => {
    const { POST } = await import('../webhooks/shopify/route')
    const sign = (b: string) => createHmac('sha256', 'shop-secret').update(b).digest('base64')
    const order = '{"id": 1, "total_price": "100.00", "line_items": []}'
    // an orders payload replayed as another topic family is refused
    expect((await POST(post('/api/webhooks/shopify', order, { 'x-shopify-hmac-sha256': sign(order), 'x-shopify-topic': 'products/delete' }))).status).toBe(400)
    expect((await POST(post('/api/webhooks/shopify', order, { 'x-shopify-hmac-sha256': sign(order), 'x-shopify-topic': 'customers/redact' }))).status).toBe(400)
    // stale deliveries are acknowledged (so Shopify stops) but never processed
    h.shopify.mockClear()
    const old = new Date(Date.now() - 30 * 86_400_000).toISOString()
    expect((await POST(post('/api/webhooks/shopify', order, { 'x-shopify-hmac-sha256': sign(order), 'x-shopify-topic': 'orders/create', 'x-shopify-triggered-at': old }))).status).toBe(200)
    expect(h.shopify).not.toHaveBeenCalled()
    // the dedupe key is derived from the signed body (any webhook-id header is ignored)
    await POST(post('/api/webhooks/shopify', order, { 'x-shopify-hmac-sha256': sign(order), 'x-shopify-topic': 'orders/create', 'x-shopify-webhook-id': 'attacker-chosen' }))
    expect(h.once.mock.calls.at(-1)![2]).toMatch(/^orders\/create:[0-9a-f]{64}$/)
  })
  it('oms: hex HMAC, then schema validation (422)', async () => {
    const { POST } = await import('../webhooks/oms/route')
    const body = JSON.stringify({ stage: 'delivered' }) // missing event_id / order_ref
    const sig = createHmac('sha256', 'oms-secret').update(body).digest('hex')
    expect((await POST(post('/api/webhooks/oms', body, { 'x-oms-signature': 'deadbeef' }))).status).toBe(401)
    const res = await POST(post('/api/webhooks/oms', body, { 'x-oms-signature': sig }))
    expect(res.status).toBe(422)
    expect(await res.json()).toMatchObject({ code: 'validation_failed' })
  })
  it('whatsapp: verify token handshake (GET) and sha256= signature (POST)', async () => {
    const { GET, POST } = await import('../webhooks/whatsapp/route')
    const q = (t: string) => new Request(`http://app.test/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=${t}&hub.challenge=12345`)
    const ok = await GET(q('verify-me'))
    expect(ok.status).toBe(200)
    expect(await ok.text()).toBe('12345')
    expect((await GET(q('wrong'))).status).toBe(403)
    const body = '{"entry":[]}'
    expect((await POST(post('/api/webhooks/whatsapp', body, { 'x-hub-signature-256': 'sha256=00' }))).status).toBe(401)
    const sig = 'sha256=' + createHmac('sha256', 'wa-secret').update(body).digest('hex')
    expect((await POST(post('/api/webhooks/whatsapp', body, { 'x-hub-signature-256': sig }))).status).toBe(200)
  })
  it('sms: signature or ?token=', async () => {
    const { POST } = await import('../webhooks/sms/route')
    const body = '{"id":"x1","status":"delivered"}'
    expect((await POST(post('/api/webhooks/sms', body))).status).toBe(401)
    expect((await POST(post('/api/webhooks/sms?token=wrong', body))).status).toBe(401)
    expect((await POST(post('/api/webhooks/sms?token=sms-secret', body))).status).toBe(200)
    const sig = createHmac('sha256', 'sms-secret').update(body).digest('hex')
    expect((await POST(post('/api/webhooks/sms', body, { 'x-signature': sig }))).status).toBe(200)
  })
})

describe('public API keys', () => {
  it('401 without a key, 401 for an unknown/revoked key, 403 for a missing scope', async () => {
    const { POST } = await import('../v1/events/route')
    const body = JSON.stringify({ name: 'Chatbot Lead Captured', phone: '+923001234567' })
    expect((await POST(post('/api/v1/events', body))).status).toBe(401)
    h.db.select.mockResolvedValueOnce([])
    expect((await POST(post('/api/v1/events', body, bearer('mdz_live_x')))).status).toBe(401)
    h.db.select.mockResolvedValueOnce([{ id: 'k', scopes: ['events:write'], revoked_at: '2026-01-01' }])
    expect((await POST(post('/api/v1/events', body, bearer('mdz_live_x')))).status).toBe(401)
    h.db.select.mockResolvedValueOnce([{ id: 'k', scopes: ['profiles:write'], revoked_at: null }])
    const res = await POST(post('/api/v1/events', body, bearer('mdz_live_x')))
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ code: 'forbidden' })
  })
  it('validates the body (400 invalid JSON, 413 over 100 events) after authenticating', async () => {
    const { POST } = await import('../v1/events/route')
    const key = { id: 'k', scopes: ['events:write'], revoked_at: null }
    h.db.select.mockResolvedValue([key])
    expect((await POST(post('/api/v1/events', '{nope', bearer('k')))).status).toBe(400)
    const many = JSON.stringify({ events: Array.from({ length: 101 }, () => ({ name: 'x', phone: '+923001234567' })) })
    expect((await POST(post('/api/v1/events', many, bearer('k')))).status).toBe(413)
    expect((await POST(post('/api/v1/events', JSON.stringify({ phone: '1' }), bearer('k')))).status).toBe(422)
  })
})

describe('admin endpoints (Settings -> API)', () => {
  it('401 without a session, 403 for a non-admin', async () => {
    const { GET } = await import('../admin/api-keys/route')
    h.session.mockResolvedValue(null)
    expect((await GET(new Request('http://app.test/api/admin/api-keys'))).status).toBe(401)
    h.session.mockResolvedValue({ sub: 'u1', name: 'M', email: 'm@x.pk', role: 'manager' })
    expect((await GET(new Request('http://app.test/api/admin/api-keys'))).status).toBe(403)
  })
  it('creates a key: shown once, only the hash is stored', async () => {
    h.session.mockResolvedValue({ sub: 'u1', name: 'A', email: 'a@x.pk', role: 'admin' })
    h.db.insert.mockImplementation(async (table: string, row: Record<string, unknown>) => [{ id: 'id1', created_at: 't', last_used_at: null, revoked_at: null, ...row, table }])
    const { POST } = await import('../admin/api-keys/route')
    const res = await POST(post('/api/admin/api-keys', JSON.stringify({ name: 'Chatbot', scopes: ['events:write'] })))
    expect(res.status).toBe(201)
    const out = await res.json()
    expect(out.key).toMatch(/^mdz_live_/)
    expect(out.key_hash).toBeUndefined()
    const stored = h.db.insert.mock.calls.find((c) => c[0] === 'api_keys')![1]
    expect(stored.key_hash).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(stored)).not.toContain(out.key)
    expect((await POST(post('/api/admin/api-keys', JSON.stringify({ name: ' ', scopes: [] })))).status).toBe(422)
  })
  it('webhook URLs must be public https', async () => {
    const { isPublicHttpsUrl } = await import('./handlers/settings-api')
    for (const ok of ['https://oms.mendeez.com/hooks/engage', 'https://8.8.8.8/x']) expect(isPublicHttpsUrl(ok), ok).toBe(true)
    for (const bad of ['http://oms.mendeez.com', 'https://localhost/x', 'https://127.0.0.1/x', 'https://10.0.0.5/x', 'https://192.168.1.1', 'https://172.20.0.1', 'https://169.254.169.254/latest', 'https://[::1]/x', 'https://intranet/x', 'https://u:p@oms.mendeez.com', 'ftp://x.com', 'not a url']) expect(isPublicHttpsUrl(bad), bad).toBe(false)
  })
})

describe('error shape helpers', () => {
  it('fail() carries error + code (+ details)', async () => {
    const { fail } = await import('./http')
    expect(await fail(404, 'nope').json()).toEqual({ error: 'nope', code: 'not_found' })
    expect(await fail(422, 'bad', { details: [1] }).json()).toEqual({ error: 'bad', code: 'unprocessable', details: [1] })
  })
})
