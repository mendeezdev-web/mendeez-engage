import { describe, expect, it } from 'vitest'
import { MemoryDb } from '../testing/memdb'
import { testEnv } from '../testing/env'
import {
  AudienceError, createProfile, createSegment, deleteSegment, importChunk, importChunkSchema, listUploads, messageStatus, monthlyTrend, previewImport,
  profileFilters, searchClauses, summarizeMessages, updateProfile, updateSegment, mergeProfiles, listQuerySchema,
} from './audience'
import type { UiRule } from './audience-rules'

const rule = (over: Partial<UiRule> = {}): UiRule => ({ id: 'r1', join: 'and', type: 'attr', attr: 'city', op: 'is', value: 'Lahore', ...over }) as UiRule
const rejects = async (p: Promise<unknown>, status: number) => { await expect(p).rejects.toMatchObject({ status }); await p.catch((e) => expect(e).toBeInstanceOf(AudienceError)) }

describe('list query', () => {
  it('pages server-side: default 50, at most 200', () => {
    expect(listQuerySchema.parse({})).toMatchObject({ limit: 50, offset: 0, sort: 'totalSpent', dir: 'desc' })
    expect(listQuerySchema.safeParse({ limit: '201' }).success).toBe(false)
    expect(listQuerySchema.parse({ limit: '200', offset: '400' })).toMatchObject({ limit: 200, offset: 400 })
  })
  it('turns filters into database conditions', () => {
    expect(profileFilters({ lifecycle: 'active', consent: 'whatsapp', buyer: 'bought', city: 'Lahore', gender: undefined, language: undefined })).toEqual({ lifecycle: 'active', consent_whatsapp: true, total_orders: { gt: 0 }, city: { like: 'Lahore' } })
    expect(profileFilters({ buyer: 'never' } as never)).toEqual({ total_orders: 0 })
  })
  it('search spans name, email and the digits of a phone number', () => {
    expect(searchClauses('Ayesha')).toEqual([['name', 'Ayesha'], ['email', 'Ayesha']])
    expect(searchClauses('0300 123')).toEqual([['name', '0300 123'], ['email', '0300 123'], ['phone', '300123']])
    expect(searchClauses('+92 300 1234567').at(-1)).toEqual(['phone', '3001234567'])
    expect(searchClauses('%,()')).toEqual([])
  })
})

describe('messages on a profile', () => {
  const m = (over: Record<string, unknown> = {}) => ({ id: 'm', channel: 'whatsapp', status: 'sent', purpose_tag: null, campaign_id: 'c1', journey_id: null, sent_at: '2026-12-01T10:00:00Z', queued_at: null, created_at: '2026-12-01T09:59:00Z', delivered_at: null, read_at: null, clicked_at: null, replied_at: null, ...over }) as never
  it('reports the furthest point a message reached', () => {
    expect(messageStatus(m())).toBe('Sent')
    expect(messageStatus(m({ delivered_at: 'x' }))).toBe('Delivered')
    expect(messageStatus(m({ delivered_at: 'x', read_at: 'x' }))).toBe('Opened')
    expect(messageStatus(m({ clicked_at: 'x', read_at: 'x' }))).toBe('Clicked')
    expect(messageStatus(m({ replied_at: 'x' }))).toBe('Replied')
    expect(messageStatus(m({ sent_at: null, status: 'failed' }))).toBe('Failed')
  })
  it('lists one line per campaign or journey and channel, keeping the best status', () => {
    const out = summarizeMessages([m({ id: 'a' }), m({ id: 'b', read_at: 'x', sent_at: '2026-12-02T10:00:00Z' }), m({ id: 'c', campaign_id: null, journey_id: 'j1', channel: 'email' }), m({ id: 'd', campaign_id: null })], { campaigns: new Map([['c1', 'Eid sale']]), journeys: new Map([['j1', 'Welcome']]) })
    expect(out).toHaveLength(2)
    expect(out.find((r) => r.ref === 'c1')).toMatchObject({ name: 'Eid sale', kind: 'campaign', status: 'Opened', sentAt: '2026-12-01T10:00:00Z' })
    expect(out.find((r) => r.ref === 'j1')).toMatchObject({ name: 'Welcome', kind: 'journey', channel: 'email' })
  })
})

describe('monthlyTrend', () => {
  const now = new Date('2026-12-20T00:00:00Z')
  it('has no trend until there are two points', () => {
    expect(monthlyTrend([], now)).toEqual([])
    expect(monthlyTrend([{ day: '2026-12-19', size: 5 }], now)).toEqual([])
  })
  it('takes about one value a month, oldest first', () => {
    const h = [{ day: '2026-07-01', size: 10 }, { day: '2026-09-15', size: 40 }, { day: '2026-11-25', size: 70 }, { day: '2026-12-19', size: 90 }]
    expect(monthlyTrend(h, now)).toEqual([10, 10, 40, 40, 40, 90])
  })
})

