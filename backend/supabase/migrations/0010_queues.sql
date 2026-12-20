-- Mendeez Engage :: 0010 durable queues (Supabase pgmq), atomic send/claim functions, rate limits, job locks
--
-- Queues and shared counters (replacing any external queue or key-value store). Everything runs inside Postgres:
--   * queues:   pgmq (`send`, `journey_step`, `webhook_retry`, `dead_letter`) with visibility timeouts. The pgmq schema is NOT exposed
--               through PostgREST; the Next.js server reaches it only through the `public.queue_*` wrappers below (service_role only).
--   * the message row is the source of truth; the queue only carries `{"messageId": "<uuid>"}`.
--   * `enqueue_message` inserts the row and the queue entry in ONE transaction (no row without a queue entry), idempotent on
--     messages.idempotency_key. `claim_message_for_send` is the atomic queued -> sending claim with a lease.
--
-- RPC contract (named arguments exactly as sent by PostgREST; see src/server/queue/rpc.ts for the TypeScript side):
--   enqueue_message(p_row jsonb, p_delay_seconds int default null)          -> uuid | null (null = duplicate idempotency key)
--   release_scheduled_messages(p_limit int default 2000)                    -> int  (scheduled -> queued + enqueued)
--   claim_message_for_send(p_id uuid, p_lease_s int default 100)            -> setof messages (empty = not claimable)
--   sweep_orphan_messages(p_stale_minutes int default 15, p_limit int default 1000) -> int
--   sweep_webhook_retries(p_stale_minutes int default 10, p_limit int default 500)  -> int
--   queue_send(queue_name, msg jsonb, delay_seconds int default 0)          -> bigint
--   queue_send_batch(queue_name, msgs jsonb /* json array */, delay_seconds int default 0) -> setof bigint
--   queue_read(queue_name, vt int, qty int)                                 -> table(msg_id, read_ct, enqueued_at, visible_at, message)
--   queue_delete / queue_archive(queue_name, msg_id bigint)                 -> boolean
--   queue_set_vt(queue_name, msg_id bigint, vt int)                         -> boolean
--   queue_requeue(queue_name, msg_id bigint, msg jsonb, delay_seconds int)  -> bigint (delayed copy + delete, atomic; resets read_ct)
--   queue_dead_letter(queue_name, msg_id bigint, reason text)               -> bigint | null (moves to dead_letter, atomic)
--   queue_metrics(name text default null)                                   -> table(queue_name, queue_length, newest_msg_age_sec, oldest_msg_age_sec, total_messages)
--   reserve_provider_capacity(p_provider text, p_wanted int, p_per_second int) -> int granted (0..wanted)
--   rate_limit_hit(p_bucket text, p_key text, p_limit int, p_window_s int)  -> boolean (true = allowed)
--       (overload with the argument names bucket, key, "limit", window_s also exists)
--   acquire_job_lock(p_name text, p_ttl_s int, p_holder text default null)  -> boolean ; release_job_lock(p_name text, p_holder text default null)
--   is_suppressed(p_phone text default null, p_email text default null)     -> boolean (inputs already normalised: E.164 phone, lower-case email)
--   advance_warmup_stage()                                                  -> table(previous_stage, current_stage, changed, total_sent)

-- ---------------------------------------------------------------- extension + queues
do $$
begin
  if to_regnamespace('pgmq') is null then
    if exists (select 1 from pg_available_extensions where name = 'pgmq') then
      create extension if not exists pgmq;
    else
      raise exception 'pgmq is not available: enable the "pgmq" extension (Supabase Dashboard > Database > Extensions)';
    end if;
  end if;
end $$;

select pgmq.create('send');          -- {messageId}                      vt 120s
select pgmq.create('journey_step');  -- {enrollmentId}                   vt 60s
select pgmq.create('webhook_retry'); -- {kind:'oms'|'outgoing', id}      vt 60s
select pgmq.create('dead_letter');   -- {source, body, reason, read_ct}

