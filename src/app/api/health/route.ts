import { json } from '../_lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Liveness probe (no secrets, no database call): used by uptime monitors and the load balancer.
export function GET() {
  return json({ ok: true, service: 'mendeez-engage', time: new Date().toISOString() })
}
