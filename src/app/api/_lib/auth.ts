import 'server-only'
// Authentication for the two caller types that are not machines-with-a-shared-secret:
//   * requireApiKey   - external systems (public events / profiles API): hashed API keys, scoped
//   * authorizeAdmin  - dashboard users (Settings -> API etc.): signed `mdz_session` cookie, or a Supabase user JWT (Bearer)
// Webhooks verify signatures inside their own routes; cron/drain use requireCronSecret (./cron-auth).
import { after } from 'next/server'
import { createRemoteJWKSet, decodeProtectedHeader, jwtVerify, type JWTPayload } from 'jose'
import { getDb } from '@/server/db/client'
import type { Db } from '@/server/db/rest'
import { sha256Hex } from '@/server/lib/crypto'
import { getSession } from '@/lib/auth/server'
import type { Role } from '@/lib/auth/roles'
import { fail } from './http'

export type AuthResult<T> = ({ ok: true } & T) | { ok: false; res: Response }

// ---------------------------------------------------------------- API keys
export interface ApiKeyAuth { db: Db; keyId: string; scopes: string[] }

/** `Authorization: Bearer mdz_live_...` (or `X-Api-Key`). Only a SHA-256 hash of the key is stored. */
export async function requireApiKey(req: Request, scope: string): Promise<AuthResult<ApiKeyAuth>> {
  const header = req.headers.get('authorization') ?? ''
  const key = (/^Bearer\s+(.+)$/i.exec(header)?.[1] ?? req.headers.get('x-api-key') ?? '').trim()
  if (!key) return { ok: false, res: fail(401, 'missing API key', { headers: { 'WWW-Authenticate': 'Bearer' } }) }
  const db = getDb()
  const [row] = await db.select<{ id: string; scopes: string[]; revoked_at: string | null }>('api_keys', { where: { key_hash: await sha256Hex(key) }, limit: 1 })
  if (!row || row.revoked_at) return { ok: false, res: fail(401, 'invalid API key') }
  if (!row.scopes.includes(scope) && !row.scopes.includes('*')) return { ok: false, res: fail(403, `API key lacks scope ${scope}`) }
  // last_used_at is bookkeeping: update it after the response has been sent
  after(() => db.update('api_keys', { id: row.id }, { last_used_at: new Date().toISOString() }).then(() => undefined, () => undefined))
  return { ok: true, db, keyId: row.id, scopes: row.scopes }
}

// ---------------------------------------------------------------- dashboard users
export interface AdminUser { id: string; email: string; role: Role }
export interface AdminAuth { db: Db; user: AdminUser }

/** Capability -> roles that may use it (app role names, as in src/lib/auth/roles.ts). */
export const PERMISSIONS = {
  view: ['admin', 'manager', 'executive', 'support', 'viewer'], // read-only screens (reports, lists)
  sendCampaigns: ['admin', 'manager'],
  draftCampaigns: ['admin', 'manager', 'executive'],
  manageSegments: ['admin', 'manager', 'executive'],
  inbox: ['admin', 'manager', 'support'],
  dataExport: ['admin'],
  settings: ['admin'],
} as const satisfies Record<string, readonly Role[]>

/** app_users.role (database) -> session role (UI). */
const FROM_DB_ROLE: Record<string, Role> = {
  admin: 'admin', marketing_manager: 'manager', marketing_executive: 'executive', support_agent: 'support', viewer: 'viewer',
}

// Supabase signs user JWTs with an asymmetric key; the public keys are published at <project>/auth/v1/.well-known/jwks.json.
// jose caches them and refetches when the key id changes, so no secret is needed.
let jwks: { url: string; keys: ReturnType<typeof createRemoteJWKSet> } | null = null
function supabaseKeys(authUrl: string) {
  const url = `${authUrl}/.well-known/jwks.json`
  if (!jwks || jwks.url !== url) jwks = { url, keys: createRemoteJWKSet(new URL(url)) }
  return jwks.keys
}

async function userFromBearer(req: Request, db: Db): Promise<AdminUser | null> {
  const token = /^Bearer\s+(.+)$/i.exec(req.headers.get('authorization') ?? '')?.[1]?.trim()
  const base = (process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').replace(/\/+$/, '')
  if (!token || !base) return null
  try {
    const authUrl = `${base}/auth/v1`
    const legacySecret = process.env.SUPABASE_JWT_SECRET // optional: only for projects still on the old shared-secret (HS256) keys
    const { payload } = decodeProtectedHeader(token).alg === 'HS256'
      ? legacySecret ? await jwtVerify(token, new TextEncoder().encode(legacySecret), { algorithms: ['HS256'], audience: 'authenticated' }) : { payload: {} as JWTPayload }
      : await jwtVerify(token, supabaseKeys(authUrl), { algorithms: ['ES256', 'RS256'], issuer: authUrl, audience: 'authenticated' })
    if (!payload.sub) return null
    const [u] = await db.select<{ id: string; email: string; role: string; active: boolean }>('app_users', { where: { id: payload.sub }, limit: 1 })
    const role = u && u.active ? FROM_DB_ROLE[u.role] : undefined
    return u && role ? { id: u.id, email: u.email, role } : null
  } catch {
    return null
  }
}

export async function authorizeAdmin(req: Request, roles: readonly Role[]): Promise<AuthResult<AdminAuth>> {
  const db = getDb()
  const session = await getSession()
  const user: AdminUser | null = session ? { id: session.sub, email: session.email, role: session.role } : await userFromBearer(req, db)
  if (!user) return { ok: false, res: fail(401, 'sign in required') }
  if (!roles.includes(user.role)) return { ok: false, res: fail(403, `role ${user.role} is not allowed to do this`) }
  return { ok: true, db, user }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** The user's id when it is a database uuid (demo-mode sessions carry another id), else null: used for created_by / user_id columns. */
export const userUuid = (user: AdminUser): string | null => (UUID.test(user.id) ? user.id : null)

/** Every settings change is recorded with the user and time (table activity_log). The session `sub` may not be a uuid in demo mode. */
export async function audit(db: Db, user: AdminUser, action: string, entityType: string, entityId: string | null, detail: Record<string, unknown> = {}): Promise<void> {
  await db.insert('activity_log', { user_id: userUuid(user), action, entity_type: entityType, entity_id: entityId, detail: { ...detail, actor: user.email }, ai_generated: false, ai_prompt: null })
}
