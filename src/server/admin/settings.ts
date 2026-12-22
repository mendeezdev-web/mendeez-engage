// Settings screens -> database. Pure functions over the Db interface (routes under src/app/api/admin/settings|team call these).
//
//  * Simple groups (brand, consent, sending rules ...) live in the key/value table `settings`; the group registry below holds the
//    zod schema and the defaults used until a row exists. A PUT replaces the keys the form owns and keeps any other key of the row.
//  * Lists (custom fields, custom events, calendar, suppression list, team) use their own tables.
//  * Channel / store connection status is derived from which environment variables are set. Secret values never leave the server:
//    only booleans and masked ids are returned.
import { z } from 'zod'
import { isUniqueViolation, type Db } from '../db/rest'
import { DEFAULT_RULES } from '../core/gate'
import { DEFAULT_UTM } from '../core/links'
import { DEFAULT_VOUCHERS } from '../core/discount'
import { normalizeEmail, normalizePkPhone } from '../lib/phone'
import { clearSettingsCache } from '../lib/settings'
import { liveChatEnvOverride } from './inbox-livechat'

/** An error the route should answer with `status` and a message the user can read. */
export class SettingsError extends Error {
  constructor(public status: 400 | 404 | 409 | 422, message: string) {
    super(message)
    this.name = 'SettingsError'
  }
}

type Json = Record<string, unknown>
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

/** defaults overlaid with the stored value; nested objects merge, arrays and scalars replace. */
export function deepMerge<T>(defaults: T, stored: unknown): T {
  if (!isObj(defaults) || !isObj(stored)) return (stored === undefined || stored === null ? defaults : stored) as T
  const out: Json = { ...defaults }
  for (const [k, v] of Object.entries(stored)) out[k] = isObj(out[k]) && isObj(v) ? deepMerge(out[k], v) : v
  return out as T
}

