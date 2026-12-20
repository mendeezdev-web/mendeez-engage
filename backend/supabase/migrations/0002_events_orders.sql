-- Mendeez Engage :: 0002 events (partitioned), catalogue, orders, OMS stage history, COD confirmations

-- ---------------------------------------------------------------- events
-- Raw event stream. Range-partitioned by month on occurred_at; partitions are created by
-- ensure_event_partitions() (called below and by the daily cron). Raw data is directly queryable.
create table public.events (
  id           uuid not null default gen_random_uuid(),
  name         text not null,
  customer_id  uuid,
  anonymous_id text,
  occurred_at  timestamptz not null default now(),
  received_at  timestamptz not null default now(),
  source       text not null default 'api',   -- tracking_script | shopify | oms | gtech | chatbot | api | system
  session_id   text,
  url          text,
  properties   jsonb not null default '{}'::jsonb,
  primary key (id, occurred_at)
) partition by range (occurred_at);

create index events_customer_idx on public.events (customer_id, occurred_at desc);
create index events_name_idx on public.events (name, occurred_at desc);
create index events_anon_null_idx on public.events (anonymous_id) where customer_id is null;
create index events_props_gin on public.events using gin (properties jsonb_path_ops);

create table public.events_default partition of public.events default;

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
  end loop;
end $$;

select public.ensure_event_partitions(3);

-- Idempotency keys for event ingestion (primary keys on a partitioned table must include the partition key).
create table public.event_keys (
  key text primary key,
  at  timestamptz not null default now()
);

-- Per customer + event rollup, used by segments and "customers with this event" counts.
create table public.customer_event_stats (
  customer_id uuid not null references public.customers (id) on delete cascade,
  name        text not null,
  count       bigint not null default 0,
  first_at    timestamptz,
  last_at     timestamptz,
  primary key (customer_id, name)
);
create index customer_event_stats_name_idx on public.customer_event_stats (name, last_at desc);

