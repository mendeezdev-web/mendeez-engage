-- Mendeez Engage :: 0008 row level security
-- The Next.js server (src/server) uses the service-role key (bypasses RLS). Dashboards use the user's JWT and are limited by role:
--   admin               everything
--   marketing_manager   create/send campaigns & journeys, approve large sends, all reports
--   marketing_executive create campaigns & journeys as drafts, reports
--   support_agent       shared inbox + customer profiles (read); cannot send to segments
--   viewer              reports only (aggregate views)

create or replace function public.current_app_role() returns user_role_t
language sql stable security definer set search_path = public as $$
  select role from public.app_users where id = auth.uid() and active
$$;

create or replace function public.has_role(roles user_role_t[]) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.current_app_role() = any (roles), false)
$$;

do $$
declare
  t text;
  -- tables every staff member except viewers may read
  staff_read text[] := array['customers','customer_identities','visitors','customer_merges','merge_suggestions','custom_field_defs',
    'consents','consent_log','events','customer_event_stats','event_definitions','collections','products','orders','order_items',
    'order_stage_history','refunds','carts','cod_confirmations','segments','segment_members','segment_size_history','templates',
    'messages','message_events','short_links','discount_codes','attributions','push_subscriptions','popup_events','conversations',
    'conversation_messages','suppression_list','calendar_occasions','bought_together','customer_product_scores'];
  -- tables readable by managers / executives (planning data)
  mkt_read text[] := array['campaigns','campaign_steps','campaign_versions','campaign_runs','journeys','journey_nodes','journey_edges',
    'journey_enrollments','journey_node_visits','uploads','lifecycle_snapshots'];
  -- marketing write: admin + manager + executive (drafts)
  mkt_write text[] := array['segments','segment_members','templates','campaigns','campaign_steps','campaign_versions','journeys',
    'journey_nodes','journey_edges','uploads','custom_field_defs','calendar_occasions','discount_codes'];
  admin_only text[] := array['app_users','api_keys','outgoing_webhooks','webhook_deliveries','settings','ip_warmup_stages','ip_warmup_state',
    'provider_health','sync_state','data_requests','oms_outbox','webhook_events','event_keys','email_throttle_minute','frequency_counters',
    'notification_prefs'];
begin
  -- enable RLS everywhere (the partitioned parent covers partitions for user queries)
  for t in select tablename from pg_tables where schemaname = 'public' and tablename not like 'events\_%' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;

  foreach t in array staff_read loop
    execute format('create policy %I on public.%I for select to authenticated using (public.has_role(array[''admin'',''marketing_manager'',''marketing_executive'',''support_agent'']::user_role_t[]))', t || '_staff_read', t);
  end loop;

  foreach t in array mkt_read loop
    execute format('create policy %I on public.%I for select to authenticated using (public.has_role(array[''admin'',''marketing_manager'',''marketing_executive'']::user_role_t[]))', t || '_mkt_read', t);
  end loop;

  foreach t in array mkt_write loop
    execute format('create policy %I on public.%I for all to authenticated using (public.has_role(array[''admin'',''marketing_manager'',''marketing_executive'']::user_role_t[])) with check (public.has_role(array[''admin'',''marketing_manager'',''marketing_executive'']::user_role_t[]))', t || '_mkt_write', t);
  end loop;

  foreach t in array admin_only loop
    execute format('create policy %I on public.%I for all to authenticated using (public.has_role(array[''admin'']::user_role_t[])) with check (public.has_role(array[''admin'']::user_role_t[]))', t || '_admin', t);
  end loop;
end $$;

-- Profile edits (e.g. merges, fixing fields) by marketing roles; deletes only by admin.
create policy customers_mkt_update on public.customers for update to authenticated
  using (public.has_role(array['admin', 'marketing_manager', 'marketing_executive']::user_role_t[]));
create policy consents_mkt_write on public.consents for all to authenticated
  using (public.has_role(array['admin', 'marketing_manager']::user_role_t[]))
  with check (public.has_role(array['admin', 'marketing_manager']::user_role_t[]));
create policy suppression_manage on public.suppression_list for all to authenticated
  using (public.has_role(array['admin', 'marketing_manager']::user_role_t[]))
  with check (public.has_role(array['admin', 'marketing_manager']::user_role_t[]));

-- Managers (not executives) may approve / publish campaigns; the server enforces that on /api/admin/campaigns/:id/approve.
create policy campaigns_manager_all on public.campaigns for update to authenticated
  using (public.has_role(array['admin', 'marketing_manager']::user_role_t[]));

-- Shared inbox: support agents work conversations.
create policy conversations_agent_write on public.conversations for update to authenticated
  using (public.has_role(array['admin', 'marketing_manager', 'support_agent']::user_role_t[]));
create policy conversation_messages_agent_insert on public.conversation_messages for insert to authenticated
  with check (public.has_role(array['admin', 'marketing_manager', 'support_agent']::user_role_t[]));

-- Users see themselves; admins everything (admin policy above).
create policy app_users_self on public.app_users for select to authenticated using (id = auth.uid());

-- Activity log: managers/admins read; any staff member can append entries as themselves.
create policy activity_read on public.activity_log for select to authenticated
  using (public.has_role(array['admin', 'marketing_manager']::user_role_t[]));
create policy activity_append on public.activity_log for insert to authenticated
  with check (user_id = auth.uid());

-- Notifications: own + broadcast (user_id null) for managers/admins.
create policy notifications_read on public.notifications for select to authenticated
  using (user_id = auth.uid() or (user_id is null and public.has_role(array['admin', 'marketing_manager']::user_role_t[])));
create policy notifications_mark_read on public.notifications for update to authenticated
  using (user_id = auth.uid() or (user_id is null and public.has_role(array['admin', 'marketing_manager']::user_role_t[])));
create policy notification_prefs_self on public.notification_prefs for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Reporting views are aggregate-only and readable by every signed-in role (viewers: reports only).
do $$
declare v text;
begin
  for v in select viewname from pg_views where schemaname = 'public' and viewname like 'v\_%' loop
    execute format('grant select on public.%I to authenticated', v);
  end loop;
end $$;
grant select on public.customer_facts to authenticated;
