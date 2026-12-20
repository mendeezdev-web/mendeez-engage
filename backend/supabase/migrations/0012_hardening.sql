-- Mendeez Engage :: 0012 hardening (review findings)
--   * journey_enrollments.queue_stamp: when the enrollment was last put on the journey_step queue (no duplicate enqueue under a backlog)
--   * campaign_runs.run_key: the exact run key expandCampaign was started with (a resumed run must use the same key)
--   * orders.followup_done_at: set once ALL follow-ups of an order (items, event, attribution, triggers, COD flow) completed
--   * RLS on every events partition (+ in ensure_event_partitions), no direct table grants for anon / authenticated on partitions
--   * executives cannot self-approve / activate campaigns and journeys through PostgREST; reporting views are staff-only (security_invoker)
--   * suppression_list.reason accepts 'opt_out' (STOP from a number that has no customer yet)

alter table public.journey_enrollments add column if not exists queue_stamp timestamptz;
alter table public.campaign_runs add column if not exists run_key text;
alter table public.orders add column if not exists followup_done_at timestamptz;
-- orders that existed before this migration already had their follow-ups run
update public.orders set followup_done_at = coalesce(created_at, now()) where followup_done_at is null;

-- ---------------------------------------------------------------- suppression reason
do $$
declare c text;
begin
  select conname into c from pg_constraint
   where conrelid = 'public.suppression_list'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%reason%';
  if c is not null then
    execute format('alter table public.suppression_list drop constraint %I', c);
    alter table public.suppression_list add constraint suppression_list_reason_check
      check (reason in ('manual', 'hard_bounce', 'complaint', 'invalid_number', 'legal', 'upload', 'opt_out'));
  end if;
end $$;

-- ---------------------------------------------------------------- RLS on the event partitions
-- PostgREST exposes each partition as its own endpoint; policies / RLS on the partitioned parent do not apply to queries made through a
-- partition. Enable RLS (no policy = no access for anon / authenticated; service_role bypasses it) and drop the API roles' table privileges.
create or replace function public.secure_event_partition(p_table regclass) returns void
language plpgsql set search_path = '' as $$
begin
  execute format('alter table %s enable row level security', p_table);
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute format('revoke all on %s from anon', p_table);
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute format('revoke all on %s from authenticated', p_table);
  end if;
end $$;

create or replace function public.ensure_event_partitions(months_ahead int default 3) returns void
language plpgsql as $$
declare
  m date;
  i int;
  pname text;
begin
  for i in -1 .. months_ahead loop
    m := date_trunc('month', now() + make_interval(months => i))::date;
    pname := format('events_y%sm%s', to_char(m, 'YYYY'), to_char(m, 'MM'));
    if to_regclass('public.' || pname) is null then
      execute format('create table public.%I partition of public.events for values from (%L) to (%L)',
        pname, m, (m + interval '1 month')::date);
    end if;
    perform public.secure_event_partition(format('public.%I', pname)::regclass);
  end loop;
  perform public.secure_event_partition('public.events_default'::regclass);
end $$;

select public.ensure_event_partitions(3);

-- ---------------------------------------------------------------- approval workflow: executives may draft, not release
-- The server enforces approval in /api/admin/campaigns/:id/approve; the database must not let a lower role bypass it with its own JWT.
create or replace function public.enforce_release_status() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  released text[] := case tg_table_name
    when 'campaigns' then array['scheduled', 'active', 'sending', 'completed']
    when 'journeys' then array['active']
    else array[]::text[] end;
begin
  -- service_role / postgres (the Next.js server, migrations) have no app role: they are not restricted here
  if auth.uid() is null then return new; end if;
  if new.status = any (released) and (tg_op = 'INSERT' or new.status is distinct from old.status) then
    if not public.has_role(array['admin', 'marketing_manager']::user_role_t[]) then
      raise exception 'only a marketing manager or admin may set % status to %', tg_table_name, new.status using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists campaigns_release_guard on public.campaigns;
create trigger campaigns_release_guard before insert or update on public.campaigns for each row execute function public.enforce_release_status();
drop trigger if exists journeys_release_guard on public.journeys;
create trigger journeys_release_guard before insert or update on public.journeys for each row execute function public.enforce_release_status();

-- ---------------------------------------------------------------- reporting views: staff only, evaluated with the caller's rights
do $$
declare v text;
begin
  for v in select viewname from pg_views where schemaname = 'public' and (viewname like 'v\_%' or viewname = 'customer_facts') loop
    execute format('alter view public.%I set (security_invoker = true)', v);
    execute format('revoke all on public.%I from anon', v);
    execute format('revoke all on public.%I from authenticated', v);
    execute format('grant select on public.%I to service_role', v);
  end loop;
end $$;
-- Authenticated staff read the aggregate views through the dashboard API (service role). Direct PostgREST access for bare
-- `authenticated` users (anyone who can sign up in Supabase Auth) is closed; disable public sign-ups in Supabase Auth as well.

-- activity_log / notification_prefs self-insert policies: only for users that have an app role
drop policy if exists activity_append on public.activity_log;
create policy activity_append on public.activity_log for insert to authenticated
  with check (user_id = auth.uid() and public.current_app_role() is not null);
drop policy if exists notification_prefs_self on public.notification_prefs;
create policy notification_prefs_self on public.notification_prefs for all to authenticated
  using (user_id = auth.uid() and public.current_app_role() is not null) with check (user_id = auth.uid() and public.current_app_role() is not null);

-- function privileges (same sweep as 0010): the new functions are server-only
revoke execute on function public.secure_event_partition(regclass) from public;
revoke execute on function public.enforce_release_status() from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.ensure_event_partitions(int) from anon;
    revoke execute on function public.secure_event_partition(regclass) from anon;
    revoke execute on function public.enforce_release_status() from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function public.ensure_event_partitions(int) from authenticated;
    revoke execute on function public.secure_event_partition(regclass) from authenticated;
    revoke execute on function public.enforce_release_status() from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.ensure_event_partitions(int), public.secure_event_partition(regclass), public.enforce_release_status() to service_role;
  end if;
end $$;