-- ---------------------------------------------------------------- new columns
alter table public.messages add column if not exists locked_until timestamptz;  -- lease of the consumer that claimed the row
alter table public.uploads add column if not exists error_csv text;             -- error-rows CSV of an import (served by the admin API)
alter table public.ip_warmup_state add column if not exists current_stage int not null default 0;

create index if not exists messages_queued_sweep_idx on public.messages (queued_at) where status = 'queued';
create index if not exists messages_sending_lease_idx on public.messages (locked_until) where status = 'sending';

-- ---------------------------------------------------------------- new tables (service role only: RLS on, no policies)
create table public.job_locks (
  name         text primary key,
  holder       text,
  locked_at    timestamptz not null default now(),
  locked_until timestamptz not null
);

create table public.rate_limits (          -- fixed-window counters (public endpoints: per IP / per key)
  bucket       text not null,
  key          text not null,
  window_start timestamptz not null,
  count        int not null default 0,
  primary key (bucket, key, window_start)
);

create table public.provider_throttle_second (   -- per-second provider throughput (WhatsApp / SMS / push / email API calls)
  provider text not null,
  second   timestamptz not null,
  used     int not null default 0,
  primary key (provider, second)
);

alter table public.job_locks enable row level security;
alter table public.rate_limits enable row level security;
alter table public.provider_throttle_second enable row level security;

-- ---------------------------------------------------------------- helpers
create or replace function public.assert_queue(queue_name text) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if queue_name is null or queue_name not in ('send', 'journey_step', 'webhook_retry', 'dead_letter') then
    raise exception 'unknown queue: %', queue_name;
  end if;
end $$;

-- ---------------------------------------------------------------- queue wrappers (pgmq is not reachable through PostgREST)
create or replace function public.queue_send(queue_name text, msg jsonb, delay_seconds int default 0) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v bigint;
begin
  perform public.assert_queue(queue_name);
  select s into v from pgmq.send(queue_name, msg, coalesce(delay_seconds, 0)) s;
  return v;
end $$;

create or replace function public.queue_send_batch(queue_name text, msgs jsonb, delay_seconds int default 0) returns setof bigint
language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_queue(queue_name);
  if msgs is null or jsonb_typeof(msgs) <> 'array' or jsonb_array_length(msgs) = 0 then
    return;
  end if;
  return query select s from pgmq.send_batch(queue_name, array(select jsonb_array_elements(msgs)), coalesce(delay_seconds, 0)) s;
end $$;

create or replace function public.queue_read(queue_name text, vt int, qty int)
returns table (msg_id bigint, read_ct int, enqueued_at timestamptz, visible_at timestamptz, message jsonb)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
begin
  perform public.assert_queue(queue_name);
  return query select r.msg_id, r.read_ct, r.enqueued_at, r.vt, r.message from pgmq.read(queue_name, vt, qty) r;
end $$;

create or replace function public.queue_delete(queue_name text, msg_id bigint) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_queue(queue_name);
  return pgmq.delete(queue_name, msg_id);
end $$;

create or replace function public.queue_archive(queue_name text, msg_id bigint) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_queue(queue_name);
  return pgmq.archive(queue_name, msg_id);
end $$;

-- Change the visibility timeout of a message (retry with backoff: make it invisible for N seconds).
create or replace function public.queue_set_vt(queue_name text, msg_id bigint, vt int) returns boolean
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform public.assert_queue(queue_name);
  select count(*) into n from pgmq.set_vt(queue_name, msg_id, vt);
  return n > 0;
end $$;

-- Deferral that does not count as a failed read: delayed copy + delete of the current entry in one transaction.
create or replace function public.queue_requeue(queue_name text, msg_id bigint, msg jsonb, delay_seconds int default 0) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v bigint;
begin
  perform public.assert_queue(queue_name);
  select s into v from pgmq.send(queue_name, msg, coalesce(delay_seconds, 0)) s;
  perform pgmq.delete(queue_name, msg_id);
  return v;
