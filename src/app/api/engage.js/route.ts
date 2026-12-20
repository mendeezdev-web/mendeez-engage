import { TRACKING_SCRIPT } from '@/server/generated/tracking'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// The tracking script (a constant string, served with a 1h cache header):  <script async src="https://<app>/api/engage.js" data-key="pk_..."></script>
export function GET() {
  return new Response(TRACKING_SCRIPT, { headers: { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=3600', 'Access-Control-Allow-Origin': '*' } })
}
