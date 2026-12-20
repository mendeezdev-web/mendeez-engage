// Parses supabase/migrations/0011_cron.sql and checks the schedules. pg_cron runs in UTC; Pakistan time (PKT) is UTC+5, no DST.
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '../../..')
const dir = [join(root, 'supabase/migrations'), join(root, 'backend/supabase/migrations')].find((d) => existsSync(d))!
const sql = readFileSync(join(dir, '0011_cron.sql'), 'utf8')

interface Job { name: string; schedule: string; command: string }
const jobs: Job[] = [...sql.matchAll(/cron\.schedule\(\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*\$\$([\s\S]*?)\$\$\s*\)/g)].map((m) => ({ name: m[1]!, schedule: m[2]!, command: m[3]!.trim() }))
const byPath = (path: string) => jobs.filter((j) => j.command.includes(`call_app('${path}'`))

/** Pakistan wall-clock time of a UTC cron minute/hour/dow. */
const toPkt = (min: number, hour: number, dow: string) => {
  const h = hour + 5
  const next = h >= 24
  const pktDow = dow === '*' ? '*' : String((Number(dow) + (next ? 1 : 0)) % 7)
  return { hour: h % 24, min, dow: pktDow }
}

describe('0011_cron.sql', () => {
  it('has unique job names and valid 5-field cron expressions', () => {
    expect(jobs.length).toBeGreaterThanOrEqual(14)
    expect(new Set(jobs.map((j) => j.name)).size).toBe(jobs.length)
    for (const j of jobs) expect(j.schedule.split(' '), j.name).toHaveLength(5)
  })
  it('calls every secured endpoint of the app', () => {
    for (const path of ['/api/queue/drain', '/api/cron/campaigns', '/api/cron/journeys', '/api/cron/cod', '/api/cron/outbox', '/api/cron/monitor', '/api/cron/warmup', '/api/cron/hourly', '/api/cron/daily', '/api/cron/weekly']) {
      expect(byPath(path), path).toHaveLength(1)
    }
  })
  it('runs time-critical work every minute and the safety nets every 5 minutes', () => {
    for (const p of ['/api/queue/drain', '/api/cron/campaigns', '/api/cron/journeys', '/api/cron/cod', '/api/cron/outbox']) expect(byPath(p)[0]!.schedule, p).toBe('* * * * *')
    expect(jobs.find((j) => j.command.includes('release_scheduled_messages'))!.schedule).toBe('* * * * *')
    expect(jobs.find((j) => j.command.includes('sweep_orphan_messages'))!.schedule).toBe('*/5 * * * *')
    expect(jobs.find((j) => j.command.includes('sweep_webhook_retries'))!.schedule).toBe('*/5 * * * *')
    expect(byPath('/api/cron/monitor')[0]!.schedule).toBe('*/15 * * * *')
    expect(byPath('/api/cron/warmup')[0]!.schedule).toBe('*/15 * * * *')
    expect(byPath('/api/cron/hourly')[0]!.schedule).toBe('0 * * * *')
  })
  it('daily jobs run at 02:00 PKT (21:00 UTC), weekly summary on Monday 09:00 PKT (04:00 UTC)', () => {
    const daily = byPath('/api/cron/daily')[0]!
    expect(daily.schedule).toBe('0 21 * * *')
    expect(toPkt(0, 21, '*')).toEqual({ hour: 2, min: 0, dow: '*' })
    const weekly = byPath('/api/cron/weekly')[0]!
    expect(weekly.schedule).toBe('0 4 * * 1')
    expect(toPkt(0, 4, '1')).toEqual({ hour: 9, min: 0, dow: '1' })
  })
  it('runs the SQL-only daily steps before the HTTP daily job (RFM before recommendation scoring)', () => {
    const sqlJob = jobs.find((j) => j.command.includes('refresh_customer_calculated'))!
    for (const fn of ['ensure_event_partitions', 'prune_ephemeral', 'refresh_customer_calculated', 'refresh_bought_together']) expect(sqlJob.command).toContain(fn)
    const [m, h] = sqlJob.schedule.split(' ').map(Number) as [number, number]
    expect(h * 60 + m).toBeLessThan(21 * 60) // before 21:00 UTC
    expect(h).toBe(20)
  })
  it('never contains the secret: it is read from the vault at call time', () => {
    expect(sql).toContain("vault.decrypted_secrets")
    expect(sql).not.toMatch(/Bearer\s+[A-Za-z0-9]{16,}/)
  })
})