end $$;

-- Poison / exhausted message -> dead_letter queue ({source, body, reason, read_ct}), removed from the source queue, atomically.
create or replace function public.queue_dead_letter(queue_name text, msg_id bigint, reason text default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_body jsonb;
  v_reads int;
  v bigint;
begin
  perform public.assert_queue(queue_name);
  execute format('select message, read_ct from pgmq.%I where msg_id = $1', 'q_' || queue_name) into v_body, v_reads using msg_id;
  if v_reads is null then
    return null; -- already handled (no such entry)
  end if;
  select s into v from pgmq.send('dead_letter', jsonb_build_object('source', queue_name, 'body', v_body, 'reason', reason, 'read_ct', v_reads), 0) s;
  perform pgmq.delete(queue_name, msg_id);
  return v;
end $$;

create or replace function public.queue_metrics(name text default null)
returns table (queue_name text, queue_length bigint, newest_msg_age_sec int, oldest_msg_age_sec int, total_messages bigint)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare q text;
begin
  for q in select unnest(case when name is null then array['send', 'journey_step', 'webhook_retry', 'dead_letter'] else array[name] end) loop
    perform public.assert_queue(q);
    return query select m.queue_name, m.queue_length, m.newest_msg_age_sec, m.oldest_msg_age_sec, m.total_messages from pgmq.metrics(q) m;
  end loop;
end $$;

-- ---------------------------------------------------------------- message pipeline (atomic)
-- Idempotent insert + queue entry in one transaction. `p_row` holds the messages columns (see core/send.ts EnqueueRequest).
-- status 'scheduled' (far-future send) gets NO queue entry: release_scheduled_messages() queues it when due.
-- p_delay_seconds defaults to the time until not_before.
create or replace function public.enqueue_message(p_row jsonb, p_delay_seconds int default null) returns uuid
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare
  r        public.messages;
  v_id     uuid;
  v_status text;
  v_delay  int;
  v_purpose public.purpose_t;
begin
  r := jsonb_populate_record(null::public.messages, p_row);
  if r.idempotency_key is null or r.channel is null then
    raise exception 'enqueue_message: idempotency_key and channel are required';
  end if;
  v_status := coalesce(r.status, 'queued');
  if v_status not in ('queued', 'scheduled') then
    raise exception 'enqueue_message: status must be queued or scheduled, got %', v_status;
  end if;
  v_purpose := coalesce(r.purpose, 'marketing');

  insert into public.messages (
    idempotency_key, customer_id, channel, purpose, status, status_reason, campaign_id, campaign_version_id, journey_id, journey_node_key,
    enrollment_id, order_id, template_id, purpose_tag, to_address, payload, apply_frequency_cap, apply_quiet_hours, smart_send,
    fallback_to_sms, fallback_of, is_test, not_before, queued_at)
  values (
    r.idempotency_key, r.customer_id, r.channel, v_purpose, v_status, r.status_reason, r.campaign_id, r.campaign_version_id, r.journey_id, r.journey_node_key,
    r.enrollment_id, r.order_id, r.template_id, r.purpose_tag, r.to_address, coalesce(r.payload, '{}'::jsonb),
    coalesce(r.apply_frequency_cap, v_purpose = 'marketing'), coalesce(r.apply_quiet_hours, v_purpose = 'marketing'), coalesce(r.smart_send, false),
    coalesce(r.fallback_to_sms, false), r.fallback_of, coalesce(r.is_test, false), r.not_before,
    case when v_status = 'queued' then coalesce(r.queued_at, now()) else null end)
  on conflict (idempotency_key) do nothing
  returning id into v_id;

  if v_id is null then
    return null; -- duplicate: already enqueued before, so there is no second send
  end if;
  if v_status = 'queued' then
    v_delay := greatest(0, coalesce(p_delay_seconds, case when r.not_before is not null then ceil(extract(epoch from (r.not_before - now())))::int else 0 end));
    perform pgmq.send('send', jsonb_build_object('messageId', v_id), v_delay);
  end if;
  return v_id;
end $$;

-- Cron: scheduled -> queued (+ queue entries), atomic. Safe to run concurrently (skip locked).
create or replace function public.release_scheduled_messages(p_limit int default 2000) returns int
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare ids uuid[];
begin
  with due as (
    select m.id from public.messages m where m.status = 'scheduled' and m.not_before <= now() order by m.not_before limit p_limit for update skip locked
  ), upd as (
    update public.messages m set status = 'queued', queued_at = now() from due where m.id = due.id returning m.id
  )
  select coalesce(array_agg(upd.id), '{}') into ids from upd;
  if cardinality(ids) > 0 then
    perform pgmq.send_batch('send', array(select jsonb_build_object('messageId', x) from unnest(ids) x), 0);
  end if;
  return cardinality(ids);
end $$;

-- Atomic claim: queued -> sending (attempts + 1, lease). A 'sending' row whose lease expired (consumer crashed) can be claimed
-- again. Returns the claimed row, or no row when somebody else owns it / it is already finished.
-- Keep p_lease_s below the `send` queue visibility timeout (120s) so a re-read always finds the lease expired.
create or replace function public.claim_message_for_send(p_id uuid, p_lease_s int default 100) returns setof public.messages
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
begin
  return query
  with u as (
    update public.messages m
       set status = 'sending', attempts = m.attempts + 1, locked_until = now() + make_interval(secs => p_lease_s)
     where m.id = p_id
       and (m.status = 'queued' or (m.status = 'sending' and coalesce(m.locked_until, '-infinity'::timestamptz) < now()))
    returning m.*
  )
  select * from u;
end $$;

-- Safety net (cron, every few minutes): re-enqueue rows that lost their queue entry.
--   * 'queued' and neither queued nor due for p_stale_minutes
--   * 'sending' whose lease expired more than 2 minutes ago (consumer died)
-- Duplicate queue entries are harmless: claim_message_for_send is atomic.
-- Consumers that defer/retry a message should set messages.not_before to the retry time so it is not swept early.
create or replace function public.sweep_orphan_messages(p_stale_minutes int default 15, p_limit int default 1000) returns int
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare ids uuid[];
begin
  with cand as (
    select m.id from public.messages m
     where (m.status = 'queued'
            and greatest(coalesce(m.queued_at, '-infinity'::timestamptz), coalesce(m.not_before, '-infinity'::timestamptz)) < now() - make_interval(mins => p_stale_minutes))
        or (m.status = 'sending' and coalesce(m.locked_until, '-infinity'::timestamptz) < now() - interval '2 minutes')
     order by m.created_at
     limit p_limit
       for update skip locked
  ), upd as (
    update public.messages m set status = 'queued', queued_at = now() from cand where m.id = cand.id returning m.id
  )
  select coalesce(array_agg(upd.id), '{}') into ids from upd;
  if cardinality(ids) > 0 then
    perform pgmq.send_batch('send', array(select jsonb_build_object('messageId', x) from unnest(ids) x), 0);
  end if;
  return cardinality(ids);
end $$;

-- Safety net for the webhook_retry queue: OMS outbox rows / outgoing deliveries that are pending and overdue by p_stale_minutes
-- (queue entry lost). next_attempt_at is moved to now() so a row is swept at most once per p_stale_minutes.
create or replace function public.sweep_webhook_retries(p_stale_minutes int default 10, p_limit int default 500) returns int
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare oms uuid[]; outg uuid[];
begin
  with cand as (
    select o.id from public.oms_outbox o where o.status = 'pending' and o.next_attempt_at < now() - make_interval(mins => p_stale_minutes)
     order by o.next_attempt_at limit p_limit for update skip locked
  ), upd as (
    update public.oms_outbox o set next_attempt_at = now() from cand where o.id = cand.id returning o.id
  )
  select coalesce(array_agg(upd.id), '{}') into oms from upd;
  with cand as (
    select d.id from public.webhook_deliveries d where d.status = 'pending' and d.next_attempt_at < now() - make_interval(mins => p_stale_minutes)
     order by d.next_attempt_at limit p_limit for update skip locked
  ), upd as (
    update public.webhook_deliveries d set next_attempt_at = now() from cand where d.id = cand.id returning d.id
  )
  select coalesce(array_agg(upd.id), '{}') into outg from upd;
  if cardinality(oms) > 0 then
    perform pgmq.send_batch('webhook_retry', array(select jsonb_build_object('kind', 'oms', 'id', x) from unnest(oms) x), 0);
  end if;
  if cardinality(outg) > 0 then
    perform pgmq.send_batch('webhook_retry', array(select jsonb_build_object('kind', 'outgoing', 'id', x) from unnest(outg) x), 0);
  end if;
  return cardinality(oms) + cardinality(outg);
end $$;

-- ---------------------------------------------------------------- throughput, rate limits, locks
-- Per-second provider throughput shared by every drain invocation. Same pattern as reserve_email_capacity.
create or replace function public.reserve_provider_capacity(p_provider text, p_wanted int, p_per_second int) returns int
language plpgsql set search_path = '' as $$
declare
  v_sec timestamptz := date_trunc('second', now());
  u int;
  g int;
begin
  insert into public.provider_throttle_second (provider, second, used) values (p_provider, v_sec, 0) on conflict on constraint provider_throttle_second_pkey do nothing;
  select t.used into u from public.provider_throttle_second t where t.provider = p_provider and t.second = v_sec for update;
  g := greatest(0, least(p_wanted, p_per_second - u));
  update public.provider_throttle_second t set used = t.used + g where t.provider = p_provider and t.second = v_sec;
  return g;
end $$;

-- Fixed-window counter for public endpoints. true = allowed, false = over the limit.
create or replace function public.rate_limit_hit(p_bucket text, p_key text, p_limit int, p_window_s int) returns boolean
language plpgsql set search_path = '' as $$
declare
  v_start timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_s) * p_window_s);
  v_count int;
