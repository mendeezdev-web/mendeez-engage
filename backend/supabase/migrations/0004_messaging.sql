-- Mendeez Engage :: 0004 messages, message events, suppression, frequency caps, discount codes, inbox

create table public.messages (
  id                  uuid primary key default gen_random_uuid(),
  idempotency_key     text not null unique,            -- guarantees no duplicate sends
  customer_id         uuid references public.customers (id) on delete set null,
  channel             channel_t not null,
  purpose             purpose_t not null default 'marketing',
  status              text not null default 'queued' check (status in
                        ('scheduled', 'queued', 'sending', 'sent', 'delivered', 'read', 'failed',
                         'suppressed', 'skipped', 'cancelled')),
  status_reason       text,                             -- gate decision / error summary
  campaign_id         uuid references public.campaigns (id) on delete set null,
  campaign_version_id uuid references public.campaign_versions (id) on delete set null,
  journey_id          uuid references public.journeys (id) on delete set null,
  journey_node_key    text,
  enrollment_id       uuid references public.journey_enrollments (id) on delete set null,
  order_id            uuid references public.orders (id) on delete set null,
  template_id         uuid references public.templates (id) on delete set null,
  purpose_tag         text,                             -- e.g. cod_confirm, cod_reminder, order_confirmed, shipped
  to_address          text,                             -- E.164 phone, email, push token
  payload             jsonb not null default '{}'::jsonb,   -- rendered content + variables
  provider            text,
  provider_message_id text,
  attempts            int not null default 0,
  apply_frequency_cap boolean not null default true,
  apply_quiet_hours   boolean not null default true,
  smart_send          boolean not null default false,
  fallback_to_sms     boolean not null default false,
  fallback_of         uuid references public.messages (id),
  is_test             boolean not null default false,   -- "[TEST]" sends: excluded from reports
  parts               int not null default 1,           -- SMS segments
  cost                numeric(10, 4) not null default 0,
  not_before          timestamptz,
  queued_at           timestamptz,
  sent_at             timestamptz,
  delivered_at        timestamptz,
  read_at             timestamptz,                      -- opened (email) / read (whatsapp)
  clicked_at          timestamptz,
  replied_at          timestamptz,
  failed_at           timestamptz,
  opted_out_at        timestamptz,
  freq_slot_consumed  boolean not null default false,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index messages_provider_idx on public.messages (provider, provider_message_id) where provider_message_id is not null;
create index messages_campaign_idx on public.messages (campaign_id) where campaign_id is not null;
create index messages_journey_idx on public.messages (journey_id, journey_node_key) where journey_id is not null;
create index messages_customer_idx on public.messages (customer_id, created_at desc);
create index messages_due_idx on public.messages (not_before) where status = 'scheduled';
create index messages_status_idx on public.messages (status, created_at desc);
create index messages_order_idx on public.messages (order_id) where order_id is not null;
create trigger messages_updated before update on public.messages for each row execute function public.set_updated_at();

-- Every delivery / engagement event per message and channel.
create table public.message_events (
  id          bigint generated always as identity primary key,
  message_id  uuid not null references public.messages (id) on delete cascade,
  type        text not null check (type in ('sent', 'delivered', 'opened', 'read', 'clicked', 'replied', 'failed',
                                            'bounced', 'complained', 'unsubscribed', 'closed', 'button_reply')),
  at          timestamptz not null default now(),
  detail      jsonb not null default '{}'::jsonb
);
create index message_events_message_idx on public.message_events (message_id, at);
create index message_events_type_idx on public.message_events (type, at desc);

-- Provider webhook de-duplication (providers redeliver).
create table public.webhook_events (
  provider    text not null,
  event_id    text not null,
  received_at timestamptz not null default now(),
  primary key (provider, event_id)
);

-- ---------------------------------------------------------------- suppression + frequency
create table public.suppression_list (
  id         uuid primary key default gen_random_uuid(),
  type       text not null check (type in ('phone', 'email')),
  value      text not null,
  reason     text not null default 'manual' check (reason in ('manual', 'hard_bounce', 'complaint', 'invalid_number', 'legal', 'upload', 'opt_out')),
  added_by   uuid,
  at         timestamptz not null default now(),
  unique (type, value)
);

-- Marketing messages counted per customer for the daily / weekly cap (all channels together).
create table public.frequency_counters (
  customer_id uuid not null references public.customers (id) on delete cascade,
  window_type text not null check (window_type in ('day', 'week')),
  window_key  text not null,           -- 2026-12-20 | 2026-W51 (Asia/Karachi calendar)
  count       int not null default 0,
  primary key (customer_id, window_type, window_key)
);

-- ---------------------------------------------------------------- links, codes, attribution
create table public.short_links (
  code        text primary key,
  url         text not null,
  message_id  uuid references public.messages (id) on delete cascade,
  customer_id uuid references public.customers (id) on delete set null,
  campaign_id uuid references public.campaigns (id) on delete set null,
  journey_id  uuid references public.journeys (id) on delete set null,
  clicks      int not null default 0,
  created_at  timestamptz not null default now()
);
create index short_links_message_idx on public.short_links (message_id);

create table public.discount_codes (
  id               uuid primary key default gen_random_uuid(),
  code             text not null unique,
  customer_id      uuid references public.customers (id) on delete set null,
  campaign_id      uuid references public.campaigns (id) on delete set null,
  journey_id       uuid references public.journeys (id) on delete set null,
  discount_type    text not null default 'percentage' check (discount_type in ('percentage', 'fixed')),
  value            numeric(10, 2) not null,
  expires_at       timestamptz,
  single_use       boolean not null default true,
  shopify_price_rule_id text,
  shopify_discount_id   text,
  sync_status      text not null default 'pending' check (sync_status in ('pending', 'synced', 'failed')),
  used_at          timestamptz,
  created_at       timestamptz not null default now()
);
create index discount_codes_customer_idx on public.discount_codes (customer_id);

-- One attributed message per order (click beats view, latest touch wins). See core/attribution.ts.
create table public.attributions (
  id           uuid primary key default gen_random_uuid(),
  order_id     uuid not null unique references public.orders (id) on delete cascade,
  customer_id  uuid references public.customers (id) on delete set null,
  message_id   uuid references public.messages (id) on delete set null,
  campaign_id  uuid references public.campaigns (id) on delete set null,
  journey_id   uuid references public.journeys (id) on delete set null,
  campaign_version_id uuid references public.campaign_versions (id) on delete set null,
  channel      channel_t,
  touch_type   text not null check (touch_type in ('click', 'view')),
  touch_at     timestamptz not null,
  revenue      numeric(14, 2) not null default 0,
  attributed_at timestamptz not null default now()
);
create index attributions_campaign_idx on public.attributions (campaign_id);
create index attributions_journey_idx on public.attributions (journey_id);

-- ---------------------------------------------------------------- web push + pop-up events
create table public.push_subscriptions (
  id           uuid primary key default gen_random_uuid(),
  customer_id  uuid references public.customers (id) on delete cascade,
  anonymous_id text,
  token        text not null unique,                -- FCM registration token
  device       text,
  browser      text,
  active       boolean not null default true,
  created_at   timestamptz not null default now()
);
create index push_subscriptions_customer_idx on public.push_subscriptions (customer_id) where active;

create table public.popup_events (
  id           bigint generated always as identity primary key,
  campaign_id  uuid references public.campaigns (id) on delete cascade,
  anonymous_id text,
  customer_id  uuid references public.customers (id) on delete set null,
  type         text not null check (type in ('impression', 'close', 'click', 'signup')),
  url          text,
  at           timestamptz not null default now()
);
create index popup_events_campaign_idx on public.popup_events (campaign_id, type);

-- ---------------------------------------------------------------- shared inbox
create table public.conversations (
  id              uuid primary key default gen_random_uuid(),
  customer_id     uuid references public.customers (id) on delete set null,
  channel         channel_t not null default 'whatsapp',
  wa_phone        text,
  status          text not null default 'open' check (status in ('open', 'bot', 'closed')),
  assigned_to     uuid,
  tags            text[] not null default '{}',
  campaign_id     uuid references public.campaigns (id) on delete set null,
  last_message_at timestamptz not null default now(),
  last_inbound_at timestamptz,                       -- 24h service window opens here
  unread          int not null default 0,
  created_at      timestamptz not null default now()
);
create index conversations_status_idx on public.conversations (status, last_message_at desc);
create index conversations_customer_idx on public.conversations (customer_id);
create unique index conversations_open_uq on public.conversations (wa_phone) where status <> 'closed';

create table public.conversation_messages (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  direction       text not null check (direction in ('in', 'out')),
  sender          text not null default 'customer' check (sender in ('customer', 'agent', 'bot', 'campaign')),
  user_id         uuid,
  body            text,
  media           jsonb,
  wa_message_id   text unique,
  button_payload  text,
  message_id      uuid references public.messages (id) on delete set null,
  created_at      timestamptz not null default now()
);
create index conversation_messages_conv_idx on public.conversation_messages (conversation_id, created_at);
