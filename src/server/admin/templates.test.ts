import { describe, expect, it, vi } from 'vitest'
import { MemoryDb } from '../testing/memdb'
import { testEnv } from '../testing/env'
import {
  buildWaSubmit, createTemplate, createTemplateSchema, deleteTemplate, duplicateTemplate, listQuerySchema, listTemplates, mapMetaStatus,
  refreshTemplateStatus, submitTemplate, updateTemplate, updateTemplateSchema, WA_NOT_CONFIGURED, type WaApi,
} from './templates'

const mk = (over: Record<string, unknown> = {}) => createTemplateSchema.parse({ channel: 'sms', name: 'Reminder', body: 'Your order is on its way.', ...over })
const waDraft = (over: Record<string, unknown> = {}) => createTemplateSchema.parse({
  channel: 'whatsapp', name: 'order_update', body: 'Hi {{1}}, your order {{2}} has shipped and is on its way to you.',
  variables: [{ key: '1', field: 'first_name', fallback: 'Sam' }, { key: '2', field: 'order_number', fallback: 'A100' }],
  category: 'utility', buttons: [], footer: null, header: { type: 'none', text: '', url: '', filename: '' }, ...over,
})
const fakeWa = (over: Partial<WaApi> = {}): WaApi & { submit: ReturnType<typeof vi.fn>; list: ReturnType<typeof vi.fn> } => ({
  submit: vi.fn(async () => ({ ok: true, id: 'meta-1', status: 'PENDING' })), list: vi.fn(async () => []), ...over,
}) as never
const envWith = testEnv({ WA_BUSINESS_ACCOUNT_ID: 'waba-1' })

describe('schemas', () => {
  it('requires a message for sms and push but not for email', () => {
    expect(createTemplateSchema.safeParse({ channel: 'sms', name: 'x' }).success).toBe(false)
    expect(createTemplateSchema.safeParse({ channel: 'push', name: 'x', body: '  ' }).success).toBe(false)
    expect(createTemplateSchema.safeParse({ channel: 'email', name: 'x' }).success).toBe(true)
  })
  it('cannot set a WhatsApp status from the outside', () => {
    const r = updateTemplateSchema.safeParse({ name: 'x', wa_status: 'approved', status: 'approved' })
    expect(r.success && 'status' in r.data).toBe(false)
    expect(updateTemplateSchema.safeParse({}).success).toBe(false)
  })
  it('caps list paging', () => {
    expect(listQuerySchema.safeParse({ limit: '500' }).success).toBe(false)
    expect(listQuerySchema.parse({}).limit).toBe(24)
  })
})

describe('list / filters', () => {
  it('filters by channel, status, folder and search; counts per channel; empty library is empty', async () => {
    const db = new MemoryDb()
    expect(await listTemplates(db, listQuerySchema.parse({}))).toEqual({ items: [], total: 0, counts: {}, folders: {} })
    await createTemplate(db, mk({ name: 'Flash sale', folder: 'Campaigns' }), null)
    await createTemplate(db, mk({ name: 'Welcome', folder: 'Acquisition', body: 'Welcome aboard' }), null)
    await createTemplate(db, waDraft(), null)
    const all = await listTemplates(db, listQuerySchema.parse({}))
    expect(all.total).toBe(3)
    expect(all.counts).toEqual({ sms: 2, whatsapp: 1 })
    const sms = await listTemplates(db, listQuerySchema.parse({ channel: 'sms', q: 'FLASH' }))
    expect(sms.items.map((i) => i.name)).toEqual(['Flash sale'])
    expect(sms.folders).toEqual({ Campaigns: 1, Acquisition: 1 })
    expect((await listTemplates(db, listQuerySchema.parse({ channel: 'sms', folder: 'Acquisition' }))).total).toBe(1)
    const wa = await listTemplates(db, listQuerySchema.parse({ channel: 'whatsapp', status: 'draft' }))
    expect(wa.items[0]).toMatchObject({ status: 'draft', waTemplateName: null })
    expect((await listTemplates(db, listQuerySchema.parse({ channel: 'whatsapp', status: 'approved' }))).total).toBe(0)
    expect((await listTemplates(db, listQuerySchema.parse({ limit: '2', offset: '2' }))).items).toHaveLength(1)
  })
  it('keeps reusable blocks out of the library and returns their design on request', async () => {
    const db = new MemoryDb()
    await createTemplate(db, mk({ name: 'Plain' }), null)
    await createTemplate(db, createTemplateSchema.parse({ channel: 'email', name: 'Header', isReusableBlock: true, design: { id: 'r1' } }), null)
    expect((await listTemplates(db, listQuerySchema.parse({}))).items.map((i) => i.name)).toEqual(['Plain'])
    const blocks = await listTemplates(db, listQuerySchema.parse({ reusable: 'true', include: 'design' }))
    expect(blocks.items[0]).toMatchObject({ name: 'Header', design: { id: 'r1' } })
  })
})