// ---------------------------------------------------------------- simple groups (table `settings`)
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'use HH:MM, for example 22:00')
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'use a hex colour like #1f2937')
const words = z.array(z.string().trim().min(1).max(60)).max(50)
const host = z.string().trim().toLowerCase().max(120).refine((v) => v === '' || /^(?=.{1,120}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(v), 'enter a domain like go.yourbrand.com (no https://, no path)')
const int = (min: number, max: number) => z.number().int().min(min).max(max)

const brand = z.object({
  colors: z.object({ primary: hex, accent: hex, background: hex, text: hex }),
  heading_font: z.string().trim().min(1).max(60),
  body_font: z.string().trim().min(1).max(60),
  email_header: z.string().trim().max(200),
  email_footer: z.string().trim().max(1000),
})

const brandGuide = z.object({
  tone: z.string().trim().min(1, 'tone should not be empty').max(200),
  emoji_policy: z.string().trim().min(1, 'emoji policy should not be empty').max(200),
  use: words,
  avoid: words,
  max_discount_percent: int(1, 90),
  guidance: z.string().trim().max(2000),
})

const consent = z.object({
  sources: z.object({ checkout: z.boolean(), popup: z.boolean(), whatsapp: z.boolean(), outlet: z.boolean(), csv: z.boolean() }),
  unsubscribe: z.object({
    heading: z.string().trim().min(1, 'heading should not be empty').max(200),
    message: z.string().trim().min(1, 'message should not be empty').max(1000),
    stop_line: z.string().trim().min(1, 'opt-out line should not be empty').max(200),
  }),
})

const sendingRules = z.object({
  frequency_cap: z.object({ per_day: int(1, 20), per_week: int(1, 50) }).refine((c) => c.per_day <= c.per_week, 'daily cap cannot be higher than the weekly cap'),
  quiet_hours: z.object({ enabled: z.boolean(), start: hhmm, end: hhmm }).refine((q) => q.start !== q.end, 'quiet hours start and end must differ'),
  timezone: z.string().trim().min(1).max(60),
  smart_send_window_hours: int(1, 72),
  throttle_per_hour: int(1, 1_000_000),
  approval_audience_threshold: int(1, 10_000_000),
  defaults: z.object({ frequency_cap: z.boolean(), quiet_hours: z.boolean(), smart_send: z.boolean() }),
})

const trackingLinks = z.object({
  source: z.string().trim().min(1, 'source should not be empty').max(100),
  medium: z.string().trim().min(1, 'medium should not be empty').max(100),
  campaign: z.string().trim().min(1, 'campaign naming should not be empty').max(100),
  shortener_domain: host,
})

const voucherRule = z.object({
  id: z.string().min(1).max(40),
  label: z.string().trim().min(1, 'rule name should not be empty').max(60),
  prefix: z.string().regex(/^[A-Za-z0-9]{2,8}$/, 'prefix must be 2 to 8 letters or digits').transform((p) => p.toUpperCase()),
  type: z.enum(['percent', 'fixed']),
  amount: z.number().positive().max(1_000_000),
  expiry_days: int(1, 365),
})
const vouchers = z.object({
  prefix: z.string().regex(/^[A-Za-z0-9]{2,8}$/, 'prefix must be 2 to 8 letters or digits').transform((p) => p.toUpperCase()),
  max_percent: z.number().min(1).max(100),
  max_fixed: z.number().min(1).max(10_000_000),
  default_expiry_days: int(1, 365),
  single_use: z.boolean(),
  rules: z.array(voucherRule).max(50),
}).superRefine((v, ctx) => {
  v.rules.forEach((r, i) => {
    const limit = r.type === 'percent' ? v.max_percent : v.max_fixed
    if (r.amount > limit) ctx.addIssue({ code: 'custom', path: ['rules', i, 'amount'], message: `${r.label} is above the limit of ${limit}${r.type === 'percent' ? '%' : ''}` })
  })
})

const website = z.object({
  push_prompt: z.object({ enabled: z.boolean(), text: z.string().trim().min(1, 'prompt text should not be empty').max(200), pages: z.enum(['all', 'product', 'collection', 'cart']), delay_seconds: int(0, 600) }),
  popup: z.object({ format: z.enum(['center', 'full', 'slide', 'top', 'bottom', 'teaser']), frequency: z.enum(['visitor', 'session', 'days']), max_closes: int(1, 20), hide_after_signup: z.boolean() }),
})

interface GroupDef { key: string; schema: z.ZodType; defaults: Json }

export const GROUPS: Record<string, GroupDef> = {
  brand: {
    key: 'brand', schema: brand,
    defaults: { colors: { primary: '#1f2937', accent: '#b45309', background: '#ffffff', text: '#111827' }, heading_font: 'Inter', body_font: 'Inter', email_header: 'Mendeez', email_footer: 'You are receiving this because you opted in.' },
  },
  'brand-guide': {
    key: 'brand_guide', schema: brandGuide,
    defaults: { tone: 'warm, concise', emoji_policy: 'max one per message', use: [], avoid: [], max_discount_percent: 20, guidance: '' },
  },
  consent: {
    key: 'consent', schema: consent,
    defaults: {
      sources: { checkout: true, popup: true, whatsapp: true, outlet: true, csv: false },
      unsubscribe: { heading: 'You have been unsubscribed', message: 'You will no longer receive marketing messages. You will still get order updates for any orders you place.', stop_line: 'Reply STOP to unsubscribe' },
    },
  },
  'sending-rules': { key: 'sending_rules', schema: sendingRules, defaults: { ...DEFAULT_RULES, defaults: { frequency_cap: true, quiet_hours: true, smart_send: true } } },
  'tracking-links': { key: 'utm', schema: trackingLinks, defaults: { ...DEFAULT_UTM } },
  vouchers: { key: 'vouchers', schema: vouchers, defaults: { ...DEFAULT_VOUCHERS, rules: [] } },
  // the on/off switch for the website chat widget (the LIVECHAT_ENABLED environment variable overrides it; see inbox-livechat.ts)
  livechat: { key: 'livechat', schema: z.object({ enabled: z.boolean() }), defaults: { enabled: false } },
  website: {
    key: 'website', schema: website,
    defaults: {
      push_prompt: { enabled: true, text: 'Get notified about new arrivals and sales', pages: 'all', delay_seconds: 10 },
      popup: { format: 'center', frequency: 'session', max_closes: 3, hide_after_signup: true },
    },
  },
}

export const isGroup = (name: string): boolean => Object.hasOwn(GROUPS, name)

export interface GroupValue { value: Json; stored: boolean; updated_at: string | null }

async function readRow(db: Db, key: string) {
  const [row] = await db.select<{ value: Json; updated_at: string }>('settings', { where: { key }, limit: 1 })
  return row
}

export async function getGroup(db: Db, name: string): Promise<GroupValue> {
  const g = GROUPS[name]
  if (!g) throw new SettingsError(404, 'unknown settings group')
  const row = await readRow(db, g.key)
  return { value: deepMerge(g.defaults, row?.value), stored: !!row, updated_at: row?.updated_at ?? null }
}

export function validateGroup(name: string, body: unknown): Json {
  const g = GROUPS[name]
  if (!g) throw new SettingsError(404, 'unknown settings group')
  const r = g.schema.safeParse(body)
  if (!r.success) throw new SettingsError(422, `invalid request: ${r.error.issues.slice(0, 3).map((i) => `${i.path.join('.') || 'body'} ${i.message}`).join('; ')}`)
  return r.data as Json
}

/** Saves the form-owned keys; keys of the stored row the form does not know about (set by other parts of the system) are kept. */
export async function putGroup(db: Db, name: string, data: Json, userId: string | null): Promise<GroupValue> {
  const g = GROUPS[name]
  if (!g) throw new SettingsError(404, 'unknown settings group')
  const existing = (await readRow(db, g.key))?.value ?? {}
  await db.insert('settings', { key: g.key, value: { ...existing, ...data }, updated_by: userId }, { onConflict: 'key' })
  clearSettingsCache()
  return getGroup(db, name)
}

// ---------------------------------------------------------------- channel + store connection status (from environment variables)
export type EnvLike = Record<string, string | undefined>
const has = (env: EnvLike, k: string) => !!env[k]?.trim()
/** "…1234": enough to recognise an id, never enough to use it. */
export const mask = (v: string | undefined): string | null => {
  const s = v?.trim()
  return s ? `…${s.slice(-4)}` : null
}

export function channelStatus(env: EnvLike) {
  return {
    whatsapp: {
      configured: has(env, 'WA_PHONE_NUMBER_ID') && has(env, 'WA_ACCESS_TOKEN'),
      phoneNumberId: mask(env.WA_PHONE_NUMBER_ID), businessAccountId: mask(env.WA_BUSINESS_ACCOUNT_ID),
      webhookReady: has(env, 'WA_VERIFY_TOKEN') && has(env, 'WA_APP_SECRET'),
    },
    sms: {
      configured: has(env, 'SMS_API_URL') && has(env, 'SMS_API_KEY'),
      senderIdSet: has(env, 'SMS_SENDER_ID'), webhookReady: has(env, 'SMS_WEBHOOK_SECRET'),
    },
    email: {
      provider: env.EMAIL_PROVIDER === 'ses' ? 'ses' : 'resend',
      configured: (env.EMAIL_PROVIDER === 'ses' ? has(env, 'SES_ACCESS_KEY_ID') && has(env, 'SES_SECRET_ACCESS_KEY') : has(env, 'RESEND_API_KEY')) && has(env, 'EMAIL_FROM_DOMAIN'),
      domain: mask(env.EMAIL_FROM_DOMAIN),
      webhookReady: env.EMAIL_PROVIDER === 'ses' ? has(env, 'SES_WEBHOOK_TOKEN') : has(env, 'RESEND_WEBHOOK_SECRET'),
    },
    push: {
      configured: has(env, 'FCM_PROJECT_ID') && has(env, 'FCM_CLIENT_EMAIL') && has(env, 'FCM_PRIVATE_KEY'),
      projectId: mask(env.FCM_PROJECT_ID),
    },
    // reply-only inbox channels (customer writes first): Meta Messenger Platform webhook + Page token, and the on-site chat switch
    messenger: {
      configured: has(env, 'META_PAGE_ACCESS_TOKEN') && has(env, 'META_PAGE_ID'),
      pageId: mask(env.META_PAGE_ID), webhookReady: has(env, 'META_SOCIAL_VERIFY_TOKEN') && (has(env, 'META_APP_SECRET') || has(env, 'WA_APP_SECRET')),
    },
    instagram: {
      configured: has(env, 'META_PAGE_ACCESS_TOKEN') && has(env, 'IG_BUSINESS_ACCOUNT_ID'),
      accountId: mask(env.IG_BUSINESS_ACCOUNT_ID), webhookReady: has(env, 'META_SOCIAL_VERIFY_TOKEN') && (has(env, 'META_APP_SECRET') || has(env, 'WA_APP_SECRET')),
    },
    livechat: { override: liveChatEnvOverride(env) }, // 'on' / 'off' = forced by the server environment, null = the dashboard switch decides
  }
}

export function storeStatus(env: EnvLike) {
  return {
    shopify: { configured: has(env, 'SHOPIFY_SHOP_DOMAIN') && has(env, 'SHOPIFY_ADMIN_TOKEN'), shop: mask(env.SHOPIFY_SHOP_DOMAIN), webhookReady: has(env, 'SHOPIFY_WEBHOOK_SECRET') },
    oms: { configured: has(env, 'OMS_BASE_URL') && has(env, 'OMS_API_KEY'), webhookReady: has(env, 'OMS_WEBHOOK_SECRET') },
    gtech: { configured: has(env, 'GTECH_BASE_URL') && has(env, 'GTECH_API_KEY') },
  }
}

/** Latest health snapshot per provider (WhatsApp quality, SMS balance, domain authentication ...). */
async function providerHealth(db: Db) {
  const rows = await db.select<{ provider: string; ok: boolean; checked_at: string }>('provider_health', { order: ['checked_at', 'desc'], limit: 60, columns: 'provider,ok,checked_at' })
  const latest = new Map<string, { ok: boolean; checked_at: string }>()
  for (const r of rows) if (!latest.has(r.provider)) latest.set(r.provider, { ok: r.ok, checked_at: r.checked_at })
  return Object.fromEntries(latest)
}

const channelPrefs = z.object({
  email: z.object({ from_name: z.string().trim().min(1, 'from name should not be empty').max(100), from_local: z.string().trim().regex(/^[a-z0-9._-]{1,64}$/i, 'letters, digits . _ - only'), reply_to: z.union([z.literal(''), z.string().trim().toLowerCase().email()]) }),
  sms: z.object({ low_balance_threshold: z.number().min(0).max(100_000_000) }),
})
export const channelPrefsSchema = channelPrefs
const CHANNEL_DEFAULTS = { email: { from_name: 'Mendeez', from_local: 'hello', reply_to: '' }, sms: { low_balance_threshold: 5000 } }

export async function getChannels(db: Db, env: EnvLike) {
  const [email, sms] = await Promise.all([readRow(db, 'email'), readRow(db, 'sms')])
  const value = {
    email: { ...CHANNEL_DEFAULTS.email, ...pick(email?.value, ['from_name', 'from_local', 'reply_to']) },
    sms: { ...CHANNEL_DEFAULTS.sms, ...pick(sms?.value, ['low_balance_threshold']) },
  }
  return { value, stored: !!(email || sms), updated_at: null, status: channelStatus(env), health: await providerHealth(db) }
}

export async function putChannels(db: Db, data: z.infer<typeof channelPrefs>, userId: string | null) {
  for (const key of ['email', 'sms'] as const) {
    const existing = (await readRow(db, key))?.value ?? {}
    await db.insert('settings', { key, value: { ...existing, ...data[key] }, updated_by: userId }, { onConflict: 'key' })
  }
  clearSettingsCache()
}

function pick(v: unknown, keys: string[]): Json {
  const out: Json = {}
  if (isObj(v)) for (const k of keys) if (v[k] !== undefined) out[k] = v[k]
  return out
}

export async function getStore(db: Db, env: EnvLike) {
  const [sync, shopify] = await Promise.all([
    db.select<{ key: string; updated_at: string }>('sync_state', { columns: 'key,updated_at', order: ['updated_at', 'desc'], limit: 50 }),
    readRow(db, 'shopify'),
  ])
  const last = (re: RegExp) => sync.find((s) => re.test(s.key))?.updated_at ?? null
  return {
    status: storeStatus(env),
    last_sync: {
      shopify: (shopify?.value.last_sync_at as string | null | undefined) ?? last(/shopify/i),
      oms: last(/oms/i),
      gtech: last(/gtech/i),
    },
  }
}

export async function getWebsiteMeta(db: Db) {
  const row = await readRow(db, 'tracking')
  const pk = row?.value.public_key
  return { public_key: typeof pk === 'string' ? pk : null, allowed_origins: Array.isArray(row?.value.allowed_origins) ? (row?.value.allowed_origins as string[]) : [] }
}

// ---------------------------------------------------------------- custom profile fields
export const FIELD_TYPES = ['text', 'number', 'date', 'boolean'] as const
export const fieldSchema = z.object({ label: z.string().trim().min(1, 'field name should not be empty').max(60), data_type: z.enum(FIELD_TYPES).default('text') })
export const fieldKey = (label: string) => label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40)

