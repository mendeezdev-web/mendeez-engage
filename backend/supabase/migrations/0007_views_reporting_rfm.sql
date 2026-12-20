-- Mendeez Engage :: 0007 RFM + lifecycle, recommendation tables, reporting views

-- ---------------------------------------------------------------- lifecycle history
create table public.lifecycle_snapshots (
  day       date not null,
  lifecycle lifecycle_t not null,
  count     int not null,
  primary key (day, lifecycle)
);

-- Recommendation inputs refreshed daily by the cron jobs (scores update at least daily).
create table public.bought_together (
  product_id      uuid not null references public.products (id) on delete cascade,
  with_product_id uuid not null references public.products (id) on delete cascade,
  orders          int not null,
  lift            numeric(10, 4) not null default 1,
  primary key (product_id, with_product_id)
);

create table public.customer_product_scores (
  customer_id uuid not null references public.customers (id) on delete cascade,
  product_id  uuid not null references public.products (id) on delete cascade,
  score       numeric(8, 4) not null,
  kind        text not null default 'buyer' check (kind in ('buyer', 'matching')),
  computed_at timestamptz not null default now(),
  primary key (customer_id, product_id, kind)
);
create index customer_product_scores_product_idx on public.customer_product_scores (product_id, score desc);

-- ---------------------------------------------------------------- RFM + lifecycle (views)
-- Recency / frequency use fixed bands (stable and explainable); monetary is a quintile of total spent.
create view public.v_customer_calculated as
with base as (
  select c.id, c.total_orders, c.total_spent, c.first_order_at, c.last_order_at, c.signup_at
    from public.customers c
   where c.merged_into is null and c.deleted_at is null
), scored as (
  select b.*,
         case when b.total_orders > 0 then ntile(5) over (partition by (b.total_orders > 0) order by b.total_spent asc) end as m,
         case when b.total_orders > 0 then percent_rank() over (partition by (b.total_orders > 0) order by b.total_spent asc) end as pct
    from base b
)
select s.id,
       case when s.total_orders = 0 or s.last_order_at is null then null
            when s.last_order_at > now() - interval '30 days'  then 5
            when s.last_order_at > now() - interval '60 days'  then 4
            when s.last_order_at > now() - interval '120 days' then 3
            when s.last_order_at > now() - interval '240 days' then 2
            else 1 end::smallint as r,
       case when s.total_orders = 0 then null
            when s.total_orders >= 6 then 5 when s.total_orders >= 4 then 4
            when s.total_orders = 3 then 3 when s.total_orders = 2 then 2 else 1 end::smallint as f,
       s.m::smallint as m,
       coalesce(s.pct, 0)::numeric(5, 4) as pct,
       case when s.total_orders = 0 or s.last_order_at is null
                 then (case when s.signup_at > now() - interval '30 days' then 'new' else 'lapsed' end)
            when s.first_order_at > now() - interval '30 days'  then 'new'
            when s.last_order_at  > now() - interval '60 days'  then 'active'
            when s.last_order_at  > now() - interval '120 days' then 'at-risk'
            else 'lapsed' end as lifecycle
  from scored s;

create or replace function public.refresh_customer_calculated() returns void
language plpgsql as $$
begin
  update public.customers c set
    rfm_r = v.r, rfm_f = v.f, rfm_m = v.m,
    rfm_score = case when v.r is null then null else v.r::text || v.f::text || v.m::text end,
    lifecycle = v.lifecycle::lifecycle_t,
    spent_percentile = v.pct
  from public.v_customer_calculated v
  where v.id = c.id
    and (c.rfm_r is distinct from v.r or c.rfm_f is distinct from v.f or c.rfm_m is distinct from v.m
         or c.lifecycle::text <> v.lifecycle or c.spent_percentile is distinct from v.pct);

  insert into public.lifecycle_snapshots (day, lifecycle, count)
  select (now() at time zone 'Asia/Karachi')::date, lifecycle, count(*)
    from public.customers where merged_into is null and deleted_at is null group by lifecycle
  on conflict (day, lifecycle) do update set count = excluded.count;
