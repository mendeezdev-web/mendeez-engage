import 'server-only'
// The ONLY place the Supabase service-role key is read. Never import this from client components.
import { createDb, type Db } from './rest'

let cached: Db | null = null

/** Process-wide service-role PostgREST client (built lazily, so `next build` works without secrets). */
export function getDb(): Db {
  if (!cached) {
    const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!url) throw new Error('SUPABASE_URL is not set')
    if (!serviceKey) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set')
    cached = createDb({ url, serviceKey })
  }
  return cached
}

/** Tests only. */
export function resetDbCache(): void {
  cached = null
}
