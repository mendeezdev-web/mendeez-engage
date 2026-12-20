// Settings -> API: API keys (hashed at rest, shown once), outgoing webhooks, tracking public key.
import { z } from 'zod'
import { one, type Db } from '@/server/db/rest'
import { hmacSha256, randomCode, sha256Hex, toHex } from '@/server/lib/crypto'
import { isPublicHttpsUrl, safePost } from '@/server/lib/safe-fetch'

export const API_SCOPES = ['events:write', 'profiles:write', 'profiles:read', 'segments:read', 'inbox:write'] as const

export const createKeySchema = z.object({
  name: z.string().trim().min(1, 'name should not be empty').max(100),
  scopes: z.array(z.enum(API_SCOPES)).min(1, 'pick at least one scope').default(['events:write', 'profiles:write']),
})

export interface ApiKeyRow { id: string; name: string; key_prefix: string; scopes: string[]; last_used_at: string | null; revoked_at: string | null; created_at: string }
const KEY_COLUMNS = 'id,name,key_prefix,scopes,last_used_at,revoked_at,created_at' // never key_hash

export const listApiKeys = (db: Db) => db.select<ApiKeyRow>('api_keys', { columns: KEY_COLUMNS, order: ['created_at', 'desc'], limit: 200 })

export async function createApiKey(db: Db, input: z.infer<typeof createKeySchema>, userId: string | null): Promise<{ row: ApiKeyRow; key: string }> {
  const key = `mdz_live_${randomCode(32)}`
  const [r] = await db.insert<ApiKeyRow>('api_keys', { name: input.name, key_prefix: key.slice(0, 13), key_hash: await sha256Hex(key), scopes: input.scopes, created_by: userId })
  if (!r) throw new Error('api key insert returned no row')
  return { row: { id: r.id, name: r.name, key_prefix: r.key_prefix, scopes: r.scopes, last_used_at: r.last_used_at, revoked_at: r.revoked_at, created_at: r.created_at }, key }
}

/** Soft revoke: the row stays for the audit trail, authentication stops immediately. null = not found / already revoked. */
export async function revokeApiKey(db: Db, id: string): Promise<ApiKeyRow | null> {
  const rows = await db.update<ApiKeyRow>('api_keys', { id, revoked_at: null }, { revoked_at: new Date().toISOString() })
  return rows[0] ?? null
}

// ---------------------------------------------------------------- outgoing webhooks
const eventName = z.string().regex(/^(\*|[a-z_]+(\.([a-z_]+|\*))*)$/, 'use names like message.replied, event.* or *')

export { isPublicHttpsUrl }

const webhookUrl = z.string().trim().max(500).refine(isPublicHttpsUrl, 'enter a public https:// URL')

export const createWebhookSchema = z.object({ url: webhookUrl, events: z.array(eventName).min(1, 'pick at least one event').max(50), active: z.boolean().default(true) })
export const updateWebhookSchema = z.object({ url: webhookUrl.optional(), events: z.array(eventName).min(1).max(50).optional(), active: z.boolean().optional() })
  .refine((b) => Object.keys(b).length > 0, { message: 'nothing to update' })

export interface WebhookRow { id: string; url: string; events: string[]; active: boolean; created_at: string }
export interface WebhookView extends WebhookRow { last_delivery: { event: string; status: string; response_code: number | null; attempts: number; at: string } | null }
const HOOK_COLUMNS = 'id,url,events,active,created_at' // never the signing secret

export async function listWebhooks(db: Db): Promise<WebhookView[]> {
  const hooks = await db.select<WebhookRow>('outgoing_webhooks', { columns: HOOK_COLUMNS, order: ['created_at', 'desc'], limit: 100 })
  return Promise.all(hooks.map(async (h) => {
    const d = (await db.select<{ event: string; status: string; response_code: number | null; attempts: number; created_at: string }>('webhook_deliveries', { where: { webhook_id: h.id }, order: ['created_at', 'desc'], limit: 1, columns: 'event,status,response_code,attempts,created_at' }))[0]
    return { ...h, last_delivery: d ? { event: d.event, status: d.status, response_code: d.response_code, attempts: d.attempts, at: d.created_at } : null }
  }))
}

export async function createWebhook(db: Db, input: z.infer<typeof createWebhookSchema>): Promise<{ row: WebhookRow; secret: string }> {
  const secret = `whsec_${randomCode(40)}`
  const [row] = await db.insert<WebhookRow & { secret?: string }>('outgoing_webhooks', { url: input.url, events: input.events, active: input.active, secret })
  if (!row) throw new Error('webhook insert returned no row')
  return { row: { id: row.id, url: row.url, events: row.events, active: row.active, created_at: row.created_at }, secret }
}

export async function updateWebhook(db: Db, id: string, patch: z.infer<typeof updateWebhookSchema>): Promise<WebhookRow | null> {
  const [row] = await db.update<WebhookRow>('outgoing_webhooks', { id }, patch)
  return row ? { id: row.id, url: row.url, events: row.events, active: row.active, created_at: row.created_at } : null
}

export const deleteWebhook = async (db: Db, id: string): Promise<boolean> => {
  if (!(await one(db, 'outgoing_webhooks', { id }))) return false
  await db.delete('outgoing_webhooks', { id })
  return true
}

/** Synchronous test delivery of a signed `webhook.test` event (same headers as real deliveries). Not queued, not retried. */
export async function sendTestWebhook(db: Db, id: string): Promise<{ ok: boolean; status: number | null; ms: number; error?: string } | null> {
  const hook = await one<{ url: string; secret: string }>(db, 'outgoing_webhooks', { id })
  if (!hook) return null
  const body = JSON.stringify({ event: 'webhook.test', at: new Date().toISOString(), data: { message: 'Test event from Mendeez Engage' } })
  const sig = toHex(await hmacSha256(hook.secret, body))
  const t0 = Date.now()
  try {
    const res = await safePost(hook.url, {
      body, timeoutMs: 10_000, // same SSRF-safe path as real deliveries (re-validated, pinned address, no redirects)
      headers: { 'Content-Type': 'application/json', 'X-Mendeez-Signature': `sha256=${sig}`, 'X-Mendeez-Event': 'webhook.test' },
    })
    return { ok: res.status >= 200 && res.status < 300, status: res.status, ms: Date.now() - t0 }
  } catch (e) {
    return { ok: false, status: null, ms: Date.now() - t0, error: e instanceof Error ? e.name === 'TimeoutError' ? 'timed out after 10 s' : e.message : 'request failed' }
  }
}

// ---------------------------------------------------------------- tracking public key
/** New public site key for the tracking script (the old one stops working immediately). Allowed origins are kept. */
export async function rotateTrackingKey(db: Db, userId: string | null): Promise<string> {
  const publicKey = `pk_${randomCode(24)}`
  const cur = await one<{ value: Record<string, unknown> }>(db, 'settings', { key: 'tracking' })
  await db.insert('settings', { key: 'tracking', value: { ...cur?.value, public_key: publicKey }, updated_by: userId }, { onConflict: 'key' })
  return publicKey
}
