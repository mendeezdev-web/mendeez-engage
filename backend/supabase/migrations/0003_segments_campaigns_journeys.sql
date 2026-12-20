-- Mendeez Engage :: 0003 segments, campaigns (versions, steps, runs), journeys (nodes, edges, enrollments)

-- ---------------------------------------------------------------- templates (needed by campaigns)
create table public.templates (
  id               uuid primary key default gen_random_uuid(),
  name             text not null,
  channel          channel_t not null,
  folder           text not null default 'General',
  language         text not null default 'English' check (language in ('English', 'Urdu')),
  subject          text,
  preheader        text,
  body             text,                                  -- text body (sms / whatsapp / push)
  design           jsonb,                                 -- email / pop-up designer JSON
  html             text,                                  -- rendered email HTML
  header           jsonb,                                 -- WhatsApp header (text|image|video|document)
  footer           text,
  buttons          jsonb not null default '[]'::jsonb,
  variables        jsonb not null default '[]'::jsonb,    -- [{"key":"1","field":"customer.name","fallback":"there"}]
  translations     jsonb not null default '{}'::jsonb,    -- {"Urdu": {"subject": "...", "body": "..."}}
  wa_template_name text,
  wa_category      text check (wa_category in ('marketing', 'utility')),
  wa_status        text check (wa_status in ('pending', 'approved', 'rejected')),
  wa_reject_reason text,
  wa_meta_id       text,
  is_reusable_block boolean not null default false,       -- saved block / section (header, footer, ...)
  created_by       uuid,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index templates_channel_idx on public.templates (channel, folder);
create index templates_name_trgm on public.templates using gin (name gin_trgm_ops);
create unique index templates_wa_name_uq on public.templates (wa_template_name, language) where wa_template_name is not null;
create trigger templates_updated before update on public.templates for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- segments
create table public.segments (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  description     text,
  kind            text not null default 'dynamic' check (kind in ('dynamic', 'static')),
  rules           jsonb not null default '{"op":"and","items":[]}'::jsonb,   -- rule tree, see src/server/core/segments.ts
  size            int not null default 0,
  reach           jsonb not null default '{}'::jsonb,       -- {"email": n, "sms": n, "whatsapp": n, "push": n}
  is_prebuilt     boolean not null default false,
  ai_generated    boolean not null default false,
  ai_prompt       text,
  created_by      uuid,
  last_refreshed_at timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index segments_prebuilt_name_uq on public.segments (name) where is_prebuilt;
create trigger segments_updated before update on public.segments for each row execute function public.set_updated_at();

create table public.segment_members (
  segment_id  uuid not null references public.segments (id) on delete cascade,
  customer_id uuid not null references public.customers (id) on delete cascade,
  added_at    timestamptz not null default now(),
  score       numeric(8, 4),                               -- buyer-prediction score for static prediction segments
  primary key (segment_id, customer_id)
);
create index segment_members_customer_idx on public.segment_members (customer_id);

create table public.segment_size_history (
  segment_id uuid not null references public.segments (id) on delete cascade,
  day        date not null,
  size       int not null,
  primary key (segment_id, day)
);

-- ---------------------------------------------------------------- campaigns
create table public.campaigns (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  channel         channel_t not null,
  type            text not null default 'one_time' check (type in ('one_time', 'event', 'periodic')),
  status          text not null default 'draft' check (status in
                    ('draft', 'pending_approval', 'scheduled', 'active', 'sending', 'paused', 'completed', 'cancelled', 'failed')),
  segment_id      uuid references public.segments (id),
  smart_send      boolean not null default false,
  goals           jsonb not null default '[]'::jsonb,
  -- [{"event":"Complete Order","properties":[{"field":"total","op":"gt","value":5000}],
  --   "revenue_field":"total","attribution":{"click_days":7,"view_days":1}}]
  schedule        jsonb not null default '{}'::jsonb,
  -- {"send_at":"2026-12-22T13:55:00Z","timezone":"Asia/Karachi","frequency_cap":true,"dnd":true,
  --  "throttle_per_hour":5000,"periodic":{"frequency":"weekly","days":[1],"time":"19:00","start":"...","end":"..."}}
  trigger_event   jsonb,                                  -- event campaigns: {"event":"Signed Up","where":{...}}
  ab_test         jsonb,                                  -- {"enabled":true,"metric":"clicks","test_percent":20,"wait_hours":4,"status":"testing|winner_sent"}
  fallback_sms    boolean not null default false,         -- WhatsApp -> SMS fallback
  approval        jsonb not null default '{}'::jsonb,     -- {"required":true,"approved_by":"...","approved_at":"..."}
  send_at         timestamptz,
  next_run_at     timestamptz,                            -- periodic campaigns
  last_run_at     timestamptz,
  audience_size   int not null default 0,
  ai_generated    boolean not null default false,
  ai_prompt       text,
  created_by      uuid,
  published_at    timestamptz,
  paused_at       timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index campaigns_status_idx on public.campaigns (status, send_at);
create index campaigns_next_run_idx on public.campaigns (next_run_at) where next_run_at is not null;
create index campaigns_event_idx on public.campaigns (type, status) where type = 'event';
create trigger campaigns_updated before update on public.campaigns for each row execute function public.set_updated_at();

-- 5-step wizard progress: each step is saved before the next opens.
create table public.campaign_steps (
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  step        text not null check (step in ('segment', 'goals', 'content', 'schedule', 'review')),
  data        jsonb not null default '{}'::jsonb,
  saved_at    timestamptz,
  primary key (campaign_id, step)
);

-- Message versions (A/B test: 2-4 versions) with content.
create table public.campaign_versions (
  id           uuid primary key default gen_random_uuid(),
  campaign_id  uuid not null references public.campaigns (id) on delete cascade,
  label        text not null default 'A',
  template_id  uuid references public.templates (id),
  content      jsonb not null default '{}'::jsonb,        -- {"sender":{"name":"Mendeez","local":"hello"},"subject":"...","preheader":"...","body":"..."}
  weight       int not null default 100,                  -- share of the test audience
  is_winner    boolean not null default false,
  created_at   timestamptz not null default now(),
  unique (campaign_id, label)
);

create table public.campaign_runs (
  id           uuid primary key default gen_random_uuid(),
  campaign_id  uuid not null references public.campaigns (id) on delete cascade,
  phase        text not null default 'full' check (phase in ('full', 'ab_test', 'ab_winner')),
  status       text not null default 'running' check (status in ('running', 'completed', 'cancelled', 'failed')),
  audience     int not null default 0,
  started_at   timestamptz not null default now(),
  finished_at  timestamptz
);
create index campaign_runs_campaign_idx on public.campaign_runs (campaign_id, started_at desc);

-- ---------------------------------------------------------------- journeys
create table public.journeys (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  type            text not null default 'event' check (type in ('event', 'one_time', 'periodic')),
  status          text not null default 'draft' check (status in ('draft', 'active', 'paused', 'archived')),
  template_key    text,                                    -- one of the 16 ready-made journeys
  trigger         jsonb not null default '{}'::jsonb,      -- {"kind":"event","event":"Added to Cart","where":{...}} | segment | date | api
  entry           jsonb not null default '{"allow_while_in_other":true,"reentry":{"allowed":false,"after_days":0}}'::jsonb,
  segment_id      uuid references public.segments (id),
  goal            jsonb not null default '{}'::jsonb,      -- {"event":"Complete Order","window_days":1}
  exit_criteria   jsonb not null default '[]'::jsonb,      -- [{"event":"Complete Order"}]
  schedule        jsonb not null default '{}'::jsonb,      -- start, end, timezone, quiet_hours
  periodic        jsonb,                                   -- {"frequency":"daily","time":"12:00"}
  next_run_at     timestamptz,
  published_version int not null default 0,
  draft_version   int not null default 1,
  unpublished_changes boolean not null default false,
  ai_generated    boolean not null default false,
  ai_prompt       text,
  created_by      uuid,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index journeys_status_idx on public.journeys (status);
create trigger journeys_updated before update on public.journeys for each row execute function public.set_updated_at();

-- Nodes/edges are versioned: edits to a live journey are written to draft_version and only take effect
-- on publish; enrollments are pinned to the version they entered on, so nobody is lost.
create table public.journey_nodes (
  journey_id uuid not null references public.journeys (id) on delete cascade,
  version    int not null,
  key        text not null,
  type       text not null check (type in ('trigger', 'send', 'wait', 'wait_event', 'condition', 'ab_split', 'update_profile', 'webhook', 'exit')),
  config     jsonb not null default '{}'::jsonb,
  position   jsonb not null default '{"x":0,"y":0}'::jsonb,
  primary key (journey_id, version, key)
);

create table public.journey_edges (
  journey_id uuid not null references public.journeys (id) on delete cascade,
  version    int not null,
  from_key   text not null,
  to_key     text not null,
  label      text not null default 'next',                 -- next | yes | no | A | B | C | timeout | event
  primary key (journey_id, version, from_key, to_key, label)
);

create table public.journey_enrollments (
  id               uuid primary key default gen_random_uuid(),
  journey_id       uuid not null references public.journeys (id) on delete cascade,
  version          int not null,
  customer_id      uuid not null references public.customers (id) on delete cascade,
  status           text not null default 'active' check (status in ('active', 'waiting', 'completed', 'exited', 'failed')),
  current_node_key text,
  next_run_at      timestamptz,
  wait_event       jsonb,                                   -- {"event":"Complete Order","timeout_at":"...","on_event":"key","on_timeout":"key"}
  context          jsonb not null default '{}'::jsonb,      -- trigger event properties (cart items, order id, ...)
  entered_at       timestamptz not null default now(),
  exited_at        timestamptz,
  exit_reason      text,
  converted_at     timestamptz,
  attempts         int not null default 0,
  last_error       text
);
create unique index journey_enrollments_one_active_uq on public.journey_enrollments (journey_id, customer_id) where status in ('active', 'waiting');
create index journey_enrollments_due_idx on public.journey_enrollments (next_run_at) where status in ('active', 'waiting');
create index journey_enrollments_customer_idx on public.journey_enrollments (customer_id, entered_at desc);

-- Per-node visit log: live "reached / waiting / moved on" counts and Node Analytics.
create table public.journey_node_visits (
  id            bigint generated always as identity primary key,
  enrollment_id uuid not null references public.journey_enrollments (id) on delete cascade,
  journey_id    uuid not null references public.journeys (id) on delete cascade,
  node_key      text not null,
  arrived_at    timestamptz not null default now(),
  left_at       timestamptz,
  outcome       text                                           -- moved | waiting | dropped | exited | converted
);
create index journey_node_visits_node_idx on public.journey_node_visits (journey_id, node_key);
create index journey_node_visits_enr_idx on public.journey_node_visits (enrollment_id);
