// Applies every migration to an in-process Postgres (PGlite) and exercises the atomic functions, queue pipeline and views.
// PGlite has no pgmq / pg_cron / pg_net: a plain-table pgmq stub is loaded first and 0011_cron.sql is skipped.
// Needs @electric-sql/pglite (dev dependency). When it cannot be found the suite is skipped; install it with
//   npm i -D @electric-sql/pglite
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PGMQ_STUB_SQL } from './pgmq-stub'

const root = resolve(__dirname, '../../..')
const migrationsDir = [join(root, 'supabase/migrations'), join(root, 'backend/supabase/migrations')].find((d) => existsSync(d))!

// pglite: root node_modules first, then the legacy backend/ install (removed once the root dev dependency exists)
function pgliteDir(): string | null {
  try {
    return resolve(createRequire(join(root, 'package.json')).resolve('@electric-sql/pglite'), '../..')
  } catch {
    const legacy = join(root, 'backend/node_modules/@electric-sql/pglite')
    return existsSync(legacy) ? legacy : null
  }
}
const dir = pgliteDir()

interface Pg { query<T>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>; exec(sql: string): Promise<unknown>; close(): Promise<void> }
let db: Pg
const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows
const uuid = () => crypto.randomUUID()
const qlen = async (queue: string) => (await q<{ c: number }>(`select count(*)::int c from pgmq.q_${queue}`))[0]!.c