export const listFields = (db: Db) => db.select<{ key: string; label: string; data_type: string; created_at: string }>('custom_field_defs', { order: ['created_at', 'asc'], limit: 500 })

export async function createField(db: Db, input: z.infer<typeof fieldSchema>) {
  const key = fieldKey(input.label)
  if (!key) throw new SettingsError(422, 'field name needs at least one letter or digit')
  try {
    const [row] = await db.insert<{ key: string; label: string; data_type: string; created_at: string }>('custom_field_defs', { key, label: input.label, data_type: input.data_type })
    return row!
  } catch (e) {
    if (isUniqueViolation(e)) throw new SettingsError(409, 'A field with this key already exists')
    throw e
  }
}

export async function deleteField(db: Db, key: string) {
  const [row] = await db.select<{ key: string; label: string }>('custom_field_defs', { where: { key }, limit: 1 })
  if (!row) throw new SettingsError(404, 'field not found')
  await db.delete('custom_field_defs', { key })
  return row
}

// ---------------------------------------------------------------- custom events (event_definitions)
export const eventSchema = z.object({
  name: z.string().trim().min(1, 'event name should not be empty').max(80),
  properties: z.array(z.string().trim().regex(/^[A-Za-z0-9_.-]{1,50}$/, 'property names use letters, digits and _ . -')).max(30).default([]),
})
interface EventDef { name: string; properties: string[]; source: string; builtin: boolean; created_at: string }

