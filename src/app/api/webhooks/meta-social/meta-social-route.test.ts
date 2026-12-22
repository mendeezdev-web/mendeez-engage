// /api/webhooks/meta-social: verification handshake, signature check, and an end-to-end signed delivery. Meta is never called.
import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InboxTestDb } from '@/server/admin/inbox-testdb'

const h = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('server-only', () => ({}))
vi.mock('@/server/db/client', () => ({ getDb: () => h.db }))

const SECRET = 'throwaway-app-secret'
const sign = (raw: string, secret = SECRET) => 'sha256=' + createHmac('sha256', secret).update(raw).digest('hex')
const payload = (mid = 'm_1') => JSON.stringify({ object: 'page', entry: [{ id: 'PAGE1', time: 1, messaging: [{ sender: { id: 'PSID1' }, recipient: { id: 'PAGE1' }, timestamp: Date.now(), message: { mid, text: 'Hello from Messenger' } }] }] })
const post = (raw: string, headers: Record<string, string> = {}) => new Request('http://app.test/api/webhooks/meta-social', { method: 'POST', body: raw, headers: { 'content-type': 'application/json', ...headers } })
const get = (qs: string) => new Request(`http://app.test/api/webhooks/meta-social?${qs}`)

let db: InboxTestDb
const fetchSpy = vi.fn()
beforeEach(async () => {
  db = new InboxTestDb()
  h.db = db
  fetchSpy.mockReset()
  vi.stubGlobal('fetch', fetchSpy)
  for (const k of ['META_PAGE_ACCESS_TOKEN', 'WA_APP_SECRET']) delete process.env[k]
  Object.assign(process.env, { SUPABASE_URL: 'http://localhost:54321', META_APP_SECRET: SECRET, META_SOCIAL_VERIFY_TOKEN: 'verify-me' })
  const { resetEnvCache } = await import('@/server/env')
  resetEnvCache()
})
afterEach(() => { expect(fetchSpy).not.toHaveBeenCalled(); vi.unstubAllGlobals() })

describe('GET handshake', () => {
  it('right token -> 200 with the challenge; wrong or missing token / wrong mode -> 403', async () => {
    const { GET } = await import('./route')
    const ok = await GET(get('hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=987654'))
    expect(ok.status).toBe(200)
    expect(await ok.text()).toBe('987654')
    expect((await GET(get('hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1'))).status).toBe(403)
    expect((await GET(get('hub.mode=subscribe&hub.challenge=1'))).status).toBe(403)
    expect((await GET(get('hub.mode=unsubscribe&hub.verify_token=verify-me&hub.challenge=1'))).status).toBe(403)
  })
  it('an unset verify token never verifies (not even an empty one)', async () => {
    delete process.env.META_SOCIAL_VERIFY_TOKEN
    const { resetEnvCache } = await import('@/server/env')
    resetEnvCache()
    const { GET } = await import('./route')
    expect((await GET(get('hub.mode=subscribe&hub.verify_token=&hub.challenge=1'))).status).toBe(403)
  })
})

describe('POST', () => {
  it('unsigned -> 401, wrong signature -> 401, signature of a different body -> 401; nothing is stored', async () => {
    const { POST } = await import('./route')
    const raw = payload()
    expect((await POST(post(raw))).status).toBe(401)
    expect((await POST(post(raw, { 'x-hub-signature-256': sign(raw, 'other-secret') }))).status).toBe(401)
    expect((await POST(post(raw, { 'x-hub-signature-256': sign(payload('m_other')) }))).status).toBe(401)
    expect(db.rows('customers')).toHaveLength(0)
    expect(db.rows('conversation_messages')).toHaveLength(0)
  })

  it('signed -> 200 and the message is in the inbox; the same delivery again is a no-op', async () => {
    const { POST } = await import('./route')
    const raw = payload()
    const r = await POST(post(raw, { 'x-hub-signature-256': sign(raw) }))
    expect(r.status).toBe(200)
    expect(await r.json()).toEqual({ ok: true, messages: 1, duplicates: 0, receipts: 0 })
    expect(db.rows('conversations')).toEqual([expect.objectContaining({ channel: 'messenger', external_id: 'PSID1', unread: 1 })])
    const again = await POST(post(raw, { 'x-hub-signature-256': sign(raw) }))
    expect(await again.json()).toMatchObject({ messages: 0, duplicates: 1 })
    expect(db.rows('conversation_messages')).toHaveLength(1)
  })

  it('signed but not JSON -> 400; WA_APP_SECRET is used when META_APP_SECRET is not set', async () => {
    const { POST } = await import('./route')
    const junk = 'not json'
    expect((await POST(post(junk, { 'x-hub-signature-256': sign(junk) }))).status).toBe(400)
    delete process.env.META_APP_SECRET
    process.env.WA_APP_SECRET = 'whatsapp-secret'
    const { resetEnvCache } = await import('@/server/env')
    resetEnvCache()
    const raw = payload('m_wa')
    expect((await POST(post(raw, { 'x-hub-signature-256': sign(raw) }))).status).toBe(401) // signed with the old secret
    expect((await POST(post(raw, { 'x-hub-signature-256': sign(raw, 'whatsapp-secret') }))).status).toBe(200)
  })
})