-- Event catalogue shown on the Events page.
create table public.event_definitions (
  name        text primary key,
  properties  text[] not null default '{}',
  source      text not null default 'api',
  builtin     boolean not null default false,
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------- catalogue (Shopify + GTECH)
create table public.collections (
  id         uuid primary key default gen_random_uuid(),
  shopify_id text unique,
  title      text not null,
  handle     text,
  updated_at timestamptz not null default now()
);

create table public.products (
  id           uuid primary key default gen_random_uuid(),
  shopify_id   text unique,
  sku          text,
  title        text not null,
  handle       text,
  price        numeric(12, 2) not null default 0,
  sale_price   numeric(12, 2),
  image_url    text,
  category     text,
  collections  text[] not null default '{}',     -- collection shopify ids
  sizes        text[] not null default '{}',
  colors       text[] not null default '{}',
  in_stock     boolean not null default true,     -- Shopify or GTECH stock
  stock_by_size jsonb not null default '{}'::jsonb,
  stock_source text not null default 'shopify' check (stock_source in ('shopify', 'gtech')),
  published_at timestamptz,
  created_in_store_at timestamptz,
  updated_at   timestamptz not null default now()
);
create index products_category_idx on public.products (category);
create index products_sku_idx on public.products (sku);
create index products_collections_gin on public.products using gin (collections);

-- ---------------------------------------------------------------- orders
create table public.orders (
  id                uuid primary key default gen_random_uuid(),
  shopify_order_id  text unique,
  order_number      text,
  gtech_invoice_id  text unique,
  customer_id       uuid references public.customers (id) on delete set null,
  source            text not null default 'online' check (source in ('online', 'in-store')),
  payment_method    text not null default 'prepaid' check (payment_method in ('cod', 'prepaid')),
  financial_status  text,
  oms_stage         text not null default 'pending' check (oms_stage in
                      ('pending', 'approved', 'cancelled', 'booked', 'dispatched', 'delivered', 'returned', 'refused')),
  total             numeric(14, 2) not null default 0,
  subtotal          numeric(14, 2) not null default 0,
  discount          numeric(14, 2) not null default 0,
  currency          text not null default 'PKR',
  city              text,
  shipping_address  jsonb not null default '{}'::jsonb,
  courier           text,
  courier_status    text,                        -- out_for_delivery | delivery_failed | ...
  tracking_number   text,
  tracking_url      text,
  discount_code     text,
  cod_risk_flag     boolean not null default false,
  placed_at         timestamptz not null default now(),
  cancelled_at      timestamptz,
  delivered_at      timestamptz,
  raw               jsonb,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index orders_customer_idx on public.orders (customer_id, placed_at desc);
create index orders_placed_idx on public.orders (placed_at desc);
create index orders_number_idx on public.orders (order_number);
create index orders_stage_idx on public.orders (oms_stage);
create trigger orders_updated before update on public.orders for each row execute function public.set_updated_at();

create table public.order_items (
  id                  uuid primary key default gen_random_uuid(),
  order_id            uuid not null references public.orders (id) on delete cascade,
  product_id          uuid references public.products (id) on delete set null,
  shopify_product_id  text,
  variant             text,
  title               text,
  category            text,
  collection          text,
  quantity            int not null default 1,
  price               numeric(12, 2) not null default 0
);
create index order_items_order_idx on public.order_items (order_id);
create index order_items_product_idx on public.order_items (product_id);

-- OMS stage history (approved, cancelled, booked, dispatched, delivered, returned).
create table public.order_stage_history (
  id        uuid primary key default gen_random_uuid(),
  order_id  uuid not null references public.orders (id) on delete cascade,
  stage     text not null,
  at        timestamptz not null default now(),
  source    text not null default 'oms',
  note      text,
  raw       jsonb,
  unique (order_id, stage, at)
);
create index order_stage_history_order_idx on public.order_stage_history (order_id, at);

create table public.refunds (
  id               uuid primary key default gen_random_uuid(),
  shopify_refund_id text unique,
  order_id         uuid references public.orders (id) on delete cascade,
  amount           numeric(14, 2) not null default 0,
  reason           text,
  at               timestamptz not null default now()
);
create index refunds_order_idx on public.refunds (order_id);

-- Carts and checkouts (abandoned cart / checkout journeys).
create table public.carts (
  id               uuid primary key default gen_random_uuid(),
  token            text unique not null,
  customer_id      uuid references public.customers (id) on delete set null,
  anonymous_id     text,
  kind             text not null default 'cart' check (kind in ('cart', 'checkout')),
  items            jsonb not null default '[]'::jsonb,
  total            numeric(14, 2) not null default 0,
  status           text not null default 'open' check (status in ('open', 'converted', 'abandoned')),
  recovery_url     text,
  updated_at       timestamptz not null default now(),
  created_at       timestamptz not null default now()
);
create index carts_customer_idx on public.carts (customer_id);
create index carts_open_idx on public.carts (status, updated_at) where status = 'open';

-- ---------------------------------------------------------------- COD confirmation (OMS-linked)
-- One row per COD order; the state machine lives in src/server/core/cod.ts.
create table public.cod_confirmations (
  id              uuid primary key default gen_random_uuid(),
  order_id        uuid not null unique references public.orders (id) on delete cascade,
  customer_id     uuid references public.customers (id) on delete set null,
  state           text not null default 'pending_send' check (state in (
                    'pending_send', 'awaiting_reply', 'reminded', 'awaiting_address',
                    'confirmed', 'cancelled', 'address_change_requested', 'unconfirmed',
                    'closed', 'skipped_prepaid')),
  high_risk       boolean not null default false,
  placed_at       timestamptz not null default now(),
  first_sent_at   timestamptz,
  reminder_sent_at timestamptz,
  sms_fallback_sent_at timestamptz,
  last_reply_at   timestamptz,
  new_address     text,
  cancel_reason   text,
  wa_delivered    boolean not null default false,
  locked          boolean not null default false,  -- the team already acted in the OMS: no more automated changes
  version         int not null default 0,         -- optimistic lock for concurrent replies
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index cod_confirmations_state_idx on public.cod_confirmations (state, first_sent_at);
create trigger cod_confirmations_updated before update on public.cod_confirmations for each row execute function public.set_updated_at();

-- Outbox for OMS write-backs (tags + time-stamped notes); retried until the OMS accepts them.
create table public.oms_outbox (
  id              uuid primary key default gen_random_uuid(),
  order_id        uuid references public.orders (id) on delete cascade,
  order_ref       text not null,                  -- Shopify order id / order number understood by the OMS
  action          text not null check (action in ('tag', 'note')),
  tag             text,
  body            text,
  idempotency_key text unique,
  status          text not null default 'pending' check (status in ('pending', 'done', 'failed')),
  attempts        int not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error      text,
  created_at      timestamptz not null default now(),
  done_at         timestamptz
);
create index oms_outbox_due_idx on public.oms_outbox (next_attempt_at) where status = 'pending';