export async function listEvents(db: Db) {
  const all = await db.select<EventDef>('event_definitions', { order: ['created_at', 'asc'], limit: 500 })
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString()
  const custom = all.filter((e) => !e.builtin)
  const counts = await Promise.all(custom.map((e) => db.count('events', { name: e.name, occurred_at: { gte: since } }).catch(() => null)))
  return { names: all.map((e) => e.name), custom: custom.map((e, i) => ({ ...e, last_30_days: counts[i] ?? null })) }
}

export async function createEvent(db: Db, input: z.infer<typeof eventSchema>) {
  const existing = await db.select<{ name: string }>('event_definitions', { columns: 'name', limit: 1000 })
  if (existing.some((e) => e.name.toLowerCase() === input.name.toLowerCase())) throw new SettingsError(409, 'An event with this name already exists')
  const [row] = await db.insert<EventDef>('event_definitions', { name: input.name, properties: [...new Set(input.properties)], source: 'api', builtin: false })
  return row!
}

export async function deleteEvent(db: Db, name: string) {
  const [row] = await db.select<EventDef>('event_definitions', { where: { name }, limit: 1 })
  if (!row) throw new SettingsError(404, 'event not found')
  if (row.builtin) throw new SettingsError(409, 'Built-in events cannot be deleted')
  await db.delete('event_definitions', { name })
  return row
}

