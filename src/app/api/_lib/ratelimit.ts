import 'server-only'
// Best-effort per-IP rate limit for public endpoints: fixed 60 s windows in Postgres (rate_limit_hit), shared by every instance.
import { getDb } from '@/server/db/client'

/**
 * Client IP, taken from the part of x-forwarded-for our OWN infrastructure wrote. A client can send any x-forwarded-for it likes; every
 * trusted proxy then APPENDS the address it saw, so the trustworthy entry is counted from the RIGHT: with TRUSTED_PROXY_HOPS = 1 (default:
 * one load balancer / platform proxy such as Vercel) it is the last entry, with 2 the one before it. Left-most entries are never used.
 * x-real-ip is only honoured when the platform sets it (Vercel / nginx overwrite it); set TRUSTED_PROXY_HOPS=0 to ignore all of them.
 */
export function clientIp(req: Request, hops = Number(process.env.TRUSTED_PROXY_HOPS ?? 1)): string {
  if (hops <= 0) return 'direct'
  const platform = req.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim()
  if (platform) return platform
  const xff = (req.headers.get('x-forwarded-for') ?? '').split(',').map((x) => x.trim()).filter(Boolean)
  if (xff.length) return xff[Math.max(0, xff.length - hops)]!
  return req.headers.get('x-real-ip')?.trim() || 'unknown'
}

/** Per-identifier limit (a phone / email / site key), independent of the IP: rotating addresses does not give a fresh allowance. */
export async function rateLimitKey(bucket: string, key: string, limit: number, windowSeconds = 3600): Promise<boolean> {
  try {
    return !!(await getDb().rpc<boolean>('rate_limit_hit', { p_bucket: bucket, p_key: key.toLowerCase().slice(0, 200), p_limit: limit, p_window_s: windowSeconds }))
  } catch (e) {
    console.error('rate limiter unavailable', e)
    return true
  }
}

/** true = allowed. Fails open if the limiter itself is unavailable (a rate limiter must not take the endpoint down). */
export async function rateLimitIp(req: Request, bucket: string, perMinute: number): Promise<boolean> {
  try {
    return !!(await getDb().rpc<boolean>('rate_limit_hit', { p_bucket: bucket, p_key: clientIp(req), p_limit: perMinute, p_window_s: 60 }))
  } catch (e) {
    console.error('rate limiter unavailable', e)
    return true
  }
}
