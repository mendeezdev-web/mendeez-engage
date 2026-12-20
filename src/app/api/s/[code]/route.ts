import { after } from 'next/server'
import { getDb } from '@/server/db/client'
import { getEnv } from '@/server/env'
import { getSetting } from '@/server/lib/settings'
import { allowedHosts, hostAllowed } from '@/server/core/links'
import { findShortLink, recordLinkClick } from '../../_lib/handlers/public'
import { safe, text } from '../../_lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Short link from an SMS / WhatsApp / email: redirect first, record the click after the response (click + implied read).
export const GET = safe('s/[code]', async (_req, { params }: { params: Promise<{ code: string }> }) => {
  const { code } = await params
  const db = getDb()
  const link = await findShortLink(db, code)
  if (!link) return text('Link not found', 404)
  // defence in depth for links created before the allow-list existed: only redirect to hosts we vouch for
  const cfg = await getSetting<{ allowed_hosts: string[] }>(db, 'links', { allowed_hosts: [] })
  if (!hostAllowed(link.url, allowedHosts(getEnv(), cfg.allowed_hosts ?? []))) return text('Link not available', 404)
  after(() => recordLinkClick(getEnv(), db, link).catch((e) => console.error('click tracking failed', e)))
  return Response.redirect(link.url, 302)
})
