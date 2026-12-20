-- Mendeez Engage :: 0011 scheduling (Supabase pg_cron + pg_net)
--
-- pg_cron runs in UTC. Pakistan time (PKT) is UTC+5 with no DST:  02:00 PKT = 21:00 UTC (previous day),  Monday 09:00 PKT = Monday 04:00 UTC.
-- Time-critical work is HTTP: pg_net calls the secured Next.js endpoints with `Authorization: Bearer <CRON_SECRET>`.
-- SQL-only work (partitions, pruning, RFM, bought-together, releasing scheduled messages, queue sweeps) runs directly in the database.
--
-- ONE-TIME SETUP (SQL editor, as postgres; the values are NOT stored in this repo or in any table other than the vault):
--   select vault.create_secret('https://engage.example.com', 'mendeez_app_url');     -- PUBLIC_BASE_URL of the deployed Next.js app
--   select vault.create_secret('<same value as the CRON_SECRET env var>', 'mendeez_cron_secret');
-- Rotate:  select vault.update_secret((select id from vault.secrets where name = 'mendeez_cron_secret'), '<new secret>');
-- Until both secrets exist, call_app() only logs a warning (the SQL-only jobs keep working).
--
-- Inspect:  select * from cron.job;   select * from cron.job_run_details order by start_time desc limit 20;
--           select * from net._http_response order by created desc limit 20;

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- POST to an app endpoint, e.g. call_app('/api/cron/campaigns'). Returns the pg_net request id (null when not configured).
-- timeout_ms: the drain loop may run ~55s; the Vercel/Node route must answer within it.
create or replace function public.call_app(path text, body jsonb default '{}'::jsonb, timeout_ms int default 60000) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_base   text;
  v_secret text;
  v_req    bigint;
begin
  select decrypted_secret into v_base from vault.decrypted_secrets where name = 'mendeez_app_url' limit 1;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'mendeez_cron_secret' limit 1;
  if v_base is null or v_secret is null then
    raise warning 'call_app(%): vault secrets mendeez_app_url / mendeez_cron_secret are not set', path;
    return null;
  end if;
  select net.http_post(
    url := rtrim(v_base, '/') || path,
    body := body,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_secret),
    timeout_milliseconds := timeout_ms
  ) into v_req;
  return v_req;
end $$;

revoke execute on function public.call_app(text, jsonb, int) from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke execute on function public.call_app(text, jsonb, int) from anon; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then revoke execute on function public.call_app(text, jsonb, int) from authenticated; end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.call_app(text, jsonb, int) to service_role; end if;
end $$;

-- ---------------------------------------------------------------- every minute
-- queue worker: claims batches from pgmq, sends, acks / retries / dead-letters (loops for ~55s per call)
select cron.schedule('mendeez-queue-drain',     '* * * * *', $$select public.call_app('/api/queue/drain')$$);
-- campaign scheduler (due campaigns / throttled batches)
select cron.schedule('mendeez-campaigns',       '* * * * *', $$select public.call_app('/api/cron/campaigns')$$);
-- journey step runner (enqueues due enrollments; cart / scheduled-journey scanners)
select cron.schedule('mendeez-journeys',        '* * * * *', $$select public.call_app('/api/cron/journeys')$$);
-- COD confirmation timers: reminder after 4h, "Unconfirmed" after 24h
select cron.schedule('mendeez-cod',             '* * * * *', $$select public.call_app('/api/cron/cod')$$);
-- OMS write-back outbox + outgoing webhooks (enqueues what is due on the webhook_retry queue)
select cron.schedule('mendeez-outbox',          '* * * * *', $$select public.call_app('/api/cron/outbox')$$);
-- scheduled (far-future / throttled) messages whose time has come: atomic status change + queue entry, no HTTP needed
select cron.schedule('mendeez-release-scheduled', '* * * * *', $$select public.release_scheduled_messages(2000)$$);

-- ---------------------------------------------------------------- every 5 minutes: safety nets (SQL only)
select cron.schedule('mendeez-sweep-messages',  '*/5 * * * *', $$select public.sweep_orphan_messages(15, 1000)$$);
select cron.schedule('mendeez-sweep-retries',   '*/5 * * * *', $$select public.sweep_webhook_retries(10, 500)$$);

-- ---------------------------------------------------------------- every 15 minutes
-- provider / queue health, segment refresh
select cron.schedule('mendeez-monitor',         '*/15 * * * *', $$select public.call_app('/api/cron/monitor')$$);
-- email IP warm-up: reputation (bounce / complaint slowdown), stage ramp, throttle row purge
select cron.schedule('mendeez-warmup',          '*/15 * * * *', $$select public.call_app('/api/cron/warmup')$$);

-- ---------------------------------------------------------------- hourly
-- browse abandonment, GTECH sync (outlet purchases at most 1h old), Shopify history import, WhatsApp template approvals
select cron.schedule('mendeez-hourly',          '0 * * * *', $$select public.call_app('/api/cron/hourly')$$);

-- ---------------------------------------------------------------- daily (night in Pakistan)
-- 01:50 PKT (20:50 UTC): SQL-only steps first so RFM / lifecycle / bought-together are fresh for the recommendation scoring at 02:00 PKT
select cron.schedule('mendeez-daily-sql',       '50 20 * * *', $$
  select public.ensure_event_partitions(3);
  select public.prune_ephemeral();
  select public.refresh_customer_calculated();
  select public.refresh_bought_together();
  delete from cron.job_run_details where end_time < now() - interval '7 days';
$$);
-- 02:00 PKT (21:00 UTC): Shopify catalogue + GTECH sync, recommendation scoring, segment refresh, birthdays, WhatsApp templates
select cron.schedule('mendeez-daily',           '0 21 * * *', $$select public.call_app('/api/cron/daily')$$);

-- ---------------------------------------------------------------- weekly
-- Monday 09:00 PKT (04:00 UTC): weekly results e-mail to managers
select cron.schedule('mendeez-weekly',          '0 4 * * 1', $$select public.call_app('/api/cron/weekly')$$);