begin
  insert into public.rate_limits as rl (bucket, key, window_start, count) values (p_bucket, p_key, v_start, 1)
  on conflict on constraint rate_limits_pkey do update set count = rl.count + 1
  returning rl.count into v_count;
  return v_count <= p_limit;
end $$;

-- same function with the argument names written in the migration plan (bigint arguments keep the two signatures distinct)
create or replace function public.rate_limit_hit(bucket text, key text, "limit" bigint, window_s bigint) returns boolean
language sql set search_path = '' as $$
  select public.rate_limit_hit(bucket, key, "limit"::int, window_s::int)
$$;

-- Cooperative lock so overlapping cron invocations do not run the same job twice. Expires by itself after p_ttl_s.
create or replace function public.acquire_job_lock(p_name text, p_ttl_s int, p_holder text default null) returns boolean
language plpgsql set search_path = '' as $$
declare n int;
begin
  insert into public.job_locks as jl (name, holder, locked_at, locked_until)
  values (p_name, p_holder, now(), now() + make_interval(secs => p_ttl_s))
  on conflict on constraint job_locks_pkey do update
    set holder = excluded.holder, locked_at = excluded.locked_at, locked_until = excluded.locked_until
    where jl.locked_until < now();
  get diagnostics n = row_count;
  return n > 0;