describe('update rules', () => {
  it('404 for unknown ids, and a plain edit works', async () => {
    const db = new MemoryDb()
    expect(await updateTemplate(db, 'nope', { name: 'x' })).toMatchObject({ ok: false, status: 404 })
    const t = await createTemplate(db, mk(), null)
    const r = await updateTemplate(db, t.id, { body: 'New text', folder: 'Orders' })
    expect(r).toMatchObject({ ok: true, data: { body: 'New text', folder: 'Orders' } })
  })
  it('locks a pending WhatsApp template but still lets it move folders', async () => {
    const db = new MemoryDb()
    const t = await createTemplate(db, waDraft(), null)
    db.rows('templates')[0].wa_status = 'pending'
    expect(await updateTemplate(db, t.id, { body: 'changed' })).toMatchObject({ ok: false, status: 409 })
    expect(await updateTemplate(db, t.id, { folder: 'Orders' })).toMatchObject({ ok: true })
  })
  it('an approved template needs reopen, which makes it a draft again', async () => {
    const db = new MemoryDb()
    const t = await createTemplate(db, waDraft(), null)
    db.rows('templates')[0].wa_status = 'approved'
    expect(await updateTemplate(db, t.id, { body: 'changed' })).toMatchObject({ ok: false, status: 409 })
    const r = await updateTemplate(db, t.id, { body: 'changed', reopen: true })
    expect(r).toMatchObject({ ok: true, data: { status: 'draft' } })
    db.rows('templates')[0].wa_status = 'approved'
    expect(await updateTemplate(db, t.id, { reopen: true })).toMatchObject({ ok: true, data: { status: 'draft' } })
  })
  it('category is WhatsApp only', async () => {
    const db = new MemoryDb()
    const t = await createTemplate(db, mk(), null)
    expect(await updateTemplate(db, t.id, { category: 'utility' })).toMatchObject({ ok: false, status: 422 })
  })
})

describe('duplicate / delete', () => {
  it('a duplicated WhatsApp template is a fresh draft with nothing from Meta', async () => {
    const db = new MemoryDb()
    const t = await createTemplate(db, waDraft(), null)
    Object.assign(db.rows('templates')[0], { wa_status: 'approved', wa_template_name: 'order_update', wa_meta_id: 'm1', wa_reject_reason: 'x' })
    const copy = await duplicateTemplate(db, t.id, null)
    expect(copy).toMatchObject({ name: 'order_update_copy', status: 'draft', waTemplateName: null, waMetaId: null, rejectReason: null })
    expect(await duplicateTemplate(db, 'missing', null)).toBeNull()
  })
  it('deletes and reports unknown ids', async () => {
    const db = new MemoryDb()
    const t = await createTemplate(db, mk(), null)
    expect(await deleteTemplate(db, t.id)).toMatchObject({ ok: true })
    expect(await deleteTemplate(db, t.id)).toMatchObject({ ok: false, status: 404 })
  })
})

