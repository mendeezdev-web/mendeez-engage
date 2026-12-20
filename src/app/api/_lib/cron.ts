import 'server-only'
// One factory for every /api/cron/<job> route: authenticate (CRON_SECRET), run the job under its advisory lock, return the step report.
import { getDb } from '@/server/db/client'
import { getEnv } from '@/server/env'
import { runCron, type CronJob } from '@/server/jobs/cron'
import { json, safe } from './http'
import { requireCronSecret } from './cron-auth'

export function cronRoute(job: CronJob): (req: Request) => Promise<Response> {
  return safe(`cron/${job}`, async (req) => {
    const denied = requireCronSecret(req)
    if (denied) return denied
    const group = new URL(req.url).searchParams.get('group')
    const result = await runCron(job, getEnv(), getDb(), { group })
    const failed = result.steps.filter((s) => !s.ok).length
    // 200 even when a step failed (steps are isolated and already logged/alerted); 202 when another run holds the lock
    return json({ ok: failed === 0, ...result, failed }, result.locked ? 202 : 200)
  })
}