// ---------------------------------------------------------------- calendar occasions
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'pick a valid date').refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), 'pick a valid date')
export const occasionSchema = z.object({ name: z.string().trim().min(1, 'name should not be empty').max(100), date: isoDate, recurring: z.boolean().default(false) })
export const occasionPatchSchema = z.object({ show: z.boolean().optional(), name: z.string().trim().min(1).max(100).optional(), date: isoDate.optional(), recurring: z.boolean().optional() })
  .refine((b) => Object.keys(b).length > 0, 'nothing to update')
interface Occasion { id: string; name: string; date: string; recurring: boolean; builtin: boolean }

async function hiddenOccasions(db: Db): Promise<string[]> {
  const h = (await readRow(db, 'calendar'))?.value.hidden
  return Array.isArray(h) ? h.filter((x): x is string => typeof x === 'string') : []
}
async function setHidden(db: Db, hidden: string[], userId: string | null) {
  const existing = (await readRow(db, 'calendar'))?.value ?? {}
  await db.insert('settings', { key: 'calendar', value: { ...existing, hidden }, updated_by: userId }, { onConflict: 'key' })
}

export async function listOccasions(db: Db) {
  const [rows, hidden] = await Promise.all([db.select<Occasion>('calendar_occasions', { order: ['date', 'asc'], limit: 500 }), hiddenOccasions(db)])
  return rows.map((o) => ({ id: o.id, name: o.name, date: o.date, recurring: o.recurring, builtin: o.builtin, show: !hidden.includes(o.id) }))
}