end $$;

-- "Bought together" pairs from the last 12 months of orders.
create or replace function public.refresh_bought_together() returns void
language plpgsql as $$
begin
  truncate public.bought_together;
  insert into public.bought_together (product_id, with_product_id, orders, lift)
  with items as (
    select distinct oi.order_id, oi.product_id
      from public.order_items oi join public.orders o on o.id = oi.order_id
     where oi.product_id is not null and o.placed_at > now() - interval '365 days' and o.oms_stage <> 'cancelled'
  ), pop as (select product_id, count(*)::numeric as n from items group by product_id),
     total as (select count(distinct order_id)::numeric as t from items),
     pairs as (
       select a.product_id as p1, b.product_id as p2, count(*) as n
         from items a join items b on a.order_id = b.order_id and a.product_id <> b.product_id
        group by 1, 2 having count(*) >= 2
     )
  select p1, p2, n, round((n * (select t from total)) / (pa.n * pb.n), 4)
    from pairs join pop pa on pa.product_id = p1 join pop pb on pb.product_id = p2;
end $$;

-- ---------------------------------------------------------------- flattened customer facts (segment engine input)
create view public.customer_facts with (security_invoker = true) as
select c.id, c.name, c.phone_e164 as phone, c.email, c.city, c.gender, c.language, c.birthday, c.signup_at,
       c.total_orders, c.total_spent, c.aov, c.first_order_at, c.last_order_at,
       case when c.last_order_at is null then null else floor(extract(epoch from (now() - c.last_order_at)) / 86400)::int end as days_since_last_order,
       c.online_orders, c.instore_orders,
       (c.online_orders > 0) as has_online_order, (c.instore_orders > 0) as has_instore_order,
       case when c.online_orders > 0 and c.instore_orders > 0 then 'both'
            when c.instore_orders > 0 then 'in-store' else 'online' end as channel_mix,
       c.cod_orders, c.cod_delivered, c.cod_refused, c.cod_returned, c.cod_return_rate,
       c.rfm_r, c.rfm_f, c.rfm_m, c.rfm_score, c.lifecycle::text as lifecycle, c.spent_percentile,
       c.whatsapp_valid, c.last_site_visit_at, c.last_engagement, c.custom, c.product_interest,
       coalesce(k.wa, false) as consent_whatsapp, coalesce(k.sms, false) as consent_sms,
       coalesce(k.em, false) as consent_email, coalesce(k.pu, false) as consent_push, coalesce(k.po, false) as consent_popup
  from public.customers c
  left join lateral (
    select bool_or(channel = 'whatsapp' and status = 'opted_in') as wa,
           bool_or(channel = 'sms' and status = 'opted_in') as sms,
           bool_or(channel = 'email' and status = 'opted_in') as em,
           bool_or(channel = 'push' and status = 'opted_in') as pu,
           bool_or(channel = 'popup' and status = 'opted_in') as po
      from public.consents x where x.customer_id = c.id) k on true
 where c.merged_into is null and c.deleted_at is null;

