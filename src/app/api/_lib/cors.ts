import 'server-only'
// CORS for the browser-facing endpoints (tracking script, pop-ups, forms): only origins listed in Settings -> Tracking may read the answers.
import { getDb } from '@/server/db/client'
import type { Db } from '@/server/db/rest'
import { getSetting } from '@/server/lib/settings'
import { safeEqual } from '@/server/lib/crypto'
import { fail } from './http'

export interface TrackingCfg { public_key: string | null; allowed_origins: string[] }
const DEFAULT_CFG: TrackingCfg = { public_key: null, allowed_origins: [] }

export const trackingConfig = (db: Db) => getSetting<TrackingCfg>(db, 'tracking', DEFAULT_CFG)

export async function checkSiteKey(db: Db, key: string | undefined | null): Promise<boolean> {
  const cfg = await trackingConfig(db)
  return !!cfg.public_key && !!key && safeEqual(key, cfg.public_key)
}

export async function corsHeaders(req: Request, db: Db): Promise<Record<string, string>> {
  const cfg = await trackingConfig(db)
  const origin = req.headers.get('origin') ?? ''
  const allowed = cfg.allowed_origins.includes(origin)
  return { 'Access-Control-Allow-Origin': allowed ? origin : 'null', 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', Vary: 'Origin', 'Cache-Control': 'no-store' }
}

/** Standard answer to a CORS preflight. */
export async function preflight(req: Request, db: Db): Promise<Response> {
  return new Response(null, { status: 204, headers: { ...(await corsHeaders(req, db)), 'Access-Control-Max-Age': '600' } })
}

/**
 * Wrapper for browser-facing routes: computes the CORS headers once, and turns a crash into a JSON 500 that still carries them
 * (so the tracking script sees a 5xx and retries, instead of a confusing CORS failure).
 */
export function corsRoute(name: string, fn: (req: Request, db: Db, headers: Record<string, string>) => Promise<Response>): (req: Request) => Promise<Response> {
  return async (req) => {
    try {
      const db = getDb()
      return await fn(req, db, await corsHeaders(req, db))
    } catch (e) {
      console.error(`[api] ${req.method} ${name} failed`, e)
      return fail(500, 'internal error')
    }
  }
}

export const optionsRoute = (): ((req: Request) => Promise<Response>) => async (req) => {
  try {
    return await preflight(req, getDb())
  } catch {
    return new Response(null, { status: 204 })
  }
}
