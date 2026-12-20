-- Mendeez Engage :: 0006 functions used by the server code (atomic operations live in the database)

-- ---------------------------------------------------------------- event ingestion
-- Idempotent insert of one event + rollups + visitor bookkeeping. Returns null when it was a duplicate.
create or replace function public.ingest_event(p jsonb) returns uuid
language plpgsql as $$
declare
  v_id    uuid := gen_random_uuid();
  v_key   text := nullif(p ->> 'idempotency_key', '');
  v_cust  uuid := nullif(p ->> 'customer_id', '')::uuid;
  v_anon  text := nullif(p ->> 'anonymous_id', '');
  v_at    timestamptz := coalesce(nullif(p ->> 'occurred_at', '')::timestamptz, now());
  v_name  text := p ->> 'name';
begin
  if v_key is not null then
    insert into public.event_keys (key) values (v_key) on conflict do nothing;
    if not found then
      return null;
    end if;
  end if;

  if v_cust is null and v_anon is not null then
    select customer_id into v_cust from public.visitors where anonymous_id = v_anon;
  end if;

  insert into public.events (id, name, customer_id, anonymous_id, occurred_at, source, session_id, url, properties)
  values (v_id, v_name, v_cust, v_anon, v_at, coalesce(p ->> 'source', 'api'), p ->> 'session_id', p ->> 'url',
          coalesce(p -> 'properties', '{}'::jsonb));

  if v_cust is not null then
    insert into public.customer_event_stats (customer_id, name, count, first_at, last_at)
    values (v_cust, v_name, 1, v_at, v_at)
    on conflict (customer_id, name) do update
      set count = public.customer_event_stats.count + 1,
          first_at = least(public.customer_event_stats.first_at, excluded.first_at),
          last_at = greatest(public.customer_event_stats.last_at, excluded.last_at);
    if v_name in ('Page Viewed', 'Product Viewed', 'Collection Viewed') then
      update public.customers set last_site_visit_at = greatest(coalesce(last_site_visit_at, v_at), v_at) where id = v_cust;
    end if;
  end if;

  if v_anon is not null then
    insert into public.visitors (anonymous_id, customer_id, first_seen_at, last_seen_at)
    values (v_anon, v_cust, v_at, v_at)
    on conflict (anonymous_id) do update set last_seen_at = greatest(public.visitors.last_seen_at, excluded.last_seen_at);
  end if;
  return v_id;
end $$;

-- Anonymous -> known: attach earlier activity of a visitor to the customer profile.
create or replace function public.stitch_visitor(p_anonymous text, p_customer uuid) returns int
language plpgsql as $$
declare
  n int;
begin
  insert into public.visitors (anonymous_id, customer_id, stitched_at)
  values (p_anonymous, p_customer, now())
  on conflict (anonymous_id) do update set customer_id = excluded.customer_id, stitched_at = now();

  insert into public.customer_event_stats (customer_id, name, count, first_at, last_at)
  select p_customer, name, count(*), min(occurred_at), max(occurred_at)
    from public.events where anonymous_id = p_anonymous and customer_id is null group by name
  on conflict (customer_id, name) do update
    set count = public.customer_event_stats.count + excluded.count,
        first_at = least(public.customer_event_stats.first_at, excluded.first_at),
        last_at = greatest(public.customer_event_stats.last_at, excluded.last_at);

  update public.events set customer_id = p_customer where anonymous_id = p_anonymous and customer_id is null;
  get diagnostics n = row_count;

  update public.carts set customer_id = p_customer where anonymous_id = p_anonymous and customer_id is null;
  update public.push_subscriptions set customer_id = p_customer where anonymous_id = p_anonymous and customer_id is null;
  update public.popup_events set customer_id = p_customer where anonymous_id = p_anonymous and customer_id is null;
  update public.customers set last_site_visit_at = greatest(coalesce(last_site_visit_at, now()), (select last_seen_at from public.visitors where anonymous_id = p_anonymous))
   where id = p_customer;
  return n;
end $$;

-- ---------------------------------------------------------------- frequency cap (atomic)
-- Reserves one marketing slot for the customer if both the daily and weekly caps still allow it.
create or replace function public.consume_frequency_slot(p_customer uuid, p_day text, p_week text, p_daily int, p_weekly int)
returns boolean language plpgsql as $$
declare
  d int;
  w int;
begin
  perform pg_advisory_xact_lock(hashtext(p_customer::text));
  select count into d from public.frequency_counters where customer_id = p_customer and window_type = 'day' and window_key = p_day;
  select count into w from public.frequency_counters where customer_id = p_customer and window_type = 'week' and window_key = p_week;
  if coalesce(d, 0) >= p_daily or coalesce(w, 0) >= p_weekly then
    return false;
  end if;
  insert into public.frequency_counters (customer_id, window_type, window_key, count) values (p_customer, 'day', p_day, 1)
    on conflict (customer_id, window_type, window_key) do update set count = public.frequency_counters.count + 1;
  insert into public.frequency_counters (customer_id, window_type, window_key, count) values (p_customer, 'week', p_week, 1)
    on conflict (customer_id, window_type, window_key) do update set count = public.frequency_counters.count + 1;
  return true;