-- ---------------------------------------------------------------- reporting views
-- Test sends are excluded everywhere. "delivered" includes read/opened (read implies delivered).
create view public.v_campaign_stats as
with m as (
  select campaign_id,
         count(*) filter (where sent_at is not null) as sent,
         count(*) filter (where delivered_at is not null or read_at is not null) as delivered,
         count(*) filter (where read_at is not null) as opened,
         count(*) filter (where clicked_at is not null) as clicked,
         count(*) filter (where replied_at is not null) as replied,
         count(*) filter (where status = 'failed') as failed,
         count(*) filter (where opted_out_at is not null) as opted_out,
         count(*) filter (where status in ('suppressed', 'skipped')) as not_sent,
         coalesce(sum(cost), 0) as cost
    from public.messages where campaign_id is not null and not is_test group by campaign_id
), a as (
  select campaign_id, count(*) as conversions, coalesce(sum(revenue), 0) as revenue
    from public.attributions where campaign_id is not null group by campaign_id
)
select c.id as campaign_id, c.name, c.channel, c.type, c.status, c.audience_size,
       coalesce(m.sent, 0) as sent, coalesce(m.delivered, 0) as delivered, coalesce(m.opened, 0) as opened,
       coalesce(m.clicked, 0) as clicked, coalesce(m.replied, 0) as replied, coalesce(m.failed, 0) as failed,
       coalesce(m.opted_out, 0) as opted_out, coalesce(m.not_sent, 0) as not_sent,
       coalesce(a.conversions, 0) as conversions, coalesce(a.revenue, 0) as revenue, coalesce(m.cost, 0) as cost,
       case when coalesce(m.sent, 0) > 0 then round(m.clicked * 100.0 / m.sent, 2) end as ctr,
       case when coalesce(m.sent, 0) > 0 then round(coalesce(a.conversions, 0) * 100.0 / m.sent, 2) end as cvr,
       case when coalesce(m.cost, 0) > 0 then round(coalesce(a.revenue, 0) / m.cost, 2) end as roas
  from public.campaigns c left join m on m.campaign_id = c.id left join a on a.campaign_id = c.id;

create view public.v_popup_stats as
select campaign_id,
       count(*) filter (where type = 'impression') as impressions,
       count(*) filter (where type = 'close') as closes,
       count(*) filter (where type = 'click') as clicks,
       count(*) filter (where type = 'signup') as signups,
       case when count(*) filter (where type = 'impression') > 0
            then round(count(*) filter (where type = 'signup') * 100.0 / count(*) filter (where type = 'impression'), 2) end as signup_rate
  from public.popup_events where campaign_id is not null group by campaign_id;

create view public.v_journey_stats as
with e as (
  select journey_id, count(*) as entered,
         count(*) filter (where status in ('completed', 'exited')) as exited,
         count(*) filter (where converted_at is not null) as converted,
         count(*) filter (where status in ('active', 'waiting')) as in_flight
    from public.journey_enrollments group by journey_id
), m as (
  select journey_id,
         count(*) filter (where sent_at is not null) as sent,
         count(*) filter (where clicked_at is not null) as clicked,
         coalesce(sum(cost), 0) as cost
    from public.messages where journey_id is not null and not is_test group by journey_id
), a as (
  select journey_id, coalesce(sum(revenue), 0) as revenue, count(*) as conversions
    from public.attributions where journey_id is not null group by journey_id
)
select j.id as journey_id, j.name, j.type, j.status,
       coalesce(e.entered, 0) as entered, coalesce(e.exited, 0) as exited, coalesce(e.converted, 0) as converted,
       coalesce(e.in_flight, 0) as in_flight, coalesce(m.sent, 0) as sent, coalesce(m.clicked, 0) as clicked,
       coalesce(a.conversions, 0) as conversions, coalesce(a.revenue, 0) as revenue, coalesce(m.cost, 0) as cost,
       case when coalesce(m.sent, 0) > 0 then round(m.clicked * 100.0 / m.sent, 2) end as ctr,
       case when coalesce(e.entered, 0) > 0 then round(coalesce(e.converted, 0) * 100.0 / e.entered, 2) end as cvr,
       case when coalesce(m.cost, 0) > 0 then round(coalesce(a.revenue, 0) / m.cost, 2) end as roas
  from public.journeys j left join e on e.journey_id = j.id left join m on m.journey_id = j.id left join a on a.journey_id = j.id;