export async function createOccasion(db: Db, input: z.infer<typeof occasionSchema>, userId: string | null) {
  const [o] = await db.insert<Occasion>('calendar_occasions', { name: input.name, date: input.date, recurring: input.recurring, builtin: false, created_by: userId })
  return { ...o!, show: true }
}

export async function updateOccasion(db: Db, id: string, patch: z.infer<typeof occasionPatchSchema>, userId: string | null) {
  const [o] = await db.select<Occasion>('calendar_occasions', { where: { id }, limit: 1 })
  if (!o) throw new SettingsError(404, 'occasion not found')
  const { show, ...fields } = patch
  if (Object.keys(fields).length && o.builtin) throw new SettingsError(409, 'Built-in occasions can only be shown or hidden')
  if (Object.keys(fields).length) await db.update('calendar_occasions', { id }, fields)
  if (show !== undefined) {
    const hidden = (await hiddenOccasions(db)).filter((x) => x !== id)
    await setHidden(db, show ? hidden : [...hidden, id], userId)
    clearSettingsCache()
  }
  return o
}

export async function deleteOccasion(db: Db, id: string, userId: string | null) {
  const [o] = await db.select<Occasion>('calendar_occasions', { where: { id }, limit: 1 })
  if (!o) throw new SettingsError(404, 'occasion not found')
  if (o.builtin) throw new SettingsError(409, 'Built-in occasions cannot be deleted. Switch "Show on Home" off instead.')
  await db.delete('calendar_occasions', { id })
  const hidden = await hiddenOccasions(db)
  if (hidden.includes(id)) await setHidden(db, hidden.filter((x) => x !== id), userId)
  return o
}

// ---------------------------------------------------------------- suppression list
export const suppressionSchema = z.object({ value: z.string().trim().min(1, 'enter a phone number or email').max(200) })
interface Suppressed { id: string; type: 'phone' | 'email'; value: string; reason: string; at: string }

export async function listSuppressed(db: Db, q: string, limit = 200, offset = 0) {
  const where = q ? { value: { like: `%${q.replace(/[%*,()]/g, '')}%` } } : undefined
  const [items, total] = await Promise.all([
    db.select<Suppressed>('suppression_list', { where, order: ['at', 'desc'], limit, offset, columns: 'id,type,value,reason,at' }),
    db.count('suppression_list'),
  ])
  return { items, total }
}

export async function addSuppressed(db: Db, raw: string, userId: string | null) {
  const email = normalizeEmail(raw)
  const phone = email ? null : normalizePkPhone(raw)
  if (!email && !phone) throw new SettingsError(422, 'Enter a valid email or a Pakistani mobile number (03xx xxxxxxx)')
  try {
    const [row] = await db.insert<Suppressed>('suppression_list', { type: email ? 'email' : 'phone', value: (email ?? phone)!, reason: 'manual', added_by: userId })
    return row!
  } catch (e) {
    if (isUniqueViolation(e)) throw new SettingsError(409, 'Already on the suppression list')
    throw e
  }
}

export async function removeSuppressed(db: Db, id: string) {
  const [row] = await db.select<Suppressed>('suppression_list', { where: { id }, limit: 1 })
  if (!row) throw new SettingsError(404, 'entry not found')
  await db.delete('suppression_list', { id })
  return row
}