end $$;

-- Gives the slot back when a message ends up never being sent (permanent failure).
create or replace function public.release_frequency_slot(p_customer uuid, p_day text, p_week text) returns void
language sql as $$
  update public.frequency_counters set count = greatest(count - 1, 0)
   where customer_id = p_customer and ((window_type = 'day' and window_key = p_day) or (window_type = 'week' and window_key = p_week));
$$;

-- ---------------------------------------------------------------- email warm-up throttle (atomic)
create or replace function public.reserve_email_capacity(p_minute timestamptz, p_limit int, p_wanted int) returns int
language plpgsql as $$
declare
  u int;
  g int;
begin
  insert into public.email_throttle_minute (minute, used) values (p_minute, 0) on conflict do nothing;
  select used into u from public.email_throttle_minute where minute = p_minute for update;
  g := greatest(0, least(p_wanted, p_limit - u));
  update public.email_throttle_minute set used = used + g where minute = p_minute;
  return g;
end $$;

create or replace function public.record_warmup_send(p_count int) returns bigint
language sql as $$
  update public.ip_warmup_state set total_sent = total_sent + p_count, updated_at = now() where id = 1 returning total_sent;
$$;

-- ---------------------------------------------------------------- customer statistics
create or replace function public.recompute_customer_stats(p_customer uuid) returns void
language plpgsql as $$
begin
  update public.customers c set
    total_orders    = s.n,
    total_spent     = greatest(s.spent - s.refunded, 0),
    aov             = case when s.n > 0 then round(greatest(s.spent - s.refunded, 0) / s.n, 2) else 0 end,
    first_order_at  = s.first_at,
    last_order_at   = s.last_at,
    online_orders   = s.online_n,
    instore_orders  = s.instore_n,
    cod_orders      = s.cod_n,
    cod_delivered   = s.cod_delivered,
    cod_refused     = s.cod_refused,
    cod_returned    = s.cod_returned,
    cod_return_rate = case when s.cod_closed > 0 then round((s.cod_refused + s.cod_returned)::numeric * 100 / s.cod_closed, 2) else 0 end
  from (
    select
      count(*) filter (where o.oms_stage not in ('cancelled'))                               as n,
      coalesce(sum(o.total) filter (where o.oms_stage not in ('cancelled')), 0)               as spent,
      coalesce((select sum(r.amount) from public.refunds r join public.orders o2 on o2.id = r.order_id where o2.customer_id = p_customer), 0) as refunded,
      min(o.placed_at) filter (where o.oms_stage not in ('cancelled'))                        as first_at,
      max(o.placed_at) filter (where o.oms_stage not in ('cancelled'))                        as last_at,
      count(*) filter (where o.oms_stage not in ('cancelled') and o.source = 'online')        as online_n,
      count(*) filter (where o.oms_stage not in ('cancelled') and o.source = 'in-store')      as instore_n,
      count(*) filter (where o.payment_method = 'cod' and o.oms_stage not in ('cancelled'))   as cod_n,
      count(*) filter (where o.payment_method = 'cod' and o.oms_stage = 'delivered')          as cod_delivered,
      count(*) filter (where o.payment_method = 'cod' and o.oms_stage = 'refused')            as cod_refused,
      count(*) filter (where o.payment_method = 'cod' and o.oms_stage = 'returned')           as cod_returned,
      count(*) filter (where o.payment_method = 'cod' and o.oms_stage in ('delivered', 'returned', 'refused')) as cod_closed
    from public.orders o where o.customer_id = p_customer
  ) s
  where c.id = p_customer;
end $$;

-- ---------------------------------------------------------------- manual merge with record
create or replace function public.merge_customers(p_primary uuid, p_secondary uuid, p_by uuid, p_reason text) returns uuid
language plpgsql as $$
declare
  sec public.customers;
  moved jsonb;
  n_events int; n_orders int; n_messages int;
