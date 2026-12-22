import { beforeEach, describe, expect, it } from 'vitest'
import { MemoryDb } from '../testing/memdb'
import {
  SettingsError, addSuppressed, channelStatus, createEvent, createField, createOccasion, deleteEvent, deleteOccasion, getChannels, getGroup, inviteMember, listActivity, listEvents,
  listOccasions, listSuppressed, listTeam, putChannels, putGroup, removeSuppressed, storeStatus, suppressionCsv, updateMember, updateOccasion, validateGroup,
} from './settings'

let db: MemoryDb
beforeEach(() => {
  db = new MemoryDb()
  db.uniques = { ...db.uniques, custom_field_defs: ['key'], suppression_list: ['type', 'value'], app_users: ['email'], event_definitions: ['name'] }
})

const rejects = async (p: Promise<unknown>, status: number, msg?: RegExp) => {
  const e = await p.then(() => null, (x: unknown) => x)
  expect(e).toBeInstanceOf(SettingsError)
  expect((e as SettingsError).status).toBe(status)
  if (msg) expect((e as SettingsError).message).toMatch(msg)
}

describe('settings groups', () => {
  it('returns defaults until saved, then the stored value', async () => {
    const before = await getGroup(db, 'sending-rules')
    expect(before.stored).toBe(false)
    expect(before.value).toMatchObject({ frequency_cap: { per_day: 1, per_week: 3 }, quiet_hours: { enabled: true, start: '22:00', end: '09:00' } })
    const data = validateGroup('sending-rules', { ...before.value, frequency_cap: { per_day: 2, per_week: 5 } })
    const after = await putGroup(db, 'sending-rules', data, null)
    expect(after.stored).toBe(true)
    expect(after.value.frequency_cap).toEqual({ per_day: 2, per_week: 5 })
    expect(db.rows('settings')).toHaveLength(1)
  })
  it('keeps keys of the stored row that the form does not own', async () => {
    db.rows('settings').push({ key: 'brand_guide', value: { tone: 'warm', secret_extra: 'keep-me' } })
    const g = await getGroup(db, 'brand-guide')
    await putGroup(db, 'brand-guide', validateGroup('brand-guide', { ...g.value, tone: 'direct' }), null)
    expect(db.rows('settings')[0]!.value).toMatchObject({ tone: 'direct', secret_extra: 'keep-me' })
  })
  it('rejects invalid values with a readable 422', () => {
    const base = { frequency_cap: { per_day: 4, per_week: 2 }, quiet_hours: { enabled: true, start: '22:00', end: '09:00' }, timezone: 'Asia/Karachi', smart_send_window_hours: 24, throttle_per_hour: 1000, approval_audience_threshold: 1000, defaults: { frequency_cap: true, quiet_hours: true, smart_send: true } }
    expect(() => validateGroup('sending-rules', base)).toThrow(/daily cap cannot be higher/)
    expect(() => validateGroup('sending-rules', { ...base, frequency_cap: { per_day: 1, per_week: 3 }, quiet_hours: { enabled: true, start: '08:00', end: '08:00' } })).toThrow(/must differ/)
    expect(() => validateGroup('tracking-links', { source: 'x', medium: 'y', campaign: 'z', shortener_domain: 'https://bad.com/path' })).toThrow(/domain/)
    expect(() => validateGroup('brand', { colors: { primary: 'red', accent: '#000000', background: '#ffffff', text: '#111111' }, heading_font: 'a', body_font: 'b', email_header: '', email_footer: '' })).toThrow(/hex/)
    expect(() => validateGroup('nope', {})).toThrow(SettingsError)
  })
  it('voucher rules cannot exceed the discount limits', () => {
    const v = { prefix: 'mdz', max_percent: 20, max_fixed: 1000, default_expiry_days: 5, single_use: true, rules: [{ id: 'a', label: 'Big', prefix: 'big', type: 'percent', amount: 30, expiry_days: 5 }] }
    expect(() => validateGroup('vouchers', v)).toThrow(/above the limit/)
    expect(validateGroup('vouchers', { ...v, rules: [{ ...v.rules[0], amount: 10 }] })).toMatchObject({ prefix: 'MDZ' })
  })
})

