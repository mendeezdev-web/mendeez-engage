-- Mendeez Engage :: 0005 uploads, users/roles, activity log, settings, API keys, webhooks, warm-up, notifications

create table public.uploads (
  id             uuid primary key default gen_random_uuid(),
  file_name      text not null,
  uploaded_by    uuid,
  status         text not null default 'uploaded' check (status in ('uploaded', 'previewed', 'importing', 'completed', 'failed')),
  mapping        jsonb not null default '{}'::jsonb,       -- {"Mobile":"phone","Shirt size":"custom.shirt_size"}
  existing_mode  text not null default 'update' check (existing_mode in ('update', 'skip')),
  consent        jsonb not null default '{}'::jsonb,       -- {"whatsapp":"opted_in","email":"unknown"}
  source         text,                                     -- opt-in source recorded on every row
  summary        jsonb not null default '{}'::jsonb,       -- {"new":n,"updated":n,"duplicates":n,"errors":n}
  error_rows_path text,                                    -- storage path of the error-rows CSV
  created_at     timestamptz not null default now(),
  completed_at   timestamptz
);

-- App users (mirror of auth.users with a role).
create table public.app_users (
  id                 uuid primary key,                     -- = auth.users.id
  email              text not null unique,
  name               text,
  role               user_role_t not null default 'viewer',
  two_factor_enabled boolean not null default false,
  active             boolean not null default true,
  created_at         timestamptz not null default now()
);

-- Every send, edit, export and delete is logged with user and time.
create table public.activity_log (
  id          bigint generated always as identity primary key,
  user_id     uuid,
  action      text not null,                -- send | create | update | delete | export | publish | approve | merge | login ...
  entity_type text,
  entity_id   text,
  detail      jsonb not null default '{}'::jsonb,
  ai_generated boolean not null default false,
  ai_prompt   text,                         -- prompt that created an AI draft
  ip          text,
  at          timestamptz not null default now()
);
create index activity_log_at_idx on public.activity_log (at desc);
create index activity_log_entity_idx on public.activity_log (entity_type, entity_id);
create index activity_log_user_idx on public.activity_log (user_id, at desc);

create table public.settings (
  key        text primary key,
  value      jsonb not null,
  updated_by uuid,
  updated_at timestamptz not null default now()
);
create trigger settings_updated before update on public.settings for each row execute function public.set_updated_at();

create table public.api_keys (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  key_prefix   text not null,                 -- first chars shown in the UI
  key_hash     text not null unique,          -- sha256 hex of the key; the key itself is shown once
  scopes       text[] not null default '{events:write,profiles:write}',
  created_by   uuid,
  last_used_at timestamptz,
  revoked_at   timestamptz,
  created_at   timestamptz not null default now()
);

-- Outgoing webhooks so other systems (the OMS ...) can react to replies and events.
create table public.outgoing_webhooks (
  id         uuid primary key default gen_random_uuid(),
  url        text not null,
  secret     text not null,
  events     text[] not null default '{}',     -- message.replied, message.button_reply, event.*, cod.state_changed ...
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.webhook_deliveries (
  id              uuid primary key default gen_random_uuid(),
  webhook_id      uuid not null references public.outgoing_webhooks (id) on delete cascade,
  event           text not null,
  payload         jsonb not null,
  status          text not null default 'pending' check (status in ('pending', 'delivered', 'failed')),
  attempts        int not null default 0,
  response_code   int,
  next_attempt_at timestamptz not null default now(),
  created_at      timestamptz not null default now()
);
create index webhook_deliveries_due_idx on public.webhook_deliveries (next_attempt_at) where status = 'pending';

-- ---------------------------------------------------------------- email IP warm-up
create table public.ip_warmup_stages (
  idx            int primary key,
  min_total_sent bigint not null,              -- cumulative emails sent before this stage starts
  per_minute     int not null,
  label          text not null
);

create table public.ip_warmup_state (
  id              int primary key default 1 check (id = 1),
  total_sent      bigint not null default 0,
  paused          boolean not null default false,
  slowdown_factor numeric(4, 3) not null default 1,   -- <1 when bounce / complaint rates rise
  slowdown_reason text,
  updated_at      timestamptz not null default now()
);
insert into public.ip_warmup_state (id) values (1);

create table public.email_throttle_minute (
  minute timestamptz primary key,
  used   int not null default 0
);

-- ---------------------------------------------------------------- notifications
create table public.notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid,                              -- null = every manager/admin
  type       text not null,                     -- campaign_sent, journey_paused, template_approved, approval_needed, quality_drop, ...
  title      text not null,
  body       text,
  severity   text not null default 'info' check (severity in ('info', 'success', 'warning', 'critical')),
  link       text,
  read_at    timestamptz,
  emailed_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on public.notifications (user_id, created_at desc);

create table public.notification_prefs (
  user_id uuid not null,
  type    text not null,
  in_app  boolean not null default true,
  email   boolean not null default true,
  primary key (user_id, type)
);

create table public.calendar_occasions (
  id        uuid primary key default gen_random_uuid(),
  name      text not null,
  date      date not null,
  recurring boolean not null default false,
  builtin   boolean not null default false,
  created_by uuid
);

-- Provider health snapshots (WhatsApp quality rating / messaging limit, SMS balance, domain auth status).
create table public.provider_health (
  id         bigint generated always as identity primary key,
  provider   text not null,
  checked_at timestamptz not null default now(),
  ok         boolean not null default true,
  detail     jsonb not null default '{}'::jsonb
);
create index provider_health_idx on public.provider_health (provider, checked_at desc);

create table public.sync_state (
  key        text primary key,                   -- shopify_import, gtech_last_sync, ...
  value      jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- Customer data export / deletion requests (also written to activity_log).
create table public.data_requests (
  id           uuid primary key default gen_random_uuid(),
  customer_id  uuid,
  kind         text not null check (kind in ('export', 'delete')),
  requested_by uuid,
  status       text not null default 'completed',
  at           timestamptz not null default now()
);