begin
  if p_primary = p_secondary then
    raise exception 'cannot merge a customer into itself';
  end if;
  select * into sec from public.customers where id = p_secondary and merged_into is null for update;
  if not found then
    raise exception 'secondary customer % not found or already merged', p_secondary;
  end if;

  -- retire the secondary first so its unique keys are free for the primary
  update public.customers set merged_into = p_primary, deleted_at = now() where id = p_secondary;

  update public.customers p set
    name = coalesce(p.name, sec.name), phone_e164 = coalesce(p.phone_e164, sec.phone_e164),
    email = coalesce(p.email, sec.email), shopify_customer_id = coalesce(p.shopify_customer_id, sec.shopify_customer_id),
    gtech_id = coalesce(p.gtech_id, sec.gtech_id), city = coalesce(p.city, sec.city), gender = coalesce(p.gender, sec.gender),
    birthday = coalesce(p.birthday, sec.birthday), signup_at = least(p.signup_at, sec.signup_at),
    custom = sec.custom || p.custom,
    whatsapp_valid = coalesce(p.whatsapp_valid, sec.whatsapp_valid)
  where p.id = p_primary;

  update public.customer_identities set customer_id = p_primary where customer_id = p_secondary;
  update public.events set customer_id = p_primary where customer_id = p_secondary;
  get diagnostics n_events = row_count;
  update public.orders set customer_id = p_primary where customer_id = p_secondary;
  get diagnostics n_orders = row_count;
  update public.messages set customer_id = p_primary where customer_id = p_secondary;
  get diagnostics n_messages = row_count;
  update public.cod_confirmations set customer_id = p_primary where customer_id = p_secondary;
  update public.carts set customer_id = p_primary where customer_id = p_secondary;
  update public.visitors set customer_id = p_primary where customer_id = p_secondary;
  update public.conversations set customer_id = p_primary where customer_id = p_secondary;
  update public.push_subscriptions set customer_id = p_primary where customer_id = p_secondary;
  update public.discount_codes set customer_id = p_primary where customer_id = p_secondary;
  update public.attributions set customer_id = p_primary where customer_id = p_secondary;
  update public.popup_events set customer_id = p_primary where customer_id = p_secondary;
  update public.journey_enrollments set customer_id = p_primary
   where customer_id = p_secondary
     and not (status in ('active', 'waiting') and exists (
           select 1 from public.journey_enrollments x where x.customer_id = p_primary and x.journey_id = journey_enrollments.journey_id and x.status in ('active', 'waiting')));

  -- consent: conservative. An opt-out on either profile wins; otherwise keep the most recent opt-in.
  insert into public.consents (customer_id, channel, status, source, changed_at, opted_in_at, opted_out_at)
  select p_primary, channel, status, source, changed_at, opted_in_at, opted_out_at from public.consents where customer_id = p_secondary
  on conflict (customer_id, channel) do update set
    status = case when public.consents.status = 'opted_out' or excluded.status = 'opted_out' then 'opted_out'::consent_status_t
                  when public.consents.status = 'opted_in' or excluded.status = 'opted_in' then 'opted_in'::consent_status_t
                  else 'unknown'::consent_status_t end,
    opted_out_at = coalesce(excluded.opted_out_at, public.consents.opted_out_at),
    opted_in_at = coalesce(public.consents.opted_in_at, excluded.opted_in_at);
  delete from public.consents where customer_id = p_secondary;

  insert into public.customer_event_stats (customer_id, name, count, first_at, last_at)
  select p_primary, name, count, first_at, last_at from public.customer_event_stats where customer_id = p_secondary
  on conflict (customer_id, name) do update set
    count = public.customer_event_stats.count + excluded.count,
    first_at = least(public.customer_event_stats.first_at, excluded.first_at),
    last_at = greatest(public.customer_event_stats.last_at, excluded.last_at);
  delete from public.customer_event_stats where customer_id = p_secondary;
  delete from public.segment_members where customer_id = p_secondary;
  delete from public.frequency_counters where customer_id = p_secondary;

  moved := jsonb_build_object('events', n_events, 'orders', n_orders, 'messages', n_messages);
  insert into public.customer_merges (primary_id, secondary_id, merged_by, reason, snapshot)
  values (p_primary, p_secondary, p_by, p_reason, jsonb_build_object('profile', to_jsonb(sec), 'moved', moved));
  update public.merge_suggestions set status = 'merged'
   where (customer_a = p_primary and customer_b = p_secondary) or (customer_a = p_secondary and customer_b = p_primary);

  perform public.recompute_customer_stats(p_primary);
  return p_primary;
end $$;

-- ---------------------------------------------------------------- housekeeping
create or replace function public.prune_ephemeral() returns void
language sql as $$
  delete from public.event_keys where at < now() - interval '30 days';
  delete from public.email_throttle_minute where minute < now() - interval '2 days';
  delete from public.webhook_events where received_at < now() - interval '30 days';
  delete from public.frequency_counters where (window_type = 'day' and window_key < to_char((now() at time zone 'Asia/Karachi') - interval '3 days', 'YYYY-MM-DD'));
$$;

create or replace function public.refresh_segment_size_history() returns void
language sql as $$
  insert into public.segment_size_history (segment_id, day, size)
  select id, (now() at time zone 'Asia/Karachi')::date, size from public.segments
  on conflict (segment_id, day) do update set size = excluded.size;
$$;