describe('channel + store status', () => {
  const env = { WA_PHONE_NUMBER_ID: '1029384756', WA_ACCESS_TOKEN: 'EAAG-super-secret-token', WA_APP_SECRET: 'app-secret-value', SMS_API_URL: 'https://sms.example/api', SMS_API_KEY: 'sms-secret-key-9999', RESEND_API_KEY: 're_secret_123456', EMAIL_FROM_DOMAIN: 'mail.example.com', SHOPIFY_ADMIN_TOKEN: 'shpat_secret', SHOPIFY_SHOP_DOMAIN: 'shop.myshopify.com' }
  it('reports booleans and masked ids only', () => {
    const out = JSON.stringify({ c: channelStatus(env), s: storeStatus(env) })
    for (const secret of ['EAAG-super-secret-token', 'app-secret-value', 'sms-secret-key-9999', 're_secret_123456', 'shpat_secret', '1029384756', 'mail.example.com', 'shop.myshopify.com']) expect(out).not.toContain(secret)
    expect(channelStatus(env).whatsapp).toMatchObject({ configured: true, phoneNumberId: '…4756', webhookReady: false })
    expect(channelStatus(env).sms.configured).toBe(true)
    expect(channelStatus(env).push.configured).toBe(false)
    expect(storeStatus(env).shopify).toMatchObject({ configured: true, shop: '….com' })
  })
  it('treats an empty environment as not configured', () => {
    expect(channelStatus({}).whatsapp).toMatchObject({ configured: false, phoneNumberId: null })
    expect(storeStatus({}).oms.configured).toBe(false)
  })
  it('saves email / sms preferences without dropping other keys of the row', async () => {
    db.rows('settings').push({ key: 'email', value: { from_name: 'Old', bounce_pause_pct: 5 } })
    await putChannels(db, { email: { from_name: 'Mendeez Store', from_local: 'hello', reply_to: '' }, sms: { low_balance_threshold: 100 } }, null)
    expect(db.rows('settings').find((r) => r.key === 'email')!.value).toEqual({ from_name: 'Mendeez Store', from_local: 'hello', reply_to: '', bounce_pause_pct: 5 })
    const c = await getChannels(db, {})
    expect(c.value.sms.low_balance_threshold).toBe(100)
  })
})

describe('custom fields, events, calendar', () => {
  it('creates a field with a derived key and rejects duplicates', async () => {
    expect(await createField(db, { label: 'Preferred size', data_type: 'text' })).toMatchObject({ key: 'preferred_size' })
    await rejects(createField(db, { label: 'preferred  SIZE', data_type: 'number' }), 409)
    await rejects(createField(db, { label: '!!!', data_type: 'text' }), 422)
  })
  it('custom events: case-insensitive duplicates, builtin protected', async () => {
    db.rows('event_definitions').push({ name: 'Page Viewed', properties: [], source: 'system', builtin: true, created_at: 'a' })
    await rejects(createEvent(db, { name: 'page viewed', properties: [] }), 409)
    await createEvent(db, { name: 'Chatbot Lead Captured', properties: ['intent', 'intent'] })
    const l = await listEvents(db)
    expect(l.custom.map((e) => e.name)).toEqual(['Chatbot Lead Captured'])
    expect(l.custom[0]!.properties).toEqual(['intent'])
    await rejects(deleteEvent(db, 'Page Viewed'), 409)
    await deleteEvent(db, 'Chatbot Lead Captured')
    await rejects(deleteEvent(db, 'Chatbot Lead Captured'), 404)
  })
  it('hides and shows occasions without touching the row; builtin cannot be deleted', async () => {
    db.rows('calendar_occasions').push({ id: 'b1', name: 'New Year', date: '2027-01-01', recurring: true, builtin: true })
    const mine = await createOccasion(db, { name: 'Sale', date: '2027-02-01', recurring: false }, null)
    await updateOccasion(db, 'b1', { show: false }, null)
    expect((await listOccasions(db)).find((o) => o.id === 'b1')!.show).toBe(false)
    await updateOccasion(db, 'b1', { show: true }, null)
    expect((await listOccasions(db)).find((o) => o.id === 'b1')!.show).toBe(true)
    await rejects(updateOccasion(db, 'b1', { name: 'x' }, null), 409)
    await rejects(deleteOccasion(db, 'b1', null), 409)
    await deleteOccasion(db, mine.id, null)
    expect(await listOccasions(db)).toHaveLength(1)
  })
})