end $$;

create or replace function public.release_job_lock(p_name text, p_holder text default null) returns void
language sql set search_path = '' as $$
  delete from public.job_locks jl where jl.name = p_name and (p_holder is null or jl.holder = p_holder)
$$;

-- ---------------------------------------------------------------- suppression + warm-up helpers
create or replace function public.is_suppressed(p_phone text default null, p_email text default null) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.suppression_list s
     where (p_phone is not null and s.type = 'phone' and s.value = p_phone)
        or (p_email is not null and s.type = 'email' and s.value = lower(p_email))
  )
$$;

-- Persists the IP warm-up stage reached (highest stage whose min_total_sent <= total_sent). Used by the warm-up ramp cron.
create or replace function public.advance_warmup_stage() returns table (previous_stage int, current_stage int, changed boolean, total_sent bigint)
language plpgsql set search_path = '' as $$
#variable_conflict use_variable
declare
  v_prev int;
  v_total bigint;
  v_new int;
begin
  select s.current_stage, s.total_sent into v_prev, v_total from public.ip_warmup_state s where s.id = 1 for update;
  select st.idx into v_new from public.ip_warmup_stages st where st.min_total_sent <= v_total order by st.min_total_sent desc limit 1;
  v_new := coalesce(v_new, 0);
  if v_new is distinct from v_prev then
    update public.ip_warmup_state s set current_stage = v_new, updated_at = now() where s.id = 1;
  end if;
  return query select v_prev, v_new, v_new is distinct from v_prev, v_total;
