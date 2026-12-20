-- Mendeez Engage :: 0009 seed data (settings, standard events, warm-up stages, occasions, ready-made segments)

insert into public.settings (key, value) values
  ('sending_rules', '{
      "frequency_cap": {"per_day": 1, "per_week": 3},
      "quiet_hours": {"enabled": true, "start": "22:00", "end": "09:00"},
      "timezone": "Asia/Karachi",
      "smart_send_window_hours": 48,
      "throttle_per_hour": 5000,
      "approval_audience_threshold": 20000
    }'),
  ('cod', '{
      "send_delay_seconds": 60,
      "reminder_after_hours": 4,
      "unconfirmed_after_hours": 24,
      "sms_fallback": true,
      "offer_prepaid_discount_to_high_risk": false,
      "prepaid_discount_percent": 5,
      "high_risk_min_bad_orders": 2
    }'),
  ('attribution', '{"click_days": 7, "view_days": 1, "revenue_field": "total"}'),
  ('utm', '{"source": "mendeez_engage", "medium": "{{channel}}", "campaign": "{{campaign_slug}}", "shortener_domain": "mdz.pk"}'),
  ('vouchers', '{"prefix": "MDZ", "max_percent": 30, "max_fixed": 3000, "default_expiry_days": 5, "single_use": true}'),
  ('email', '{"from_name": "Mendeez", "domain": "mendeez.com", "bounce_slowdown_pct": 2.0, "bounce_pause_pct": 5.0, "complaint_slowdown_pct": 0.1, "complaint_pause_pct": 0.3}'),
  ('sms', '{"sender_id": "MENDEEZ", "low_balance_threshold": 5000, "cost_per_part": 2.5}'),
  ('whatsapp', '{"cost_marketing": 6.5, "cost_utility": 1.5, "service_window_hours": 24, "min_quality": "YELLOW"}'),
  ('tracking', '{"public_key": null, "allowed_origins": ["https://mendeez.com"]}'),
  ('brand_guide', '{"tone": "warm, concise", "avoid": [], "emoji_policy": "max one per message", "max_discount_percent": 20}'),
  ('weekly_summary', '{"enabled": true, "recipients": []}'),
  ('shopify', '{"last_sync_at": null}');

insert into public.event_definitions (name, properties, source, builtin) values
  ('Page Viewed', '{url,page_type,traffic_source,device}', 'tracking_script', true),
  ('Product Viewed', '{product_id,variant,category,collection,price}', 'tracking_script', true),
  ('Collection Viewed', '{collection}', 'tracking_script', true),
  ('Searched', '{search_term,results}', 'tracking_script', true),
  ('Added to Cart', '{product_id,variant,quantity,price,cart_total}', 'tracking_script', true),
  ('Removed from Cart', '{product_id,variant,quantity,price,cart_total}', 'tracking_script', true),
  ('Checkout Started', '{items,cart_total}', 'shopify', true),
  ('Complete Order', '{order_id,items,categories,total,discount,payment_method,city}', 'shopify', true),
  ('Order Stage Changed', '{order_id,stage,previous_stage}', 'oms', true),
  ('Signed Up', '{source}', 'tracking_script', true),
  ('Subscribed', '{source}', 'tracking_script', true),
  ('Message Sent', '{channel,campaign_id,journey_id}', 'system', true),
  ('Message Delivered', '{channel,campaign_id,journey_id}', 'system', true),
  ('Message Opened', '{channel,campaign_id,journey_id}', 'system', true),
  ('Message Clicked', '{channel,campaign_id,journey_id,url}', 'system', true),
  ('Message Replied', '{channel,campaign_id,journey_id}', 'system', true),
  ('Message Unsubscribed', '{channel,campaign_id,journey_id}', 'system', true);

-- Email IP warm-up: raise the allowed speed step by step as volume builds.
insert into public.ip_warmup_stages (idx, min_total_sent, per_minute, label) values
  (0, 0,        50,   'Warming up (new IP)'),
  (1, 5000,     100,  'Warming up'),
  (2, 25000,    200,  'Building reputation'),
  (3, 100000,   300,  'Building reputation'),
  (4, 300000,   500,  'Almost full speed'),
  (5, 800000,   1000, 'Almost full speed'),
  (6, 2000000,  2000, 'Full speed');

insert into public.calendar_occasions (name, date, recurring, builtin) values
  ('Quaid-e-Azam Day', '2026-12-25', true, true),
  ('New Year', '2027-01-01', true, true),
  ('Ramadan begins', '2027-02-08', false, true),
  ('Eid ul Fitr', '2027-03-10', false, true),
  ('11.11', '2026-11-11', true, true),
  ('White Friday', '2026-11-27', false, true);

-- Ready-made segments from day one. Rule format: src/server/core/segments.ts
insert into public.segments (name, description, rules, is_prebuilt) values
  ('New customers', 'First order in the last 30 days',
   '{"op":"and","items":[{"kind":"attribute","field":"first_order_at","op":"within_days","value":30}]}', true),
  ('Repeat buyers', '2 or more orders',
   '{"op":"and","items":[{"kind":"attribute","field":"total_orders","op":"gte","value":2}]}', true),
  ('VIP', 'Top 10% by total spent',
   '{"op":"and","items":[{"kind":"attribute","field":"spent_percentile","op":"gte","value":0.9},{"kind":"attribute","field":"total_orders","op":"gte","value":1}]}', true),
  ('At risk', 'Last order 60 to 120 days ago',
   '{"op":"and","items":[{"kind":"attribute","field":"days_since_last_order","op":"gte","value":60},{"kind":"attribute","field":"days_since_last_order","op":"lte","value":120}]}', true),
  ('Lapsed', 'No order in 120+ days',
   '{"op":"and","items":[{"kind":"attribute","field":"days_since_last_order","op":"gt","value":120}]}', true),
  ('Cart abandoners', 'Added to cart in the last 7 days, no order since',
   '{"op":"and","items":[{"kind":"did_event","event":"Added to Cart","date":{"type":"in_last_days","n":7}},{"kind":"not_event","event":"Complete Order","date":{"type":"in_last_days","n":7}}]}', true),
  ('High COD risk', 'Refused or returned 2 or more COD orders',
   '{"op":"and","items":[{"kind":"attribute","field":"cod_bad_orders","op":"gte","value":2}]}', true),
  ('In-store only', 'Has bought at an outlet but never online',
   '{"op":"and","items":[{"kind":"attribute","field":"has_instore_order","op":"eq","value":true},{"kind":"attribute","field":"has_online_order","op":"eq","value":false}]}', true),
  ('Never bought', 'Subscribed or signed up, no order',
   '{"op":"and","items":[{"kind":"attribute","field":"total_orders","op":"eq","value":0}]}', true);