describe('WhatsApp submit', () => {
  it('without WA_BUSINESS_ACCOUNT_ID: 409, nothing is sent and the template stays a draft', async () => {
    const db = new MemoryDb()
    const t = await createTemplate(db, waDraft(), null)
    const wa = fakeWa()
    const r = await submitTemplate(db, testEnv(), t.id, wa)
    expect(r).toMatchObject({ ok: false, status: 409, error: WA_NOT_CONFIGURED })
    expect(wa.submit).not.toHaveBeenCalled()
    expect(db.rows('templates')[0].wa_status ?? null).toBeNull()
    expect(await refreshTemplateStatus(db, testEnv(), t.id, wa)).toMatchObject({ ok: false, status: 409, error: WA_NOT_CONFIGURED })
    expect(wa.list).not.toHaveBeenCalled()
  })
  it('submits a valid draft and stores what Meta answers (pending, never approved by us)', async () => {
    const db = new MemoryDb()
    const t = await createTemplate(db, waDraft(), null)
    const wa = fakeWa()
    const r = await submitTemplate(db, envWith, t.id, wa)
    expect(r).toMatchObject({ ok: true, data: { status: 'pending', waTemplateName: 'order_update', waMetaId: 'meta-1' } })
    expect(wa.submit.mock.calls[0][1]).toMatchObject({ name: 'order_update', language: 'en', category: 'UTILITY', bodyExamples: ['Sam', 'A100'] })
    expect(await submitTemplate(db, envWith, t.id, wa)).toMatchObject({ ok: false, status: 409 }) // already pending
  })
  it('only becomes approved when Meta says APPROVED', async () => {
    const db = new MemoryDb()
    const t = await createTemplate(db, waDraft(), null)
    const wa = fakeWa({ submit: vi.fn(async () => ({ ok: true, id: 'm', status: 'APPROVED' })) })
    expect(await submitTemplate(db, envWith, t.id, wa)).toMatchObject({ ok: true, data: { status: 'approved' } })
  })
  it('stops invalid drafts before calling Meta', async () => {
    const db = new MemoryDb()
    const t = await createTemplate(db, waDraft({ name: 'Bad Name', variables: [] }), null)
    const wa = fakeWa()
    const r = await submitTemplate(db, envWith, t.id, wa)
    expect(r).toMatchObject({ ok: false, status: 422 })
    expect(wa.submit).not.toHaveBeenCalled()
  })
  it('keeps the draft when Meta refuses', async () => {
    const db = new MemoryDb()
    const t = await createTemplate(db, waDraft(), null)
    const wa = fakeWa({ submit: vi.fn(async () => ({ ok: false, error: 'Invalid parameter' })) })
    expect(await submitTemplate(db, envWith, t.id, wa)).toMatchObject({ ok: false, status: 502 })
    expect(db.rows('templates')[0].wa_status ?? null).toBeNull()
  })
  it('refuses non-WhatsApp templates', async () => {
    const db = new MemoryDb()
    const t = await createTemplate(db, mk(), null)
    expect(await submitTemplate(db, envWith, t.id, fakeWa())).toMatchObject({ ok: false, status: 422 })
  })
})

describe('WhatsApp refresh', () => {
  it('copies status and rejection reason from Meta', async () => {
    const db = new MemoryDb()
    const t = await createTemplate(db, waDraft(), null)
    Object.assign(db.rows('templates')[0], { wa_template_name: 'order_update', wa_status: 'pending' })
    const wa = fakeWa({ list: vi.fn(async () => [{ id: 'm9', name: 'order_update', language: 'en_US', status: 'REJECTED', rejected_reason: 'INVALID_FORMAT' }]) })
    expect(await refreshTemplateStatus(db, envWith, t.id, wa)).toMatchObject({ ok: true, data: { status: 'rejected', rejectReason: 'INVALID_FORMAT', waMetaId: 'm9' } })
  })
  it('does not touch a draft that was never submitted, and handles Meta being down or silent', async () => {
    const db = new MemoryDb()
    const t = await createTemplate(db, waDraft(), null)
    expect(await refreshTemplateStatus(db, envWith, t.id, fakeWa())).toMatchObject({ ok: false, status: 409 })
    db.rows('templates')[0].wa_template_name = 'order_update'
    expect(await refreshTemplateStatus(db, envWith, t.id, fakeWa())).toMatchObject({ ok: false, status: 404 })
    expect(await refreshTemplateStatus(db, envWith, t.id, fakeWa({ list: vi.fn(async () => { throw new Error('boom') }) }))).toMatchObject({ ok: false, status: 502 })
  })
})

describe('buildWaSubmit / mapMetaStatus', () => {
  it('maps buttons and Urdu', () => {
    const r = buildWaSubmit({
      name: 'cart_ur', language: 'Urdu', wa_category: 'marketing', body: 'آپ کی کارٹ آپ کا انتظار کر رہی ہے، ابھی آرڈر مکمل کریں۔ شکریہ آپ کا۔', footer: 'Reply STOP to unsubscribe', header: null, variables: [],
      buttons: [{ type: 'link', label: 'Cart', value: 'https://mendeez.com/cart' }],
    })
    expect(r).toMatchObject({ ok: true, payload: { language: 'ur', category: 'MARKETING', buttons: [{ type: 'URL', text: 'Cart', url: 'https://mendeez.com/cart' }] } })
  })
  it('rejects media headers it cannot upload', () => {
    const r = buildWaSubmit({ name: 'x_y', language: 'English', wa_category: 'marketing', body: 'Plenty of words here to describe the offer for you.', footer: null, buttons: [], variables: [], header: { type: 'image', url: 'data:' } })
    expect(r.ok).toBe(false)
  })
  it('treats anything but approved / rejected as pending', () => {
    expect([mapMetaStatus('APPROVED'), mapMetaStatus('rejected'), mapMetaStatus('PENDING'), mapMetaStatus('PAUSED')]).toEqual(['approved', 'rejected', 'pending', 'pending'])
  })
})
