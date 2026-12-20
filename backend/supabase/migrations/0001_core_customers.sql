-- Mendeez Engage :: 0001 core customers, identity matching, consent
-- One profile per customer. Identity keys: phone (E.164, +92 3xx xxxxxxx) -> email -> shopify id.

create extension if not exists pg_trgm;

create type channel_t as enum ('whatsapp', 'sms', 'email', 'push', 'popup');
create type consent_status_t as enum ('opted_in', 'opted_out', 'unknown');
create type lifecycle_t as enum ('new', 'active', 'at-risk', 'lapsed');
create type purpose_t as enum ('marketing', 'transactional');
create type user_role_t as enum ('admin', 'marketing_manager', 'marketing_executive', 'support_agent', 'viewer');

create or replace function public.set_updated_at() returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

-- ---------------------------------------------------------------- customers
create table public.customers (
  id                 uuid primary key default gen_random_uuid(),
  -- basics
  name               text,
  phone_e164         text,                      -- normalised +923xxxxxxxxx
  email              text,                      -- stored lower-case
  shopify_customer_id text,
  gtech_id           text,
  city               text,
  gender             text check (gender in ('male', 'female', 'other')),
  language           text not null default 'English' check (language in ('English', 'Urdu')),
  birthday           date,
  signup_at          timestamptz not null default now(),
  -- purchase history (maintained by recompute_customer_stats)
  total_orders       int not null default 0,
  total_spent        numeric(14, 2) not null default 0,
  aov                numeric(14, 2) not null default 0,
  first_order_at     timestamptz,
  last_order_at      timestamptz,
  online_orders      int not null default 0,
  instore_orders     int not null default 0,
  -- COD behaviour
  cod_orders         int not null default 0,
  cod_delivered      int not null default 0,
  cod_refused        int not null default 0,
  cod_returned       int not null default 0,
  cod_return_rate    numeric(5, 2) not null default 0,
  -- product interest: {"categories": {"Kurta": 4}, "sizes": {...}, "colors": {...}}
  product_interest   jsonb not null default '{}'::jsonb,
  -- engagement: {"whatsapp": {"opened_at": "...", "clicked_at": "...", "replied_at": "..."}, ...}
  last_engagement    jsonb not null default '{}'::jsonb,
  last_site_visit_at timestamptz,
  -- calculated
  rfm_r              smallint,
  rfm_f              smallint,
  rfm_m              smallint,
  rfm_score          text,
  lifecycle          lifecycle_t not null default 'new',
  spent_percentile   numeric(5, 4) not null default 0,   -- 0..1, used by the VIP (top 10%) segment
  -- messaging state
  whatsapp_valid     boolean,                    -- null = unknown, false = number not on WhatsApp
  whatsapp_last_inbound_at timestamptz,          -- opens the 24h service window
  -- custom fields
  custom             jsonb not null default '{}'::jsonb,
  -- merge / deletion
  merged_into        uuid references public.customers (id),
  deleted_at         timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create unique index customers_phone_uq on public.customers (phone_e164) where phone_e164 is not null and merged_into is null and deleted_at is null;
create unique index customers_email_uq on public.customers (email) where email is not null and merged_into is null and deleted_at is null;
create unique index customers_shopify_uq on public.customers (shopify_customer_id) where shopify_customer_id is not null and merged_into is null and deleted_at is null;
create index customers_gtech_idx on public.customers (gtech_id) where gtech_id is not null;
create index customers_city_idx on public.customers (city);
create index customers_lifecycle_idx on public.customers (lifecycle) where merged_into is null;
create index customers_last_order_idx on public.customers (last_order_at);
create index customers_name_trgm on public.customers using gin (name gin_trgm_ops);
create index customers_email_trgm on public.customers using gin (email gin_trgm_ops);
create index customers_phone_trgm on public.customers using gin (phone_e164 gin_trgm_ops);
create trigger customers_updated before update on public.customers for each row execute function public.set_updated_at();

-- All known identity keys of a customer (a customer can have several phones/emails over time).
create table public.customer_identities (
  id          uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete cascade,
  type        text not null check (type in ('phone', 'email', 'shopify_id', 'gtech_id', 'chatbot_id')),
  value       text not null,
  source      text,
  created_at  timestamptz not null default now(),
  unique (type, value)
);
create index customer_identities_customer_idx on public.customer_identities (customer_id);

-- Anonymous website visitors; stay anonymous until login / checkout / form submit, then are stitched.
create table public.visitors (
  anonymous_id text primary key,
  customer_id  uuid references public.customers (id) on delete set null,
  first_seen_at timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  stitched_at   timestamptz,
  user_agent    text,
  device        text,
  first_source  jsonb not null default '{}'::jsonb      -- utm_*, referrer
);
create index visitors_customer_idx on public.visitors (customer_id);

-- Manual merges of duplicate profiles, with a full record.
create table public.customer_merges (
  id           uuid primary key default gen_random_uuid(),
  primary_id   uuid not null references public.customers (id),
  secondary_id uuid not null references public.customers (id),
  merged_by    uuid,
  reason       text,
  snapshot     jsonb not null,            -- secondary profile as it was + counts of moved rows
  merged_at    timestamptz not null default now()
);
create index customer_merges_primary_idx on public.customer_merges (primary_id);

-- Potential duplicates found during identity resolution (phone matched A, email matched B).
create table public.merge_suggestions (
  id          uuid primary key default gen_random_uuid(),
  customer_a  uuid not null references public.customers (id) on delete cascade,
  customer_b  uuid not null references public.customers (id) on delete cascade,
  matched_on  text not null,
  status      text not null default 'open' check (status in ('open', 'merged', 'dismissed')),
  created_at  timestamptz not null default now(),
  unique (customer_a, customer_b)
);

create table public.custom_field_defs (
  key        text primary key,
  label      text not null,
  data_type  text not null default 'text' check (data_type in ('text', 'number', 'date', 'boolean')),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- consent
-- Current state per customer + channel (opt-in with date/time/source; opt-out is immediate).
create table public.consents (
  id          uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers (id) on delete cascade,
  channel     channel_t not null,
  status      consent_status_t not null default 'unknown',
  source      text,                      -- checkout checkbox | pop-up | whatsapp reply | outlet | csv upload | ...
  changed_at  timestamptz not null default now(),
  opted_in_at timestamptz,
  opted_out_at timestamptz,
  unique (customer_id, channel)
);
create index consents_channel_status_idx on public.consents (channel, status);

-- Append-only audit trail of every consent change.
create table public.consent_log (
  id          bigint generated always as identity primary key,
  customer_id uuid not null references public.customers (id) on delete cascade,
  channel     channel_t not null,
  status      consent_status_t not null,
  source      text,
  detail      jsonb not null default '{}'::jsonb,
  at          timestamptz not null default now()
);
create index consent_log_customer_idx on public.consent_log (customer_id, at desc);