describe.skipIf(!dir)('migrations + SQL functions (PGlite)', () => {
  beforeAll(async () => {
    const { PGlite } = (await import(/* @vite-ignore */ pathToFileURL(join(dir!, 'dist/index.js')).href)) as { PGlite: new (o: unknown) => Pg }
    const { pg_trgm } = (await import(/* @vite-ignore */ pathToFileURL(join(dir!, 'dist/contrib/pg_trgm.js')).href)) as { pg_trgm: unknown }
    db = new PGlite({ extensions: { pg_trgm } })
    // minimal Supabase surface the migrations rely on
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth;
      create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    `)
    await db.exec(PGMQ_STUB_SQL)
    for (const f of readdirSync(migrationsDir).filter((x) => x.endsWith('.sql')).sort()) {
      if (f.includes('cron')) continue // pg_cron / pg_net / vault do not exist in PGlite
      try { await db.exec(readFileSync(join(migrationsDir, f), 'utf8')) } catch (e) { throw new Error(`${f}: ${(e as Error).message}`) }
    }
  }, 120_000)
  afterAll(async () => { await db?.close() })

  describe('migrations', () => {
    it('create the full schema', async () => {
      const t = (await q<{ tablename: string }>(`select tablename from pg_tables where schemaname='public'`)).map((r) => r.tablename)
      for (const name of ['customers', 'customer_identities', 'visitors', 'customer_merges', 'consents', 'events', 'orders', 'order_stage_history', 'segments', 'segment_members',
        'campaigns', 'campaign_versions', 'campaign_steps', 'journeys', 'journey_nodes', 'journey_enrollments', 'messages', 'message_events', 'templates', 'suppression_list',
        'frequency_counters', 'discount_codes', 'uploads', 'app_users', 'activity_log', 'settings', 'ip_warmup_state', 'cod_confirmations', 'oms_outbox', 'attributions',
        'job_locks', 'rate_limits', 'provider_throttle_second']) {
        expect(t, name).toContain(name)
      }
    })
    it('partitions the events table by month', async () => {
      const parts = await q<{ c: number }>(`select count(*)::int c from pg_inherits where inhparent = 'public.events'::regclass`)
      expect(parts[0]!.c).toBeGreaterThanOrEqual(5)
    })
    it('enables row level security on every data table (including the queue helper tables)', async () => {
      const r = await q<{ relname: string }>(`select relname from pg_class where relnamespace='public'::regnamespace and relkind in ('r','p') and not relrowsecurity and relname not like 'events\\_%'`)
      expect(r.map((x) => x.relname)).toEqual([])
    })
    it('seeds the nine ready-made segments, settings and warm-up stages', async () => {
      expect((await q<{ c: number }>(`select count(*)::int c from segments where is_prebuilt`))[0]!.c).toBe(9)
      expect((await q<{ c: number }>(`select count(*)::int c from ip_warmup_stages`))[0]!.c).toBeGreaterThanOrEqual(5)
      expect((await q(`select value from settings where key='sending_rules'`))[0]).toBeTruthy()
    })
    it('every reporting view can be queried', async () => {
      const views = await q<{ viewname: string }>(`select viewname from pg_views where schemaname='public'`)
      expect(views.length).toBeGreaterThan(15)
      for (const v of views) await q(`select * from public.${v.viewname} limit 1`)
    })
    it('creates the four queues', async () => {
      const names = (await q<{ queue_name: string }>(`select queue_name from pgmq.meta`)).map((r) => r.queue_name).sort()
      expect(names).toEqual(['dead_letter', 'journey_step', 'send', 'webhook_retry'])
    })
    it('every events partition has RLS enabled and no table grants for the API roles (also partitions created later)', async () => {
      await q(`select ensure_event_partitions(6)`)
      const parts = await q<{ relname: string; relrowsecurity: boolean }>(`select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname like 'events\\_%' and c.relkind = 'r'`)
      expect(parts.length).toBeGreaterThan(5)
      for (const p of parts) expect(p.relrowsecurity, p.relname).toBe(true)
      const grants = await q<{ n: number }>(`select count(*)::int n from information_schema.role_table_grants where table_schema = 'public' and table_name like 'events\\_%' and grantee in ('anon', 'authenticated')`)
      expect(grants[0]!.n).toBe(0)
    })
    it('reporting views are not readable by bare authenticated users (staff read them through the server)', async () => {
      const g = await q<{ n: number }>(`select count(*)::int n from information_schema.role_table_grants where table_schema = 'public' and table_name like 'v\\_%' and grantee in ('anon', 'authenticated')`)
      expect(g[0]!.n).toBe(0)
    })
    it('keeps database functions private to the server (service_role), except the RLS helpers', async () => {
      const can = async (role: string, sig: string) => (await q<{ ok: boolean }>(`select has_function_privilege('${role}', '${sig}', 'execute') ok`))[0]!.ok
      for (const sig of ['public.enqueue_message(jsonb,integer)', 'public.queue_read(text,integer,integer)', 'public.merge_customers(uuid,uuid,uuid,text)', 'public.ingest_event(jsonb)']) {
        expect(await can('anon', sig), `anon ${sig}`).toBe(false)
        expect(await can('authenticated', sig), `authenticated ${sig}`).toBe(false)
        expect(await can('service_role', sig), `service_role ${sig}`).toBe(true)
      }
      expect(await can('authenticated', 'public.has_role(user_role_t[])')).toBe(true)
    })
  })

  describe('identity + events', () => {
    it('enforces unique phone / email among live profiles', async () => {
      await q(`insert into customers (name, phone_e164, email) values ('A', '+923001234567', 'a@x.com')`)
      await expect(q(`insert into customers (name, phone_e164) values ('B', '+923001234567')`)).rejects.toThrow()
    })
    it('ingest_event is idempotent and stitch_visitor attaches anonymous history', async () => {
      const id1 = await q<{ id: string }>(`select ingest_event('{"name":"Product Viewed","anonymous_id":"anon-1","idempotency_key":"k1","properties":{"category":"Kurta"}}'::jsonb) as id`)
      const dup = await q<{ id: string | null }>(`select ingest_event('{"name":"Product Viewed","anonymous_id":"anon-1","idempotency_key":"k1"}'::jsonb) as id`)
      expect(id1[0]!.id).toBeTruthy()
      expect(dup[0]!.id).toBeNull()
      await q(`select ingest_event('{"name":"Added to Cart","anonymous_id":"anon-1"}'::jsonb)`)
      const cust = (await q<{ id: string }>(`select id from customers where email='a@x.com'`))[0]!.id
      const n = await q<{ n: number }>(`select stitch_visitor('anon-1', $1) as n`, [cust])
      expect(n[0]!.n).toBe(2)
      expect((await q<{ c: number }>(`select count(*)::int c from events where customer_id=$1`, [cust]))[0]!.c).toBe(2)
      expect((await q<{ count: number }>(`select count::int from customer_event_stats where customer_id=$1 and name='Product Viewed'`, [cust]))[0]!.count).toBe(1)
      // later events from the same browser belong to the customer immediately
      await q(`select ingest_event('{"name":"Page Viewed","anonymous_id":"anon-1"}'::jsonb)`)
      expect((await q<{ c: number }>(`select count(*)::int c from events where customer_id=$1`, [cust]))[0]!.c).toBe(3)
    })
  })

  describe('atomic limits', () => {
    it('frequency cap reserves slots up to the daily / weekly limit, and can release one', async () => {
      const cust = (await q<{ id: string }>(`select id from customers limit 1`))[0]!.id
      const take = async () => (await q<{ ok: boolean }>(`select consume_frequency_slot($1, '2026-12-20', '2026-W51', 1, 3) as ok`, [cust]))[0]!.ok
      expect(await take()).toBe(true)
      expect(await take()).toBe(false) // 1 per day
      expect((await q<{ ok: boolean }>(`select consume_frequency_slot($1, '2026-12-21', '2026-W51', 1, 3) as ok`, [cust]))[0]!.ok).toBe(true)
      expect((await q<{ ok: boolean }>(`select consume_frequency_slot($1, '2026-12-22', '2026-W51', 1, 3) as ok`, [cust]))[0]!.ok).toBe(true)
      expect((await q<{ ok: boolean }>(`select consume_frequency_slot($1, '2026-12-23', '2026-W51', 1, 3) as ok`, [cust]))[0]!.ok).toBe(false) // 3 per week
      await q(`select release_frequency_slot($1, '2026-12-22', '2026-W51')`, [cust])
      expect((await q<{ ok: boolean }>(`select consume_frequency_slot($1, '2026-12-23', '2026-W51', 1, 3) as ok`, [cust]))[0]!.ok).toBe(true)
    })
    it('email warm-up capacity is granted per minute and never over the limit', async () => {
      const g = async (wanted: number) => (await q<{ g: number }>(`select reserve_email_capacity('2026-12-20 10:00:00+00', 200, $1) as g`, [wanted]))[0]!.g
      expect(await g(150)).toBe(150)
      expect(await g(100)).toBe(50)
      expect(await g(10)).toBe(0)
      expect((await q<{ g: number }>(`select reserve_email_capacity('2026-12-20 10:01:00+00', 200, 5) as g`))[0]!.g).toBe(5)
    })
    it('provider capacity is granted per second and never over the limit', async () => {
      // a single statement batch keeps all calls inside the same wall-clock second most of the time; assert the invariant instead of timing
      const r = await q<{ g: number }>(`select public.reserve_provider_capacity('whatsapp', 25, 20) g union all select public.reserve_provider_capacity('whatsapp', 25, 20)`)
      const total = r.reduce((n, x) => n + x.g, 0)
      expect(r[0]!.g).toBeGreaterThan(0)
      expect(r[0]!.g).toBeLessThanOrEqual(20)
      expect(total).toBeLessThanOrEqual(40) // 2 seconds at most
      expect((await q<{ g: number }>(`select public.reserve_provider_capacity('sms', 5, 20) g`))[0]!.g).toBe(5) // providers have separate buckets
    })
    it('rate_limit_hit allows `limit` hits per window, per bucket and key (both argument spellings)', async () => {
      const hit = async (key: string) => (await q<{ ok: boolean }>(`select public.rate_limit_hit('track', $1, 3, 3600) ok`, [key]))[0]!.ok
      expect([await hit('1.1.1.1'), await hit('1.1.1.1'), await hit('1.1.1.1'), await hit('1.1.1.1')]).toEqual([true, true, true, false])
      expect(await hit('2.2.2.2')).toBe(true) // other key is independent
      const plan = async () => (await q<{ ok: boolean }>(`select public.rate_limit_hit(p_bucket => 'x', p_key => 'k', p_limit => 1, p_window_s => 3600) ok`))[0]!.ok
      expect([await plan(), await plan()]).toEqual([true, false])
      expect((await q<{ ok: boolean }>(`select public.rate_limit_hit(bucket => 'y', key => 'k', "limit" => 1, window_s => 3600) ok`))[0]!.ok).toBe(true)
    })
    it('job locks are exclusive until released or expired', async () => {
      const acq = async (ttl = 60) => (await q<{ ok: boolean }>(`select public.acquire_job_lock('cron:campaigns', $1) ok`, [ttl]))[0]!.ok
      expect(await acq()).toBe(true)
      expect(await acq()).toBe(false)
      await q(`select public.release_job_lock('cron:campaigns')`)
      expect(await acq()).toBe(true)
      await q(`update job_locks set locked_until = now() - interval '1 second' where name = 'cron:campaigns'`)
      expect(await acq()).toBe(true) // expired lock can be taken over
      await q(`select public.release_job_lock('cron:campaigns')`)
    })
    it('is_suppressed matches normalised phone and email', async () => {
      await q(`insert into suppression_list (type, value) values ('phone', '+923001112222'), ('email', 'no@x.com')`)
      expect((await q<{ s: boolean }>(`select public.is_suppressed(p_phone => '+923001112222') s`))[0]!.s).toBe(true)
      expect((await q<{ s: boolean }>(`select public.is_suppressed(p_email => 'No@X.com') s`))[0]!.s).toBe(true)
      expect((await q<{ s: boolean }>(`select public.is_suppressed('+923009999999', 'ok@x.com') s`))[0]!.s).toBe(false)
    })
    it('advance_warmup_stage persists the stage reached by total_sent', async () => {
      const a = (await q<{ changed: boolean; current_stage: number }>(`select * from public.advance_warmup_stage()`))[0]!
      expect(a.changed).toBe(false) // 0 emails sent: still stage 0
      await q(`select public.record_warmup_send(30000)`)
      const b = (await q<{ changed: boolean; current_stage: number; previous_stage: number }>(`select * from public.advance_warmup_stage()`))[0]!
      expect(b).toMatchObject({ changed: true, previous_stage: 0 })
      expect(b.current_stage).toBeGreaterThanOrEqual(2)
      expect((await q<{ changed: boolean }>(`select * from public.advance_warmup_stage()`))[0]!.changed).toBe(false)
    })
  })

  describe('queue wrappers (pgmq)', () => {
    it('send, read with a visibility timeout, set_vt, delete and archive', async () => {
      await q(`select public.queue_send('journey_step', '{"enrollmentId":"e1"}'::jsonb)`)
      const sent = await q<{ id: number }>(`select public.queue_send('journey_step', '{"enrollmentId":"e2"}'::jsonb, 0) id`)
      expect(Number(sent[0]!.id)).toBeGreaterThan(0)
      const batch = await q<{ queue_send_batch: number }>(`select * from public.queue_send_batch('journey_step', '[{"enrollmentId":"e3"},{"enrollmentId":"e4"}]'::jsonb)`)
      expect(batch).toHaveLength(2)

      const read = await q<{ msg_id: number; read_ct: number; message: { enrollmentId: string } }>(`select * from public.queue_read('journey_step', 60, 3)`)
      expect(read).toHaveLength(3)
      expect(read.every((r) => r.read_ct === 1)).toBe(true)
      // invisible while the visibility timeout runs
      expect(await q(`select * from public.queue_read('journey_step', 60, 10)`)).toHaveLength(1)
      // a failed consumer lets the message reappear: set_vt(0) -> read_ct 2
      const first = read[0]!
      expect((await q<{ ok: boolean }>(`select public.queue_set_vt('journey_step', $1, 0) ok`, [first.msg_id]))[0]!.ok).toBe(true)
      const again = await q<{ msg_id: number; read_ct: number }>(`select * from public.queue_read('journey_step', 60, 10)`)
      expect(again).toEqual([expect.objectContaining({ msg_id: first.msg_id, read_ct: 2 })])
      expect((await q<{ ok: boolean }>(`select public.queue_delete('journey_step', $1) ok`, [first.msg_id]))[0]!.ok).toBe(true)
      expect((await q<{ ok: boolean }>(`select public.queue_archive('journey_step', $1) ok`, [read[1]!.msg_id]))[0]!.ok).toBe(true)
      expect((await q<{ c: number }>(`select count(*)::int c from pgmq.a_journey_step`))[0]!.c).toBe(1)
      const m = (await q<{ queue_length: number; queue_name: string }>(`select * from public.queue_metrics('journey_step')`))[0]!
      expect(m.queue_name).toBe('journey_step')
      expect(Number(m.queue_length)).toBeGreaterThan(0)
      expect((await q(`select * from public.queue_metrics()`)).length).toBe(4)
    })
    it('requeue sends a delayed copy and removes the current entry; dead_letter moves it with its reason', async () => {
      await q(`delete from pgmq.q_webhook_retry`)
      await q(`select public.queue_send('webhook_retry', '{"kind":"oms","id":"o1"}'::jsonb)`)
      const [msg] = await q<{ msg_id: number; message: unknown }>(`select * from public.queue_read('webhook_retry', 60, 1)`)
      await q(`select public.queue_requeue('webhook_retry', $1, $2::jsonb, 300)`, [msg!.msg_id, JSON.stringify(msg!.message)])
      expect(await q(`select * from pgmq.q_webhook_retry`)).toHaveLength(1)
      const copy = (await q<{ read_ct: number; delayed: boolean }>(`select read_ct, vt > now() + interval '200 seconds' delayed from pgmq.q_webhook_retry`))[0]!
      expect(copy).toEqual({ read_ct: 0, delayed: true })

      const id = (await q<{ msg_id: number }>(`select msg_id from pgmq.q_webhook_retry`))[0]!.msg_id
      const dlq = await q<{ id: number | null }>(`select public.queue_dead_letter('webhook_retry', $1, 'boom') id`, [id])
      expect(dlq[0]!.id).toBeTruthy()
      expect(await q(`select * from pgmq.q_webhook_retry`)).toHaveLength(0)
      const body = (await q<{ message: { source: string; reason: string; body: { id: string }; read_ct: number } }>(`select message from pgmq.q_dead_letter order by msg_id desc limit 1`))[0]!.message
      expect(body).toMatchObject({ source: 'webhook_retry', reason: 'boom', body: { kind: 'oms', id: 'o1' }, read_ct: 0 })
      expect((await q<{ id: number | null }>(`select public.queue_dead_letter('webhook_retry', $1, 'again') id`, [id]))[0]!.id).toBeNull() // already gone
    })
    it('rejects unknown queue names', async () => {
      await expect(q(`select public.queue_send('nope', '{}'::jsonb)`)).rejects.toThrow(/unknown queue/)
      await expect(q(`select * from public.queue_read('q_send; drop table messages', 1, 1)`)).rejects.toThrow(/unknown queue/)
    })
  })

  describe('message pipeline', () => {
    const row = (key: string, extra: Record<string, unknown> = {}) => ({ idempotency_key: key, channel: 'sms', purpose: 'marketing', payload: { text: 'hi' }, to_address: '+923001234567', ...extra })
    const enqueue = async (r: Record<string, unknown>, delay: number | null = null) =>
      (await q<{ id: string | null }>(`select public.enqueue_message($1::jsonb, $2) id`, [JSON.stringify(r), delay]))[0]!.id

    it('enqueue_message inserts the row and the queue entry atomically, with defaults', async () => {
      await q(`delete from pgmq.q_send`)
      const id = await enqueue(row('enq-1'))
      expect(id).toBeTruthy()
      const m = (await q<Record<string, unknown>>(`select status::text, attempts, apply_frequency_cap, apply_quiet_hours, queued_at is not null as queued, payload from messages where id=$1`, [id]))[0]!
      expect(m).toMatchObject({ status: 'queued', attempts: 0, apply_frequency_cap: true, apply_quiet_hours: true, queued: true, payload: { text: 'hi' } })
      const entries = await q<{ message: { messageId: string }; delayed: boolean }>(`select message, vt > now() + interval '5 seconds' as delayed from pgmq.q_send`)
      expect(entries).toEqual([{ message: { messageId: id }, delayed: false }])
      // transactional messages skip frequency cap / quiet hours by default
      const t = await enqueue(row('enq-t', { purpose: 'transactional' }))
      expect((await q<{ f: boolean; qh: boolean }>(`select apply_frequency_cap f, apply_quiet_hours qh from messages where id=$1`, [t]))[0]).toEqual({ f: false, qh: false })
    })
    it('is idempotent: a duplicate key creates neither a second row nor a second queue entry', async () => {
      await q(`delete from pgmq.q_send`)
      const a = await enqueue(row('enq-dup'))
      const b = await enqueue(row('enq-dup'))
      expect(a).toBeTruthy()
      expect(b).toBeNull()
      expect((await q<{ c: number }>(`select count(*)::int c from messages where idempotency_key='enq-dup'`))[0]!.c).toBe(1)
      expect(await qlen('send')).toBe(1)
    })
    it('delays the queue entry until not_before; scheduled rows get no entry until released', async () => {
      await q(`delete from pgmq.q_send`)
      const soon = await enqueue(row('enq-soon', { not_before: new Date(Date.now() + 120_000).toISOString() }))
      expect((await q<{ d: number }>(`select extract(epoch from vt - now())::int d from pgmq.q_send where message->>'messageId' = $1`, [soon]))[0]!.d).toBeGreaterThan(100)
      expect(await q(`select * from public.queue_read('send', 30, 10)`)).toHaveLength(0) // not visible yet

      await q(`delete from pgmq.q_send`)
      const far = await enqueue(row('enq-far', { status: 'scheduled', not_before: new Date(Date.now() + 3 * 86_400_000).toISOString() }))
      expect((await q<{ status: string; queued_at: string | null }>(`select status::text, queued_at from messages where id=$1`, [far]))[0]).toEqual({ status: 'scheduled', queued_at: null })
      expect(await qlen('send')).toBe(0)
      await expect(enqueue(row('enq-bad', { status: 'sent' }))).rejects.toThrow(/status must be/)
    })
    it('release_scheduled_messages moves only due rows to queued and enqueues them', async () => {
      await q(`delete from pgmq.q_send`)
      const due = await enqueue(row('rel-due', { status: 'scheduled', not_before: new Date(Date.now() - 1000).toISOString() }))
      await enqueue(row('rel-later', { status: 'scheduled', not_before: new Date(Date.now() + 86_400_000).toISOString() }))
      const n = (await q<{ n: number }>(`select public.release_scheduled_messages(100) n`))[0]!.n
      expect(n).toBe(1)
      expect((await q<{ status: string }>(`select status::text from messages where id=$1`, [due]))[0]!.status).toBe('queued')
      expect((await q<{ message: { messageId: string } }>(`select message from pgmq.q_send`)).map((r) => r.message.messageId)).toEqual([due])
      expect((await q<{ n: number }>(`select public.release_scheduled_messages(100) n`))[0]!.n).toBe(0)
    })
    it('claim_message_for_send is atomic: one winner, attempts + 1, lease; expired leases can be taken over', async () => {
      const id = (await enqueue(row('claim-1')))!
      const first = await q<{ id: string; status: string; attempts: number; locked_until: string }>(`select * from public.claim_message_for_send($1, 100)`, [id])
      expect(first).toHaveLength(1)
      expect(first[0]).toMatchObject({ id, status: 'sending', attempts: 1 })
      expect(new Date(first[0]!.locked_until).getTime()).toBeGreaterThan(Date.now() + 60_000)
      expect(await q(`select * from public.claim_message_for_send($1, 100)`, [id])).toHaveLength(0) // live lease: second consumer loses
      await q(`update messages set locked_until = now() - interval '1 second' where id=$1`, [id]) // consumer crashed
      const takeover = await q<{ attempts: number }>(`select * from public.claim_message_for_send(p_id => $1, p_lease_s => 100)`, [id])
      expect(takeover[0]!.attempts).toBe(2)
      await q(`update messages set status='sent' where id=$1`, [id])
      expect(await q(`select * from public.claim_message_for_send($1, 100)`, [id])).toHaveLength(0) // finished rows are never claimed
      expect(await q(`select * from public.claim_message_for_send($1, 100)`, [uuid()])).toHaveLength(0)
    })
    it('sweep_orphan_messages re-enqueues stale queued rows and expired sending leases, not fresh or deferred ones', async () => {
      const stale = (await enqueue(row('sw-stale')))!
      const fresh = (await enqueue(row('sw-fresh')))!
      const deferred = (await enqueue(row('sw-deferred', { not_before: new Date(Date.now() + 3_600_000).toISOString() })))!
      const crashed = (await enqueue(row('sw-crashed')))!
      await q(`update messages set queued_at = now() - interval '40 minutes' where id in ($1, $2)`, [stale, deferred])
      await q(`update messages set status='sending', locked_until = now() - interval '10 minutes' where id=$1`, [crashed])
      await q(`delete from pgmq.q_send`)
      const n = (await q<{ n: number }>(`select public.sweep_orphan_messages(15, 100) n`))[0]!.n
      expect(n).toBe(2)
      const ids = (await q<{ message: { messageId: string } }>(`select message from pgmq.q_send`)).map((r) => r.message.messageId).sort()
      expect(ids).toEqual([stale, crashed].sort())
      expect(ids).not.toContain(fresh)
      expect((await q<{ status: string }>(`select status::text from messages where id=$1`, [crashed]))[0]!.status).toBe('queued')
      expect((await q<{ n: number }>(`select public.sweep_orphan_messages(15, 100) n`))[0]!.n).toBe(0) // stamped: not swept twice
    })
    it('sweep_webhook_retries re-enqueues overdue pending OMS outbox rows and deliveries once', async () => {
      await q(`delete from pgmq.q_webhook_retry`)
      const o = (await q<{ id: string }>(`insert into oms_outbox (order_ref, action, tag, next_attempt_at) values ('#1001', 'tag', 'x', now() - interval '30 minutes') returning id`))[0]!.id
      await q(`insert into oms_outbox (order_ref, action, tag, next_attempt_at) values ('#1002', 'tag', 'x', now() + interval '30 minutes')`)
      const hook = (await q<{ id: string }>(`insert into outgoing_webhooks (url, secret) values ('https://example.com/h', 's') returning id`))[0]!.id
      const d = (await q<{ id: string }>(`insert into webhook_deliveries (webhook_id, event, payload, next_attempt_at) values ($1, 'message.replied', '{}', now() - interval '20 minutes') returning id`, [hook]))[0]!.id
      expect((await q<{ n: number }>(`select public.sweep_webhook_retries(10, 100) n`))[0]!.n).toBe(2)
      const jobs = (await q<{ message: { kind: string; id: string } }>(`select message from pgmq.q_webhook_retry`)).map((r) => r.message)
      expect(jobs).toEqual(expect.arrayContaining([{ kind: 'oms', id: o }, { kind: 'outgoing', id: d }]))
      expect((await q<{ n: number }>(`select public.sweep_webhook_retries(10, 100) n`))[0]!.n).toBe(0)
    })
    it('prune_ephemeral cleans throttle tables and old queue archives', async () => {
      await q(`insert into rate_limits (bucket, key, window_start, count) values ('old', 'k', now() - interval '5 days', 1)`)
      await q(`insert into pgmq.a_send (msg_id, read_ct, enqueued_at, archived_at, vt, message) values (999999, 1, now() - interval '40 days', now() - interval '40 days', now(), '{}')`)
      await q(`select public.prune_ephemeral()`)
      expect((await q<{ c: number }>(`select count(*)::int c from rate_limits where bucket='old'`))[0]!.c).toBe(0)
      expect((await q<{ c: number }>(`select count(*)::int c from pgmq.a_send where msg_id=999999`))[0]!.c).toBe(0)
    })
  })

  describe('orders, merge, RFM + lifecycle', () => {
    it('recompute_customer_stats derives totals and COD behaviour', async () => {
      const c = (await q<{ id: string }>(`insert into customers (name, phone_e164) values ('Bilal', '+923217654321') returning id`))[0]!.id
      await q(`insert into orders (customer_id, payment_method, oms_stage, total, placed_at) values
        ($1,'cod','delivered',5000, now() - interval '100 days'), ($1,'cod','refused',3000, now() - interval '80 days'),
        ($1,'cod','returned',2000, now() - interval '70 days'), ($1,'prepaid','delivered',9000, now() - interval '65 days'), ($1,'cod','cancelled',1000, now())`, [c])
      await q(`select recompute_customer_stats($1)`, [c])
      const r = (await q<Record<string, string | number>>(`select total_orders, total_spent::float, cod_orders, cod_refused, cod_returned, cod_return_rate::float from customers where id=$1`, [c]))[0]!
      expect(r.total_orders).toBe(4) // cancelled order excluded
      expect(Number(r.total_spent)).toBe(19000)
      expect(r.cod_orders).toBe(3)
      expect(r.cod_refused).toBe(1)
      expect(r.cod_returned).toBe(1)
      expect(Number(r.cod_return_rate)).toBeCloseTo(66.67, 1) // 2 of 3 closed COD orders
    })
    it('RFM scores and lifecycle stage', async () => {
      await q(`insert into customers (name, phone_e164, total_orders, total_spent, first_order_at, last_order_at) values
        ('New', '+923001000001', 1, 4000, now() - interval '5 days', now() - interval '5 days'),
        ('Active', '+923001000002', 4, 40000, now() - interval '300 days', now() - interval '20 days'),
        ('AtRisk', '+923001000003', 2, 9000, now() - interval '300 days', now() - interval '90 days'),
        ('Lapsed', '+923001000004', 2, 9000, now() - interval '500 days', now() - interval '200 days')`)
      await q(`select refresh_customer_calculated()`)
      const lc = Object.fromEntries((await q<{ name: string; lifecycle: string; rfm_r: number; rfm_f: number }>(`select name, lifecycle::text, rfm_r, rfm_f from customers where name in ('New','Active','AtRisk','Lapsed')`)).map((r) => [r.name, r]))
      expect(lc.New).toMatchObject({ lifecycle: 'new', rfm_r: 5, rfm_f: 1 })
      expect(lc.Active).toMatchObject({ lifecycle: 'active', rfm_r: 5, rfm_f: 4 })
      expect(lc.AtRisk).toMatchObject({ lifecycle: 'at-risk', rfm_r: 3 })
      expect(lc.Lapsed).toMatchObject({ lifecycle: 'lapsed', rfm_r: 2 })
      expect((await q<{ c: number }>(`select count(*)::int c from lifecycle_snapshots`))[0]!.c).toBeGreaterThan(0)
    })
    it('merge_customers moves data, keeps the most conservative consent and records the merge', async () => {
      const a = (await q<{ id: string }>(`insert into customers (name, phone_e164) values ('Dup A', '+923009990001') returning id`))[0]!.id
      const b = (await q<{ id: string }>(`insert into customers (name, email) values ('Dup B', 'dup@x.com') returning id`))[0]!.id
      await q(`insert into consents (customer_id, channel, status) values ($1,'sms','opted_in'), ($2,'sms','opted_out')`, [a, b])
      await q(`insert into customer_identities (customer_id, type, value) values ($1,'email','dup@x.com')`, [b])
      await q(`select ingest_event(jsonb_build_object('name','Page Viewed','customer_id',$1::text))`, [b])
      await q(`select merge_customers($1, $2, null, 'same person')`, [a, b])
      const p = (await q<{ email: string; phone_e164: string }>(`select email, phone_e164 from customers where id=$1`, [a]))[0]!
      expect(p).toMatchObject({ email: 'dup@x.com', phone_e164: '+923009990001' })
      expect((await q<{ merged_into: string }>(`select merged_into from customers where id=$1`, [b]))[0]!.merged_into).toBe(a)
      expect((await q<{ status: string }>(`select status::text from consents where customer_id=$1 and channel='sms'`, [a]))[0]!.status).toBe('opted_out')
      expect((await q<{ c: number }>(`select count(*)::int c from events where customer_id=$1`, [a]))[0]!.c).toBe(1)
      const m = await q<{ snapshot: { profile: { name: string } } }>(`select snapshot from customer_merges where primary_id=$1`, [a])
      expect(m[0]!.snapshot.profile.name).toBe('Dup B')
      expect((await q(`select 1 from customer_facts where id=$1`, [b])).length).toBe(0) // merged profile is hidden
    })
    it('reporting views aggregate campaign results with revenue and cost', async () => {
      const camp = (await q<{ id: string }>(`insert into campaigns (name, channel) values ('Winter', 'whatsapp') returning id`))[0]!.id
      const c = (await q<{ id: string }>(`select id from customers limit 1`))[0]!.id
      const order = (await q<{ id: string }>(`insert into orders (customer_id, total, placed_at) values ($1, 8500, now()) returning id`, [c]))[0]!.id
      const m = (await q<{ id: string }>(`insert into messages (idempotency_key, customer_id, channel, campaign_id, status, sent_at, delivered_at, read_at, clicked_at, cost) values ('t1',$1,'whatsapp',$2,'read',now(),now(),now(),now(),6.5) returning id`, [c, camp]))[0]!.id
      await q(`insert into messages (idempotency_key, customer_id, channel, campaign_id, status, sent_at, is_test) values ('t2',$1,'whatsapp',$2,'sent',now(),true)`, [c, camp])
      await q(`insert into attributions (order_id, customer_id, message_id, campaign_id, channel, touch_type, touch_at, revenue) values ($1,$2,$3,$4,'whatsapp','click',now(),8500)`, [order, c, m, camp])
      const r = (await q<Record<string, number>>(`select sent::int, delivered::int, opened::int, clicked::int, conversions::int, revenue::float, cost::float, roas::float from v_campaign_stats where campaign_id=$1`, [camp]))[0]!
      expect(r).toMatchObject({ sent: 1, delivered: 1, opened: 1, clicked: 1, conversions: 1, revenue: 8500, cost: 6.5 }) // [TEST] sends excluded
      expect(r.roas).toBeCloseTo(1307.69, 1)
    })
  })
})