end $$;

-- ---------------------------------------------------------------- housekeeping (extends 0006)
create or replace function public.prune_ephemeral() returns void
language plpgsql security definer set search_path = '' as $$
declare q text;
begin
  delete from public.event_keys where at < now() - interval '30 days';
  delete from public.email_throttle_minute where minute < now() - interval '2 days';
  delete from public.webhook_events where received_at < now() - interval '30 days';
  delete from public.frequency_counters where (window_type = 'day' and window_key < to_char((now() at time zone 'Asia/Karachi') - interval '3 days', 'YYYY-MM-DD'));
  delete from public.provider_throttle_second where second < now() - interval '1 hour';
  delete from public.rate_limits where window_start < now() - interval '2 days';
  delete from public.job_locks where locked_until < now() - interval '1 day';
  -- finished queue entries are archived by consumers; keep the archive for 30 days
  foreach q in array array['send', 'journey_step', 'webhook_retry', 'dead_letter'] loop
    execute format('delete from pgmq.%I where archived_at < now() - interval ''30 days''', 'a_' || q);
  end loop;
end $$;

-- ---------------------------------------------------------------- privileges
-- Every database function is for the server only (service_role). Browsers (anon / authenticated) can only read tables and views
-- under RLS; they must not be able to call ingest_event, merge_customers, queue_* ... through PostgREST.
-- has_role / current_app_role stay executable for `authenticated` because the RLS policies call them.
do $$
declare
  r record;
  roles text[] := array(select rolname::text from pg_roles where rolname in ('anon', 'authenticated'));
begin
  -- pgmq internals are never exposed to the API roles
  if to_regnamespace('pgmq') is not null and cardinality(roles) > 0 then
    execute format('revoke all on schema pgmq from %s', array_to_string(roles, ', '));
    execute format('revoke all on all tables in schema pgmq from %s', array_to_string(roles, ', '));
    execute format('revoke all on all functions in schema pgmq from %s', array_to_string(roles, ', '));
  end if;

  for r in
    select p.oid::regprocedure as sig, p.proname
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prokind = 'f'
       and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')   -- skip extension functions (pg_trgm ...)
  loop
    execute format('revoke execute on function %s from public', r.sig);
    if cardinality(roles) > 0 then
      execute format('revoke execute on function %s from %s', r.sig, array_to_string(roles, ', '));
    end if;
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant execute on function %s to service_role', r.sig);
    end if;
    if r.proname in ('has_role', 'current_app_role') and exists (select 1 from pg_roles where rolname = 'authenticated') then
      execute format('grant execute on function %s to authenticated', r.sig);
    end if;
  end loop;
end $$;

-- functions created by later migrations are private to the server too
-- (functions get EXECUTE for PUBLIC by default in Postgres: every migration that adds functions must end with the same revoke
--  sweep, or call `revoke execute on function ... from public` explicitly.)
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    alter default privileges in schema public revoke execute on functions from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    alter default privileges in schema public revoke execute on functions from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    alter default privileges in schema public grant execute on functions to service_role;
  end if;
end $$;