describe('profiles', () => {
  it('creates a profile with normalised keys and refuses a second one for the same person', async () => {
    const db = new MemoryDb()
    const { id } = await createProfile(db, { phone: '0300 1234567', email: 'A@B.com', name: 'Ayesha', city: 'Lahore' })
    expect(db.rows('customers')[0]).toMatchObject({ id, phone_e164: '+923001234567', email: 'a@b.com', name: 'Ayesha' })
    await rejects(createProfile(db, { phone: '+92 300 1234567' }), 409)
    await rejects(createProfile(db, { name: 'No keys' }), 422)
    await rejects(createProfile(db, { phone: '12345' }), 422)
    await rejects(createProfile(db, { email: 'not-an-email' }), 422)
    expect(db.rows('customers')).toHaveLength(1)
  })

  it('updates fields and identity keys, and will not steal another customer\'s phone', async () => {
    const db = new MemoryDb()
    const a = await createProfile(db, { phone: '0300 1111111' })
    const b = await createProfile(db, { phone: '0300 2222222' })
    await updateProfile(db, a.id, { name: 'Ayesha', city: null, custom: { 'Preferred size': 'M' }, email: 'Ayesha@Example.com' })
    expect(db.rows('customers').find((c) => c.id === a.id)).toMatchObject({ name: 'Ayesha', city: null, email: 'ayesha@example.com', custom: { 'Preferred size': 'M' } })
    expect(db.rows('customer_identities').some((i) => i.customer_id === a.id && i.type === 'email' && i.value === 'ayesha@example.com')).toBe(true)
    await rejects(updateProfile(db, a.id, { phone: '0300 2222222' }), 409)
    await rejects(updateProfile(db, a.id, { phone: 'abc' }), 422)
    await rejects(updateProfile(db, 'missing', { name: 'x' }), 404)
    expect(b.id).not.toBe(a.id)
  })

  it('merge refuses nonsense before touching anything', async () => {
    const db = new MemoryDb()
    const a = await createProfile(db, { phone: '0300 1111111' })
    await rejects(mergeProfiles(db, a.id, { secondaryId: a.id }, null), 422)
    await rejects(mergeProfiles(db, a.id, { secondaryId: '00000000-0000-4000-8000-000000000000' }, null), 404)
    expect(db.rpcCalls.filter((c) => c.fn === 'merge_customers')).toHaveLength(0)
  })
})

describe('CSV import', () => {
  const mapping = { Name: 'name', Mobile: 'phone', Mail: 'email', Size: 'custom.Preferred size' } as const
  const rows = [
    { Name: 'Ayesha', Mobile: '0300 1111111', Mail: 'a@x.com', Size: 'M' },
    { Name: 'Bilal', Mobile: '0300 2222222', Mail: '', Size: 'L' },
    { Name: 'Bilal again', Mobile: '+92 300 2222222', Mail: '', Size: '' },
    { Name: 'Broken', Mobile: '12', Mail: '', Size: '' },
  ]

  it('previews without writing: new, duplicate in file, error, existing', async () => {
    const db = new MemoryDb()
    await createProfile(db, { phone: '0300 1111111' })
    const before = JSON.stringify([...db.tables.entries()])
    const p = await previewImport(db, { rows, mapping: { ...mapping }, existing: 'update' })
    expect(p.summary).toEqual({ new: 1, updated: 1, skipped: 0, duplicates: 1, errors: 1 })
    expect(p.lines.map((l) => [l.line, l.status])).toEqual([[2, 'updated'], [3, 'new'], [4, 'duplicate'], [5, 'error']])
    expect(JSON.stringify([...db.tables.entries()])).toBe(before)
    const skip = await previewImport(db, { rows, mapping: { ...mapping }, existing: 'skip' })
    expect(skip.summary).toMatchObject({ new: 1, skipped: 1 })
  })

  it('imports in chunks, records consent and one upload record, and keeps file line numbers on errors', async () => {
    const db = new MemoryDb()
    const base = { mapping: { ...mapping }, existing: 'update' as const, fileName: 'eid.csv', source: 'Eid outlet sheet', consent: { whatsapp: true, sms: false, email: false, push: false, popup: false } }
    const actor = { id: null, email: 'admin@mendeez.com' }
    const first = importChunkSchema.parse({ ...base, rows: [rows[0], { ...rows[3] }], lines: [2, 9], initial: { total: 4, skipped: 0, duplicates: 1, errors: 1 } })
    const r1 = await importChunk(db, first, actor)
    expect(r1.summary).toMatchObject({ new: 1, errors: 1 })
    expect(r1.errors).toEqual([{ line: 9, error: expect.stringContaining('invalid phone') }])
    expect(r1.done).toBe(false)
    const r2 = await importChunk(db, { ...importChunkSchema.parse({ ...base, rows: [rows[1]], lines: [3], last: true }), uploadId: r1.uploadId }, actor) // the test db hands out non-uuid ids
    expect(r2.done).toBe(true)
    expect(db.rows('customers')).toHaveLength(2)
    expect(db.rows('consents').filter((c) => c.channel === 'whatsapp' && c.status === 'opted_in')).toHaveLength(2)
    expect(db.rows('consents').some((c) => c.channel === 'sms')).toBe(false)
    expect(db.rows('custom_field_defs').map((d) => d.key)).toEqual(['Preferred size'])
    expect(db.rows('customers').find((c) => c.name === 'Ayesha')?.custom).toEqual({ 'Preferred size': 'M' })
    const [u] = await listUploads(db)
    expect(u).toMatchObject({ file: 'eid.csv', by: 'admin@mendeez.com', rows: 4, created: 2, errors: 2, source: 'Eid outlet sheet', status: 'completed with errors' })
    expect(db.rows('uploads')).toHaveLength(1)
  })

  it('refuses a chunk for an upload that is not in progress, and mismatched lines', async () => {
    const db = new MemoryDb()
    const body = { mapping: { ...mapping }, existing: 'update' as const, fileName: 'x.csv', source: 's', consent: { whatsapp: false, sms: false, email: false, push: false, popup: false } }
    await rejects(importChunk(db, importChunkSchema.parse({ ...body, rows: [rows[0]], lines: [2], uploadId: '00000000-0000-4000-8000-000000000000' }), { id: null, email: 'a' }), 404)
    expect(importChunkSchema.safeParse({ ...body, rows: [rows[0]], lines: [] }).success).toBe(false)
    expect(importChunkSchema.safeParse({ ...body, rows: [rows[0]], lines: [2], source: ' ' }).success).toBe(false)
    expect(importChunkSchema.safeParse({ ...body, mapping: { Name: 'password' }, rows: [rows[0]], lines: [2] }).success).toBe(false)
  })
})