/** CSV with the formula-injection guard (a leading = + - @ would run as a formula in Excel). */
export async function suppressionCsv(db: Db): Promise<string> {
  const rows = await db.select<Suppressed>('suppression_list', { order: ['at', 'desc'], limit: 100_000, columns: 'id,type,value,reason,at' })
  const cell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`
  return ['type,value,reason,added_at', ...rows.map((r) => [r.type, r.value, r.reason, r.at].map(cell).join(','))].join('\n') + '\n'
}

// ---------------------------------------------------------------- team (app_users rows only; sign-in accounts live in Supabase Auth)
export const DB_ROLES = ['admin', 'marketing_manager', 'marketing_executive', 'support_agent', 'viewer'] as const
export const inviteSchema = z.object({
  email: z.string().trim().toLowerCase().email('enter a valid email').max(200),
  name: z.string().trim().max(100).optional(),
  role: z.enum(DB_ROLES),
  /** Supabase Auth user id, when the sign-in account already exists. Without it the row is a placeholder that cannot sign in yet. */
  auth_user_id: z.guid().optional(),
})
export const memberPatchSchema = z.object({ role: z.enum(DB_ROLES).optional(), active: z.boolean().optional(), name: z.string().trim().max(100).optional() })
  .refine((b) => Object.keys(b).length > 0, 'nothing to update')

export interface Member { id: string; email: string; name: string | null; role: (typeof DB_ROLES)[number]; two_factor_enabled: boolean; active: boolean; created_at: string }
const MEMBER_COLUMNS = 'id,email,name,role,two_factor_enabled,active,created_at'

export const listTeam = (db: Db) => db.select<Member>('app_users', { columns: MEMBER_COLUMNS, order: ['created_at', 'asc'], limit: 500 })

export async function inviteMember(db: Db, input: z.infer<typeof inviteSchema>) {
  if ((await db.select('app_users', { where: { email: input.email }, limit: 1 })).length) throw new SettingsError(409, 'A team member with this email already exists')
  if (input.auth_user_id && (await db.select('app_users', { where: { id: input.auth_user_id }, limit: 1 })).length) throw new SettingsError(409, 'This sign-in account is already on the team')
  try {
    const [row] = await db.insert<Member>('app_users', { id: input.auth_user_id ?? crypto.randomUUID(), email: input.email, name: input.name || null, role: input.role, active: true })
    return { member: row!, linked: !!input.auth_user_id }
  } catch (e) {
    if (isUniqueViolation(e)) throw new SettingsError(409, 'A team member with this email already exists')
    throw e
  }
}

export async function updateMember(db: Db, id: string, patch: z.infer<typeof memberPatchSchema>) {
  const [m] = await db.select<Member>('app_users', { where: { id }, columns: MEMBER_COLUMNS, limit: 1 })
  if (!m) throw new SettingsError(404, 'team member not found')
  const loses = m.role === 'admin' && m.active && ((patch.role !== undefined && patch.role !== 'admin') || patch.active === false)
  if (loses) {
    const otherAdmins = await db.count('app_users', { role: 'admin', active: true, id: { neq: id } })
    if (otherAdmins === 0) throw new SettingsError(409, 'There must be at least one active admin. Make someone else an admin first.')
  }
  const [row] = await db.update<Member>('app_users', { id }, patch)
  return { before: m, member: row ?? { ...m, ...patch } }
}

// ---------------------------------------------------------------- activity log
export const ACTIVITY_KINDS = ['all', 'send', 'edit', 'export', 'delete', 'ai'] as const
const EDIT_ACTIONS = ['create', 'update', 'rotate', 'revoke', 'publish', 'approve', 'merge']

export async function listActivity(db: Db, kind: (typeof ACTIVITY_KINDS)[number], limit = 100) {
  const where = kind === 'send' ? { action: 'send' } : kind === 'edit' ? { action: { in: EDIT_ACTIONS } } : kind === 'export' ? { action: 'export' } : kind === 'delete' ? { action: 'delete' } : kind === 'ai' ? { ai_generated: true } : undefined
  const [rows, users] = await Promise.all([
    db.select<{ id: number; user_id: string | null; action: string; entity_type: string | null; entity_id: string | null; detail: Json; ai_generated: boolean; ai_prompt: string | null; at: string }>('activity_log', { where, order: ['at', 'desc'], limit }),
    db.select<{ id: string; email: string; name: string | null }>('app_users', { columns: 'id,email,name', limit: 500 }),
  ])
  const byId = new Map(users.map((u) => [u.id, u.name || u.email]))
  return rows.map((r) => ({
    id: r.id, at: r.at, kind: r.ai_generated ? 'ai' : r.action,
    user: (r.user_id && byId.get(r.user_id)) || (typeof r.detail?.actor === 'string' ? r.detail.actor : 'System'),
    action: `${r.action}${r.entity_type ? ` ${r.entity_type.replace(/_/g, ' ')}` : ''}`,
    ai_generated: r.ai_generated, ai_prompt: r.ai_prompt,
  }))
}

// ---------------------------------------------------------------- email IP warm-up (read-only: the sender advances it automatically)
export async function getWarmup(db: Db) {
  const [stages, state] = await Promise.all([
    db.select<{ idx: number; min_total_sent: number; per_minute: number; label: string }>('ip_warmup_stages', { order: ['idx', 'asc'], limit: 50 }),
    db.select<{ total_sent: number; paused: boolean; slowdown_factor: number; slowdown_reason: string | null }>('ip_warmup_state', { where: { id: 1 }, limit: 1 }),
  ])
  return { stages, state: state[0] ?? null }
}