-- Node Analytics: how many reached each block, are waiting there, moved on, dropped, were sent / clicked / converted.
create view public.v_journey_node_stats as
with v as (
  select journey_id, node_key,
         count(*) as reached,
         count(*) filter (where left_at is null) as waiting,
         count(*) filter (where outcome = 'moved') as moved_on,
         count(*) filter (where outcome in ('dropped', 'exited')) as dropped
    from public.journey_node_visits group by journey_id, node_key
), m as (
  select journey_id, journey_node_key as node_key,
         count(*) filter (where sent_at is not null) as sent,
         count(*) filter (where clicked_at is not null) as clicked
    from public.messages where journey_id is not null and not is_test group by journey_id, journey_node_key
), a as (
  select m2.journey_id, m2.journey_node_key as node_key, count(*) as converted
    from public.attributions at join public.messages m2 on m2.id = at.message_id
   where m2.journey_id is not null group by m2.journey_id, m2.journey_node_key
)
select v.journey_id, v.node_key, v.reached, v.waiting, v.moved_on, v.dropped,
       coalesce(m.sent, 0) as sent, coalesce(m.clicked, 0) as clicked, coalesce(a.converted, 0) as converted
  from v left join m using (journey_id, node_key) left join a using (journey_id, node_key);

create view public.v_channel_stats as
with m as (
  select channel,
         count(*) filter (where sent_at is not null) as sent,
         count(*) filter (where delivered_at is not null or read_at is not null) as delivered,
         count(*) filter (where read_at is not null) as opened,
         count(*) filter (where clicked_at is not null) as clicked,
         count(*) filter (where replied_at is not null) as replied,
         count(*) filter (where status = 'failed') as failed,
         count(*) filter (where opted_out_at is not null) as opted_out,
         coalesce(sum(cost), 0) as cost
    from public.messages where not is_test group by channel
), a as (
  select channel, count(*) as conversions, coalesce(sum(revenue), 0) as revenue from public.attributions where channel is not null group by channel
)
select m.channel, m.sent, m.delivered, m.opened, m.clicked, m.replied, m.failed, m.opted_out, m.cost,
       coalesce(a.conversions, 0) as conversions, coalesce(a.revenue, 0) as revenue,
       case when m.cost > 0 then round(coalesce(a.revenue, 0) / m.cost, 2) end as roas
  from m left join a using (channel);

-- Revenue from the platform as a share of total online revenue (daily; weekly + monthly below).
create view public.v_dashboard_daily as
with o as (
  select (placed_at at time zone 'Asia/Karachi')::date as day, sum(total) as online_revenue, count(*) as orders
    from public.orders where source = 'online' and oms_stage <> 'cancelled' group by 1
), a as (
  select (touch_at at time zone 'Asia/Karachi')::date as day, sum(revenue) as platform_revenue, count(*) as conversions
    from public.attributions group by 1
), s as (
  select (sent_at at time zone 'Asia/Karachi')::date as day, count(*) as messages_sent
    from public.messages where sent_at is not null and not is_test group by 1
)
select coalesce(o.day, a.day, s.day) as day,
       coalesce(o.online_revenue, 0) as online_revenue, coalesce(o.orders, 0) as online_orders,
       coalesce(a.platform_revenue, 0) as platform_revenue, coalesce(a.conversions, 0) as platform_conversions,
       coalesce(s.messages_sent, 0) as messages_sent,
       case when coalesce(o.online_revenue, 0) > 0 then round(coalesce(a.platform_revenue, 0) * 100 / o.online_revenue, 2) end as platform_share_pct
  from o full join a on a.day = o.day full join s on s.day = coalesce(o.day, a.day);

create view public.v_dashboard_weekly as
select date_trunc('week', day)::date as week, sum(online_revenue) as online_revenue, sum(platform_revenue) as platform_revenue,
       sum(platform_conversions) as platform_conversions,
       case when sum(online_revenue) > 0 then round(sum(platform_revenue) * 100 / sum(online_revenue), 2) end as platform_share_pct
  from public.v_dashboard_daily group by 1;

create view public.v_dashboard_monthly as
select date_trunc('month', day)::date as month, sum(online_revenue) as online_revenue, sum(platform_revenue) as platform_revenue,
       sum(platform_conversions) as platform_conversions,
       case when sum(online_revenue) > 0 then round(sum(platform_revenue) * 100 / sum(online_revenue), 2) end as platform_share_pct
  from public.v_dashboard_daily group by 1;

