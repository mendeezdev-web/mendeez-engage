import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDb, DbError, selectAll } from './rest'

const db = createDb({ url: 'https://x.supabase.co/', serviceKey: 'svc' })
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

afterEach(() => vi.unstubAllGlobals())

describe('createDb (PostgREST client)', () => {
  it('sends the service key, never caches, and builds filters', async () => {
    const fetchMock = vi.fn(async () => json([{ id: 1 }]))
    vi.stubGlobal('fetch', fetchMock)
    await db.select('messages', { where: { status: { in: ['queued', 'sending'] }, campaign_id: null, attempts: { gte: 2 } }, order: ['created_at', 'desc'], limit: 5 })
    const calls = fetchMock.mock.calls as unknown as Array<[string, RequestInit]>
    const [url, init] = calls[0]!
    expect(url).toBe(`https://x.supabase.co/rest/v1/messages?select=*&status=in.(${encodeURIComponent('"queued"')},${encodeURIComponent('"sending"')})&campaign_id=is.null&attempts=gte.2&order=created_at.desc&limit=5`)
    expect(init.cache).toBe('no-store')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer svc')
    expect((init.headers as Record<string, string>).apikey).toBe('svc')
  })
  it('calls RPCs with named arguments', async () => {
    const fetchMock = vi.fn(async () => json('abc'))
    vi.stubGlobal('fetch', fetchMock)
    expect(await db.rpc('enqueue_message', { p_row: { a: 1 }, p_delay_seconds: 0 })).toBe('abc')
    const calls = fetchMock.mock.calls as unknown as Array<[string, RequestInit]>
    expect(calls[0]![0]).toBe('https://x.supabase.co/rest/v1/rpc/enqueue_message')
    expect(JSON.parse(calls[0]![1].body as string)).toEqual({ p_row: { a: 1 }, p_delay_seconds: 0 })
  })
  it('turns PostgREST errors into DbError with the Postgres code', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ code: '23505', message: 'duplicate key' }, 409)))
    const err = await db.insert('customers', { phone_e164: '+92' }).catch((e) => e)
    expect(err).toBeInstanceOf(DbError)
    expect(err).toMatchObject({ status: 409, code: '23505' })
  })
  it('refuses to update or delete without a filter', async () => {
    vi.stubGlobal('fetch', vi.fn())
    await expect(db.update('messages', {}, { status: 'x' })).rejects.toThrow(/empty filter/)
    await expect(db.update('messages', { id: undefined }, { status: 'x' })).rejects.toThrow(/undefined filter value/)
    await expect(db.delete('messages', {})).rejects.toThrow(/empty filter/)
  })
  it('selectAll pages through the 1000-row PostgREST cap', async () => {
    const pages = [new Array(1000).fill({ n: 1 }), new Array(250).fill({ n: 1 })]
    const fetchMock = vi.fn(async () => json(pages.shift()))
    vi.stubGlobal('fetch', fetchMock)
    expect(await selectAll(db, 'events')).toHaveLength(1250)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
