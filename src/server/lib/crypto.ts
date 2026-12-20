// Crypto helpers (HMAC verification, hashing, random ids). Web-crypto for hashing/HMAC (Node 20+), node:crypto for timing-safe compares.
import { timingSafeEqual } from 'node:crypto'

const enc = new TextEncoder()

export function toHex(buf: ArrayBuffer | Uint8Array): string {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
}

export function toBase64(buf: ArrayBuffer | Uint8Array): string {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  let s = ''
  for (const x of b) s += String.fromCharCode(x)
  return btoa(s)
}

export function fromBase64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s)
  const out = new Uint8Array(new ArrayBuffer(bin.length))
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

export function base64url(buf: ArrayBuffer | Uint8Array | string): string {
  const b = typeof buf === 'string' ? enc.encode(buf) : buf
  return toBase64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function fromBase64url(s: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (s.length % 4)) % 4)
  return fromBase64(s.replace(/-/g, '+').replace(/_/g, '/') + pad)
}

export async function hmacSha256(key: string | Uint8Array<ArrayBuffer>, data: string | Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> {
  const k = await crypto.subtle.importKey('raw', typeof key === 'string' ? enc.encode(key) : key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return crypto.subtle.sign('HMAC', k, typeof data === 'string' ? enc.encode(data) : data)
}

export async function sha256Hex(data: string): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', enc.encode(data)))
}

/** Constant-time string comparison (length is not secret; different lengths return false without comparing). */
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8')
  const y = Buffer.from(b, 'utf8')
  if (x.length !== y.length) {
    timingSafeEqual(x, x) // keep timing roughly independent of where the mismatch is
    return false
  }
  return timingSafeEqual(x, y)
}

/** `Authorization: Bearer <secret>` check for cron / drain endpoints. An empty configured secret never matches. */
export function verifyBearer(header: string | null | undefined, secret: string | null | undefined): boolean {
  if (!secret || !header) return false
  const m = /^Bearer\s+(.+)$/i.exec(header.trim())
  return !!m && safeEqual(m[1]!.trim(), secret)
}

/** Shopify: base64(HMAC-SHA256(secret, rawBody)) in X-Shopify-Hmac-Sha256. */
export async function verifyShopifyHmac(secret: string, rawBody: string, header: string | null | undefined): Promise<boolean> {
  if (!secret || !header) return false
  return safeEqual(toBase64(await hmacSha256(secret, rawBody)), header.trim())
}

/** Meta: "sha256=" + hex(HMAC-SHA256(appSecret, rawBody)) in X-Hub-Signature-256. */
export async function verifyMetaSignature(appSecret: string, rawBody: string, header: string | null | undefined): Promise<boolean> {
  if (!appSecret || !header) return false
  return safeEqual('sha256=' + toHex(await hmacSha256(appSecret, rawBody)), header.trim())
}

/** Generic hex HMAC (OMS and SMS webhooks): header may carry an optional "sha256=" prefix. */
export async function verifyHexHmac(secret: string, rawBody: string, header: string | null | undefined): Promise<boolean> {
  if (!secret || !header) return false
  const got = header.trim().replace(/^sha256=/i, '').toLowerCase()
  return safeEqual(toHex(await hmacSha256(secret, rawBody)), got)
}

/** Svix (Resend webhooks): HMAC over `${id}.${timestamp}.${body}`, key = base64 part of "whsec_...". */
export async function verifySvix(secret: string, rawBody: string, headers: { id?: string | null; timestamp?: string | null; signature?: string | null }): Promise<boolean> {
  if (!secret || !headers.id || !headers.timestamp || !headers.signature) return false
  if (Math.abs(Date.now() / 1000 - Number(headers.timestamp)) > 5 * 60) return false
  const key = fromBase64(secret.replace(/^whsec_/, ''))
  const expected = toBase64(await hmacSha256(key, `${headers.id}.${headers.timestamp}.${rawBody}`))
  return headers.signature.split(' ').some((part) => {
    const [, sig] = part.split(',')
    return sig ? safeEqual(sig, expected) : false
  })
}

/** Signed, expiring link token: base64url(payload).sig. Used for unsubscribe and COD SMS confirmation links. */
export async function signToken(secret: string, payload: Record<string, unknown>, ttlSeconds?: number): Promise<string> {
  const body = base64url(JSON.stringify({ ...payload, ...(ttlSeconds ? { exp: Math.floor(Date.now() / 1000) + ttlSeconds } : {}) }))
  const sig = base64url(await hmacSha256(secret, body))
  return `${body}.${sig}`
}

export async function verifyToken<T extends Record<string, unknown>>(secret: string, token: string): Promise<T | null> {
  const [body, sig] = token.split('.')
  if (!body || !sig) return null
  const expected = base64url(await hmacSha256(secret, body))
  if (!safeEqual(sig, expected)) return null
  try {
    const payload = JSON.parse(new TextDecoder().decode(fromBase64url(body))) as T & { exp?: number }
    if (payload.exp && payload.exp < Date.now() / 1000) return null
    return payload
  } catch {
    return null
  }
}

export function randomCode(len = 7): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'
  const bytes = crypto.getRandomValues(new Uint8Array(len))
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('')
}

export function uuid(): string {
  return crypto.randomUUID()
}

/**
 * Verifies a link token AND its shape. All link tokens share one signing secret, so a token minted for one purpose (unsubscribe) must never be
 * accepted for another (COD confirmation): every payload carries `typ`, and the zod schema pins `typ` + the fields that purpose needs
 * (tokens minted before `typ` existed are accepted only if they fit the schema exactly, e.g. an old unsubscribe token has `c` but no `o`).
 */
export async function verifyTypedToken<S extends import('zod').ZodType>(secret: string, token: string, schema: S): Promise<import('zod').infer<S> | null> {
  const payload = await verifyToken<Record<string, unknown>>(secret, token)
  if (!payload) return null
  const parsed = schema.safeParse(payload)
  return parsed.success ? parsed.data : null
}