-- Opt-in / opt-out counts by channel, and the daily series.
create view public.v_optin_counts as
select channel,
       count(*) filter (where status = 'opted_in') as opted_in,
       count(*) filter (where status = 'opted_out') as opted_out
  from public.consents group by channel;

create view public.v_optin_daily as
select (at at time zone 'Asia/Karachi')::date as day, channel,
       count(*) filter (where status = 'opted_in') as opt_ins,
       count(*) filter (where status = 'opted_out') as opt_outs
  from public.consent_log group by 1, 2;

create view public.v_lifecycle_counts as
select lifecycle, count(*) as customers
  from public.customers where merged_into is null and deleted_at is null group by lifecycle;

-- COD confirmation: share confirmed / cancelled / changed / unconfirmed, and return rate confirmed vs unconfirmed.
create view public.v_cod_confirmation_stats as
select (cc.placed_at at time zone 'Asia/Karachi')::date as day,
       count(*) as cod_orders,
       count(*) filter (where cc.state = 'confirmed') as confirmed,
       count(*) filter (where cc.state = 'cancelled') as cancelled,
       count(*) filter (where cc.state = 'address_change_requested') as address_changed,
       count(*) filter (where cc.state = 'unconfirmed') as unconfirmed,
       count(*) filter (where cc.state = 'confirmed' and o.oms_stage in ('returned', 'refused')) as confirmed_returned,
       count(*) filter (where cc.state = 'confirmed' and o.oms_stage in ('delivered', 'returned', 'refused')) as confirmed_closed,
       count(*) filter (where cc.state = 'unconfirmed' and o.oms_stage in ('returned', 'refused')) as unconfirmed_returned,
       count(*) filter (where cc.state = 'unconfirmed' and o.oms_stage in ('delivered', 'returned', 'refused')) as unconfirmed_closed
  from public.cod_confirmations cc join public.orders o on o.id = cc.order_id
 where cc.state <> 'skipped_prepaid'
 group by 1;

-- A/B test results per version.
create view public.v_ab_results as
with m as (
  select campaign_version_id,
         count(*) filter (where sent_at is not null) as sent,
         count(*) filter (where delivered_at is not null or read_at is not null) as delivered,
         count(*) filter (where read_at is not null) as opened,
         count(*) filter (where clicked_at is not null) as clicked
    from public.messages where campaign_version_id is not null and not is_test group by 1
), a as (
  select campaign_version_id, count(*) as conversions, coalesce(sum(revenue), 0) as revenue
    from public.attributions where campaign_version_id is not null group by 1
)
select v.campaign_id, v.id as version_id, v.label, v.is_winner,
       coalesce(m.sent, 0) as sent, coalesce(m.delivered, 0) as delivered, coalesce(m.opened, 0) as opened,
       coalesce(m.clicked, 0) as clicked, coalesce(a.conversions, 0) as conversions, coalesce(a.revenue, 0) as revenue
  from public.campaign_versions v left join m on m.campaign_version_id = v.id left join a on a.campaign_version_id = v.id;

-- Events page: every event with count in the last 30 days.
create view public.v_event_counts_30d as
select e.name, count(*) as count_30d, count(distinct e.customer_id) as customers, max(e.occurred_at) as last_at
  from public.events e where e.occurred_at > now() - interval '30 days' group by e.name;

-- Product feeds for email / pop-up product blocks.
create view public.v_bestsellers as
select p.id as product_id, sum(oi.quantity) as units
  from public.order_items oi join public.orders o on o.id = oi.order_id join public.products p on p.id = oi.product_id
 where o.placed_at > now() - interval '30 days' and o.oms_stage <> 'cancelled' and p.in_stock
 group by p.id order by units desc;

create view public.v_new_arrivals as
select id as product_id, coalesce(published_at, created_in_store_at, updated_at) as arrived_at
  from public.products where in_stock order by arrived_at desc;

create view public.v_trending_7d as
select (e.properties ->> 'product_id') as product_id, count(*) as views
  from public.events e where e.name = 'Product Viewed' and e.occurred_at > now() - interval '7 days'
 group by 1 order by views desc;