describe('suppression list', () => {
  it('normalises phone and email, rejects junk and duplicates', async () => {
    expect(await addSuppressed(db, '0300 1234567', null)).toMatchObject({ type: 'phone', value: '+923001234567', reason: 'manual' })
    await rejects(addSuppressed(db, '+92 300 1234567', null), 409, /Already/)
    expect(await addSuppressed(db, ' Ayesha@Example.COM ', null)).toMatchObject({ type: 'email', value: 'ayesha@example.com' })
    await rejects(addSuppressed(db, 'not a number', null), 422)
    const l = await listSuppressed(db, '')
    expect(l.total).toBe(2)
    await removeSuppressed(db, l.items[0]!.id)
    await rejects(removeSuppressed(db, l.items[0]!.id), 404)
  })
  it('CSV export neutralises formulas', async () => {
    db.rows('suppression_list').push({ id: '1', type: 'email', value: '=cmd@x.com', reason: 'manual', at: 't' })
    expect(await suppressionCsv(db)).toContain(`"'=cmd@x.com"`)
  })
})

describe('team', () => {
  const admin = (id: string, active = true) => db.rows('app_users').push({ id, email: `${id}@x.com`, name: id, role: 'admin', active, two_factor_enabled: false, created_at: id })

  it('records an invite as an app_users row and rejects a duplicate email', async () => {
    const r = await inviteMember(db, { email: 'new@x.com', role: 'viewer' })
    expect(r.linked).toBe(false)
    expect(r.member).toMatchObject({ email: 'new@x.com', role: 'viewer', active: true })
    expect((await inviteMember(db, { email: 'linked@x.com', role: 'viewer', auth_user_id: '11111111-1111-4111-8111-111111111111' })).member.id).toBe('11111111-1111-4111-8111-111111111111')
    await rejects(inviteMember(db, { email: 'new@x.com', role: 'admin' }), 409)
    expect(await listTeam(db)).toHaveLength(2)
  })
  it('never demotes or deactivates the last active admin', async () => {
    admin('a1')
    await rejects(updateMember(db, 'a1', { role: 'viewer' }), 409, /at least one active admin/)
    await rejects(updateMember(db, 'a1', { active: false }), 409)
    admin('a2')
    await updateMember(db, 'a1', { role: 'viewer' })
    await rejects(updateMember(db, 'a2', { active: false }), 409)
    await updateMember(db, 'a2', { name: 'Renamed' })
    await rejects(updateMember(db, 'missing', { name: 'x' }), 404)
  })
  it('an inactive admin does not count as an active admin', async () => {
    admin('a1'); admin('a2', false)
    await rejects(updateMember(db, 'a1', { role: 'manager' as never }), 409)
  })
})

describe('activity log', () => {
  it('names the user and filters by kind', async () => {
    db.rows('app_users').push({ id: 'u1', email: 'u1@x.com', name: 'Sana' })
    db.rows('activity_log').push({ id: 1, user_id: 'u1', action: 'send', entity_type: 'campaign', at: '2', detail: {}, ai_generated: false }, { id: 2, user_id: null, action: 'update', entity_type: 'settings', at: '1', detail: { actor: 'admin@x.com' }, ai_generated: false })
    const all = await listActivity(db, 'all')
    expect(all.map((e) => e.user)).toEqual(['Sana', 'admin@x.com'])
    expect(all[0]!.action).toBe('send campaign')
    expect(await listActivity(db, 'send')).toHaveLength(1)
  })
})
