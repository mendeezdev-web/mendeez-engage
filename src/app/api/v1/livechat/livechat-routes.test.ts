// Public live-chat endpoints: site key, CORS, the LIVECHAT_ENABLED switch, rate limits, sanitisation and what the polling endpoint may return.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { InboxTestDb } from '@/server/admin/inbox-testdb'
import { clearSettingsCache } from '@/server/lib/settings'
import { LIVECHAT_READ_PER_MIN, LIVECHAT_VISITOR_PER_MIN, LIVECHAT_WRITE_PER_MIN } from './_limits'

const h = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('server-only', () => ({}))
vi.mock('@/server/db/client', () => ({ getDb: () => h.db }))

const KEY = 'pk_test_123'
const ORIGIN = 'https://store.test'
const ANON = 'a1b2c3d4-aaaa-4aaa-8aaa-000000000001'
const ANON2 = 'b1b2c3d4-bbbb-4bbb-8bbb-000000000002'
let db: InboxTestDb

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request('http://app.test/api/v1/livechat/start-or-send', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'text/plain', origin: ORIGIN, 'x-forwarded-for': '203.0.113.7', ...headers } })
const get = (path: string, headers: Record<string, string> = {}) => new Request(`http://app.test/api/v1/livechat/${path}`, { headers: { origin: ORIGIN, 'x-forwarded-for': '203.0.113.7', ...headers } })
const routes = async () => ({ send: await import('./start-or-send/route'), messages: await import('./messages/route'), config: await import('./config/route') })
const msg = (over: Record<string, unknown> = {}) => ({ key: KEY, anonymous_id: ANON, text: 'Hello', client_id: 'c1', ...over })

async function enable(on: boolean) {
  Object.assign(process.env, { SUPABASE_URL: 'http://localhost:54321', LIVECHAT_ENABLED: on ? 'true' : 'false' })
  const { resetEnvCache } = await import('@/server/env')
  resetEnvCache()
}

beforeEach(async () => {
  db = new InboxTestDb()
  h.db = db
  clearSettingsCache()
  await db.insert('settings', { key: 'tracking', value: { public_key: KEY, allowed_origins: [ORIGIN] } })
  await enable(true)
})

describe('authentication and the on/off switch', () => {
  it('config: off by default, on with LIVECHAT_ENABLED=true; wrong key 401', async () => {
    const { config } = await routes()
    await enable(false)
    expect(await (await config.GET(get(`config?key=${KEY}`))).json()).toEqual({ enabled: false })
    await enable(true)
    const ok = await config.GET(get(`config?key=${KEY}`))
    expect(await ok.json()).toEqual({ enabled: true })
    expect(ok.headers.get('access-control-allow-origin')).toBe(ORIGIN)
    expect((await config.GET(get('config?key=wrong'))).status).toBe(401)
    expect((await config.GET(get('config'))).status).toBe(401)
  })

  it('start-or-send and messages: 401 without a valid site key, 404 while live chat is off (nothing is stored)', async () => {
    const { send, messages } = await routes()
    expect((await send.POST(post(msg({ key: 'nope' })))).status).toBe(401)
    expect((await messages.GET(get(`messages?key=nope&anon=${ANON}`))).status).toBe(401)
    await enable(false)
    expect((await send.POST(post(msg()))).status).toBe(404)
    expect((await messages.GET(get(`messages?key=${KEY}&anon=${ANON}`))).status).toBe(404)
    expect(db.rows('conversations')).toHaveLength(0)
    expect(db.rows('customers')).toHaveLength(0)
  })

  it('CORS: only the allowed origin may read the answer; the pre-flight answers 204', async () => {
    const { send } = await routes()
    const ok = await send.POST(post(msg()))
    expect(ok.status).toBe(200)
    expect(ok.headers.get('access-control-allow-origin')).toBe(ORIGIN)
    const evil = await send.POST(post(msg({ client_id: 'c2' }), { origin: 'https://evil.test' }))
    expect(evil.headers.get('access-control-allow-origin')).toBe('null')
    const pre = await send.OPTIONS(new Request('http://app.test/x', { method: 'OPTIONS', headers: { origin: ORIGIN } }))
    expect(pre.status).toBe(204)
  })

  it('validates the body (400 not JSON, 422 bad fields)', async () => {
    const { send } = await routes()
    expect((await send.POST(new Request('http://app.test/x', { method: 'POST', body: 'not json' }))).status).toBe(400)
    expect((await send.POST(post(msg({ anonymous_id: 'short' })))).status).toBe(422)
    expect((await send.POST(post(msg({ text: 'x'.repeat(5001) })))).status).toBe(422)
    expect((await send.POST(post(msg({ text: '<br>  <b></b>' })))).status).toBe(422) // nothing left after stripping
  })
})

