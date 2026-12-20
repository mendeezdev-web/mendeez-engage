// Web push through Firebase Cloud Messaging (HTTP v1). The service-account key stays in server env.
import type { Env } from '../types'
import { one, type Db } from '../db/rest'
import { base64url, fromBase64 } from '../lib/crypto'
import { httpFailure, networkFailure, type SendResult } from './types'
import { httpFetch } from '../lib/http'

// OAuth access token cache: in-memory first, then the shared sync_state row 'fcm_token' ({token, expires_at}) so every
// serverless instance reuses one token (~1h lifetime; refreshed 5 minutes early).
let memToken: { token: string; expiresAt: number } | null = null
const TOKEN_KEY = 'fcm_token'

async function accessToken(env: Env, db?: Db): Promise<string> {
  if (memToken && memToken.expiresAt > Date.now() + 300_000) return memToken.token
  if (db) {
    const saved = await one<{ value: { token?: string; expires_at?: number } }>(db, 'sync_state', { key: TOKEN_KEY }).catch(() => null)
    const v = saved?.value
    if (v?.token && v.expires_at && v.expires_at > Date.now() + 300_000) { memToken = { token: v.token, expiresAt: v.expires_at }; return v.token }
  }
  const now = Math.floor(Date.now() / 1000)
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claim = base64url(JSON.stringify({
    iss: env.FCM_CLIENT_EMAIL, scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
  }))
  const pem = env.FCM_PRIVATE_KEY.replace(/\\n/g, '\n').replace(/-----[^-]+-----/g, '').replace(/\s+/g, '')
  const key = await crypto.subtle.importKey('pkcs8', fromBase64(pem), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
  const sig = base64url(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${header}.${claim}`)))
  const res = await httpFetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${header}.${claim}.${sig}` }),
  })
  if (!res.ok) throw new Error(`FCM token ${res.status}`)
  const j = (await res.json()) as { access_token: string }
  const expiresAt = Date.now() + 3_500_000
  memToken = { token: j.access_token, expiresAt }
  if (db) await db.insert('sync_state', { key: TOKEN_KEY, value: { token: j.access_token, expires_at: expiresAt }, updated_at: new Date().toISOString() }, { onConflict: 'key' }).catch(() => undefined)
  return j.access_token
}

export interface PushMessage {
  token: string
  title: string
  body: string
  icon?: string
  image?: string
  link: string
  actions?: Array<{ title: string; link: string }>
  ttlSeconds?: number // expiry if the device is offline
}

export async function sendPush(env: Env, m: PushMessage, db?: Db): Promise<SendResult> {
  try {
    const token = await accessToken(env, db)
    const res = await httpFetch(`https://fcm.googleapis.com/v1/projects/${env.FCM_PROJECT_ID}/messages:send`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: {
          token: m.token,
          data: { title: m.title, body: m.body, icon: m.icon ?? '', image: m.image ?? '', link: m.link, actions: JSON.stringify(m.actions ?? []) },
          webpush: { headers: { TTL: String(m.ttlSeconds ?? 86400) }, fcm_options: { link: m.link } },
        },
      }),
    })
    const text = await res.text()
    if (!res.ok) {
      if (res.status === 404 || /UNREGISTERED|INVALID_ARGUMENT/.test(text)) return { ok: false, retriable: false, error: `FCM token invalid: ${text.slice(0, 120)}`, permanent: 'invalid_number' }
      return httpFailure(res.status, text, res.headers.get('retry-after'))
    }
    return { ok: true, providerMessageId: (JSON.parse(text) as { name: string }).name }
  } catch (e) {
    return networkFailure(e)
  }
}
