// Advisory job locks (table job_locks) so two overlapping cron invocations never run the same job concurrently.
import type { Db } from '../db/rest'
import { sql } from './rpc'

/** Runs `fn` only if the named lock is free (TTL guards against a crashed holder). Returns 'locked' when another run holds it. */
export async function withJobLock<T>(db: Db, name: string, ttlSeconds: number, fn: () => Promise<T>): Promise<T | 'locked'> {
  const holder = crypto.randomUUID() // release only our own lock (it may have expired and been taken by a newer run)
  if (!(await sql.acquireJobLock(db, name, ttlSeconds, holder))) return 'locked'
  try {
    return await fn()
  } finally {
    await sql.releaseJobLock(db, name, holder).catch(() => undefined)
  }
}
