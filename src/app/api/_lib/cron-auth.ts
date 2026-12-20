import 'server-only'
// Shared-secret auth for the machine endpoints (/api/cron/*, /api/queue/drain): pg_cron -> pg_net sends `Authorization: Bearer $CRON_SECRET`.
import { verifyBearer } from '@/server/lib/crypto'
import { fail } from './http'

/** Returns a 401/503 response when the caller is not allowed, or null when the request is authentic. Never leaks which part failed. */
export function requireCronSecret(req: Request): Response | null {
  const secret = process.env.CRON_SECRET
  if (!secret) return fail(503, 'CRON_SECRET is not configured', { code: 'internal_error' })
  if (!verifyBearer(req.headers.get('authorization'), secret)) return fail(401, 'unauthorized', { headers: { 'WWW-Authenticate': 'Bearer' } })
  return null
}