describe('sending and reading', () => {
  it('stores a sanitised message and answers only { ok, at }; the poll returns that visitor\'s thread as plain text', async () => {
    const { send, messages } = await routes()
    const r = await send.POST(post(msg({ text: '<b>Salam</b><script>alert(1)</script> آرڈر کہاں ہے؟', name: 'Sana', page_url: 'https://store.test/cart' })))
    expect(r.status).toBe(200)
    const body = await r.json()
    expect(Object.keys(body).sort()).toEqual(['at', 'ok'])
    expect(db.rows('conversation_messages')[0]).toMatchObject({ body: 'Salam آرڈر کہاں ہے؟' })

    const convo = db.rows('conversations')[0]!
    await db.insert('conversation_messages', { conversation_id: convo.id, direction: 'out', sender: 'agent', user_id: '8f14e45f-ceea-467f-a0e6-1f2a3b4c5d6f', body: 'Checking now', created_at: new Date().toISOString() })
    const poll = await (await messages.GET(get(`messages?key=${KEY}&anon=${ANON}`))).json()
    expect(poll.messages.map((m: { from: string; text: string }) => [m.from, m.text])).toEqual([['visitor', 'Salam آرڈر کہاں ہے؟'], ['agent', 'Checking now']])
    expect(poll.open).toBe(true)
    expect(JSON.stringify(poll)).not.toMatch(/8f14e45f|customer|user_id|Sana/)
    // another visitor sees nothing of it
    expect((await (await messages.GET(get(`messages?key=${KEY}&anon=${ANON2}`))).json()).messages).toEqual([])
    expect((await messages.GET(get(`messages?key=${KEY}&anon=x`))).status).toBe(422)
  })

  it('a retried send (same client_id) is stored once', async () => {
    const { send } = await routes()
    await send.POST(post(msg()))
    await send.POST(post(msg()))
    expect(db.rows('conversation_messages')).toHaveLength(1)
  })
})

describe('rate limits (equal to the strictest of the other public endpoints)', () => {
  it('uses the form sign-up limit for writes (30 / min per IP) and the pop-up limit for reads (300 / min)', () => {
    expect(LIVECHAT_WRITE_PER_MIN).toBe(30)
    expect(LIVECHAT_READ_PER_MIN).toBe(300)
    expect(LIVECHAT_VISITOR_PER_MIN).toBeLessThan(LIVECHAT_WRITE_PER_MIN)
  })

  it('the 31st message of one IP in a minute gets 429', async () => {
    const { send } = await routes()
    let last = 0
    for (let i = 0; i < 31; i++) last = (await send.POST(post(msg({ anonymous_id: `${ANON.slice(0, -2)}${String(i).padStart(2, '0')}`, client_id: `c${i}` })))).status
    expect(last).toBe(429)
    expect(db.rows('conversations')).toHaveLength(30)
  })

  it('one visitor cannot flood from rotating IPs: the 21st message of the same anonymous id gets 429', async () => {
    const { send } = await routes()
    const statuses: number[] = []
    for (let i = 0; i < 21; i++) statuses.push((await send.POST(post(msg({ client_id: `c${i}` }), { 'x-forwarded-for': `198.51.100.${i + 1}` }))).status)
    expect(statuses.slice(0, 20).every((s) => s === 200)).toBe(true)
    expect(statuses[20]).toBe(429)
  })

  it('polling has its own, larger bucket: 300 reads pass, the 301st is limited', async () => {
    const { messages } = await routes()
    let last = 0
    for (let i = 0; i < 301; i++) last = (await messages.GET(get(`messages?key=${KEY}&anon=${ANON}`))).status
    expect(last).toBe(429)
  })
})
