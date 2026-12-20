import { after } from 'next/server'
import { getDb } from '@/server/db/client'
import { getEnv } from '@/server/env'
import { PIXEL, recordOpen } from '../../_lib/handlers/public'
import { safe } from '../../_lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Email open pixel: /api/o/<messageId>.gif. Always answers with the GIF (never reveals whether the id exists).
export const GET = safe('o/[id]', async (_req, { params }: { params: Promise<{ id: string }> }) => {
  const id = (await params).id.replace(/\.gif$/, '')
  if (UUID.test(id)) after(() => recordOpen(getEnv(), getDb(), id).catch((e) => console.error('open tracking failed', e)))
  return new Response(PIXEL, { headers: { 'Content-Type': 'image/gif', 'Cache-Control': 'no-store, max-age=0' } })
})