describe('segments', () => {
  const env = testEnv()
  const mk = () => { const db = new MemoryDb(); db.defaults.segments = () => ({ size: 0, reach: {}, is_prebuilt: false, updated_at: new Date().toISOString(), last_refreshed_at: null }); return db }

  it('saves rules as JSON with the builder list, counts on the server, and refuses a duplicate name', async () => {
    const db = mk()
    const seg = await createSegment(env, db, { name: 'Lahore buyers', description: 'd', rules: [rule()] }, null)
    expect(seg).toMatchObject({ name: 'Lahore buyers', prebuilt: false, size: 0, reach: { whatsapp: 0, email: 0 } })
    expect(seg.rules).toEqual([rule()])
    const stored = db.rows('segments')[0]!.rules as { op: string; items: unknown[]; ui: unknown[] }
    expect(stored).toMatchObject({ op: 'and', items: [{ kind: 'attribute', field: 'city', op: 'eq', value: 'Lahore' }], ui: [rule()] })
    await rejects(createSegment(env, db, { name: 'lahore BUYERS', description: '', rules: [rule()] }, null), 409)
  })

  it('updates custom segments, never ready-made ones, and rejects loops', async () => {
    const db = mk()
    const a = await createSegment(env, db, { name: 'A', description: '', rules: [rule()] }, null)
    const b = await createSegment(env, db, { name: 'B', description: '', rules: [rule({ id: 'r2', type: 'segment', segmentId: a.id } as never)] }, null)
    const upd = await updateSegment(env, db, a.id, { name: 'A2', description: '', rules: [rule({ value: 'Karachi' })] })
    expect(upd.name).toBe('A2')
    await rejects(updateSegment(env, db, a.id, { name: 'A2', description: '', rules: [rule({ id: 'r2', type: 'segment', segmentId: b.id } as never)] }), 422)
    await rejects(updateSegment(env, db, a.id, { name: 'A2', description: '', rules: [rule({ id: 'r2', type: 'segment', segmentId: a.id } as never)] }), 422)
    db.rows('segments').push({ id: 'pre', name: 'VIP', rules: { op: 'and', items: [] }, is_prebuilt: true, size: 0, reach: {}, updated_at: 'x' })
    await rejects(updateSegment(env, db, 'pre', { name: 'VIP', description: '', rules: [rule()] }), 403)
    await rejects(deleteSegment(db, 'pre'), 403)
  })

  it('will not delete a segment another segment uses, and unsupported rules are refused', async () => {
    const db = mk()
    const a = await createSegment(env, db, { name: 'A', description: '', rules: [rule()] }, null)
    const b = await createSegment(env, db, { name: 'B', description: '', rules: [rule({ id: 'r2', type: 'segment', segmentId: a.id } as never)] }, null)
    await expect(deleteSegment(db, a.id)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('“B”') })
    await deleteSegment(db, b.id)
    await deleteSegment(db, a.id)
    expect(db.rows('segments')).toHaveLength(0)
    await expect(createSegment(env, db, { name: 'Bad', description: '', rules: [rule({ attr: 'last_order', op: 'exactly', value: '3' })] }, null)).rejects.toThrow()
    expect(db.rows('segments')).toHaveLength(0)
  })
})
