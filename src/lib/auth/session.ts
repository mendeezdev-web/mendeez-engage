import { SignJWT, jwtVerify } from 'jose'
import type { Role } from './roles'

export const SESSION_COOKIE = 'mdz_session'
export interface Session { sub: string; name: string; email: string; role: Role }

export function sessionKey() {
  const secret = process.env.AUTH_SECRET
  if (process.env.NODE_ENV === 'production') {
    if (!secret || secret.length < 32) throw new Error('AUTH_SECRET must be set to at least 32 characters in production')
    return new TextEncoder().encode(secret)
  }
  return new TextEncoder().encode(secret || 'dev-only-insecure-secret-change-me')
}
const key = sessionKey

export async function signSession(s: Session) {
  return new SignJWT({ ...s }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('8h').sign(key())
}

export async function verifySession(token?: string): Promise<Session | null> {
  if (!token) return null
  try {
    const { payload } = await jwtVerify(token, key())
    return { sub: String(payload.sub ?? payload.email), name: String(payload.name), email: String(payload.email), role: payload.role as Role }
  } catch {
    return null
  }
}
