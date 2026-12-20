# Mendeez Engage backend

The backend is part of the Next.js app. Webhooks, the public API, the dashboard actions, the queue worker and the scheduled jobs are Next.js route handlers under `src/app/api/**`, with all logic in `src/server/**`. Supabase provides Postgres, the message queues (pgmq) and the scheduler (pg_cron + pg_net). All provider keys stay on the server.

```
Shopify ──webhooks──┐                          ┌── WhatsApp Cloud API / SMS aggregator / Resend or SES / FCM
OMS ────webhooks────┤                          │
WhatsApp, SMS, Email┤─▶  Next.js app (Node) ───┤
Tracking script ────┤    /api/** + src/server   │
Dashboard (session) ┘          │                └── pg_cron ──HTTP + CRON_SECRET──▶ /api/cron/*, /api/queue/drain
                               ▼
              Supabase Postgres: data + pgmq queues + pg_cron (RLS on, service role only)
```

How the pieces work together (queues, cron, COD flow, retries, idempotency): [ARCHITECTURE.md](./ARCHITECTURE.md). Every endpoint: [API.md](./API.md). Marketing team guide: [USER_GUIDE.md](./USER_GUIDE.md).

## What is here

| Path | Contents |
|---|---|
| `supabase/migrations/0001..0009` | Schema: customers, identity keys, merges, consent, partitioned events, orders/OMS history/COD, segments, campaigns, journeys, messages, templates, suppression, frequency counters, discount codes, uploads, users/roles/activity log, settings, IP warm-up, RLS, reporting and RFM views, seed data |
| `supabase/migrations/0010_queues.sql` | pgmq queues, queue wrapper functions, `enqueue_message`, `claim_message_for_send`, rate-limit and job-lock tables |
| `supabase/migrations/0011_cron.sql` | pg_cron schedule and the `call_app()` helper |
| `src/app/api/**` | Route handlers (webhooks, `v1` public API and tracking, short links / unsubscribe / COD page, `admin`, `cron`, `queue/drain`, `health`) and `_lib/` (auth, CORS, rate limit, handlers) |
| `src/server/**` | `core` (rules), `jobs`, `queue`, `providers`, `lib`, `db`, `env.ts` |
| `tracking/engage.js` | The website tracking script (about 14 KB, async, non-blocking). `node scripts/build-tracking.mjs` embeds it into `src/server/generated/tracking.ts`, served from `GET /api/engage.js` |
| `.env.example` | Every environment variable |

## 1. Prerequisites

* Node 20+ and a host for the Next.js app: any Node host (VM, Docker, Railway, Render, Fly) or Vercel. See "Deploying" below.
* A Supabase project (Pro plan recommended: pgmq/pg_cron/pg_net are available on all plans, but backups and compute size matter at volume).
* Meta WhatsApp Business Platform app (Cloud API) with a phone number and a verified business.
* A Pakistan SMS aggregator account with the `MENDEEZ` sender ID registered with PTA.
* Resend **or** Amazon SES with your sending domain verified.
* A Shopify custom app (Admin API token); access to the OMS and GTECH APIs.
* A Firebase project (only for web push).

```bash
npm install
npx tsc --noEmit
npx vitest run          # unit tests, no network needed
npm run dev             # http://localhost:3000
```

## 2. Supabase project

1. Create the project. Enable **MFA** (Authentication -> Providers -> Multi-factor) if you sign in through Supabase Auth.
2. Enable the extensions (Database -> Extensions, or SQL editor):
   ```sql
   create extension if not exists pgmq;      -- queues (schema "pgmq")
   create extension if not exists pg_cron;   -- scheduler
   create extension if not exists pg_net;    -- HTTP calls from the database
   ```
   `0010_queues.sql` also runs `create extension if not exists pgmq` for you; enabling them in the dashboard first avoids permission surprises. Do **not** add the `pgmq` schema to the "Exposed schemas" of the Data API: the app reaches queues only through the `public.queue_*` wrapper functions, which only `service_role` can execute.
3. Apply the migrations in order. With the Supabase CLI: `supabase link --project-ref <ref> && supabase db push` (or paste `supabase/migrations/*.sql` into the SQL editor in file order).
4. Store the app address and the cron secret where `call_app()` can read them (once; this is the only place the secret lives in the database). In the SQL editor:
   ```sql
   select vault.create_secret('https://engage.mendeez.com', 'mendeez_app_url');       -- = PUBLIC_BASE_URL
   select vault.create_secret('<the same value as CRON_SECRET>', 'mendeez_cron_secret');
   ```
   Until both secrets exist, `call_app()` only logs a warning and the SQL-only jobs keep working. To rotate: `select vault.update_secret((select id from vault.secrets where name = 'mendeez_cron_secret'), '<new secret>');` and change `CRON_SECRET` in the app at the same time. Then verify:
   ```sql
   select jobname, schedule, active from cron.job order by jobname;
   select * from cron.job_run_details order by start_time desc limit 20;
   select * from net._http_response order by created desc limit 20;   -- HTTP status of the calls to the app
   ```
5. Create dashboard users. The dashboard has its own login (cookie `mdz_session`, signed with `AUTH_SECRET`) with the five roles admin, manager, executive, support, viewer. For API clients that use Supabase Auth JWTs, also create the user in Authentication and add them to `app_users`:
   ```sql
   insert into app_users (id, email, name, role) values ('<auth user uuid>', 'sameer@mendeez.com', 'Sameer', 'admin');
   -- roles: admin | marketing_manager | marketing_executive | support_agent | viewer
   ```
   Role names map to the dashboard roles: manager = marketing_manager, executive = marketing_executive, support = support_agent.
6. Copy the Project URL, the `service_role` key and the JWT secret (Settings -> API) into your environment.
7. Event partitions for later months are created by the daily job; the migration creates the current and next three months.

Raw events stay queryable: `select * from events where name = 'Complete Order'`.

## 3. Configure the environment

Copy `.env.example` to `.env.local` (development) or set the same variables in your host (production). Every variable is documented in that file. The required minimum to start: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `AUTH_SECRET`, `AUTH_ENFORCED=true`, `CRON_SECRET`, `LINK_SIGNING_SECRET`, `PUBLIC_BASE_URL`. Add the provider variables for each channel you use.

```bash
openssl rand -base64 48    # AUTH_SECRET, LINK_SIGNING_SECRET
openssl rand -hex 32       # CRON_SECRET
```

Rules: secrets come only from `process.env`; the service-role key is only ever used server-side; nothing in `.env*` is committed (`.env*.local` is git-ignored; `.env.example` has no values).

## 4. Deploying

The app needs the **Node.js runtime** (all API routes declare `runtime = 'nodejs'`), outbound HTTPS to the providers and Supabase, and an https public address.

* **Any Node host / Docker:** `npm run build && npm run start` (port 3000), behind a reverse proxy that forwards `x-forwarded-for`. One instance is enough; more instances are safe because queue claims and rate limits live in Postgres.
* **Vercel (or compatible):** import the repository, set the environment variables, deploy. Route handlers run as Node functions. Each route declares its own `maxDuration` (drain 60 s, daily and hourly 300 s, monitor, warmup and weekly 120 s, other cron jobs 60 s), so the plan's function time limit must allow that (a Hobby-tier limit is too short for drain and daily; use Pro or a Node host). Drain stops by itself before its time budget ends. For high volume prefer a long-running Node host or the standalone worker (see ARCHITECTURE.md section 9).
* Point a custom domain such as `engage.mendeez.com` at the app and set it as `PUBLIC_BASE_URL`; Shopify, Meta and the other providers need that https URL.
* Smoke test after deploy:
  ```bash
  curl https://engage.mendeez.com/api/health
  curl -X POST https://engage.mendeez.com/api/queue/drain -H "Authorization: Bearer $CRON_SECRET"   # 200 with per-queue counts
  curl -X POST https://engage.mendeez.com/api/queue/drain                                          # 401
  ```

### If pg_cron is not available

Any scheduler that can send an HTTP POST with `Authorization: Bearer <CRON_SECRET>` replaces it: GitHub Actions `schedule`, Vercel Cron Jobs, a Linux `cron` line, Cloud Scheduler, cron-job.org. Call these on the schedule in section 7:

```cron
* * * * *     curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://engage.mendeez.com/api/queue/drain
* * * * *     for j in campaigns journeys cod outbox; do curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://engage.mendeez.com/api/cron/$j; done
*/15 * * * *  for j in monitor warmup; do curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://engage.mendeez.com/api/cron/$j; done
0 * * * *     curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://engage.mendeez.com/api/cron/hourly
0 21 * * *    curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://engage.mendeez.com/api/cron/daily    # 02:00 PKT
0 4 * * 1     curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://engage.mendeez.com/api/cron/weekly   # Mon 09:00 PKT
```

(Server cron uses the server's time zone; times above are UTC, so set `CRON_TZ=UTC`.) The SQL-only jobs are database functions. Without pg_cron call them over Supabase's REST API with the service-role key (keep that key only on the scheduler host):

```cron
* * * * *    curl -fsS -X POST "$SUPABASE_URL/rest/v1/rpc/release_scheduled_messages" -H "apikey: $SRK" -H "Authorization: Bearer $SRK" -H "Content-Type: application/json" -d '{"limit":2000}'
*/5 * * * *  curl -fsS -X POST "$SUPABASE_URL/rest/v1/rpc/sweep_orphan_messages" -H "apikey: $SRK" -H "Authorization: Bearer $SRK" -H "Content-Type: application/json" -d '{"stale_minutes":15,"limit":1000}'
*/5 * * * *  curl -fsS -X POST "$SUPABASE_URL/rest/v1/rpc/sweep_webhook_retries" -H "apikey: $SRK" -H "Authorization: Bearer $SRK" -H "Content-Type: application/json" -d '{"stale_minutes":10,"limit":500}'
50 20 * * *  curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" "https://engage.mendeez.com/api/cron/daily?group=sql"   # partitions, prune, RFM, bought-together
```
(`SRK` is the service-role key.) pgmq itself is still required for the queues.

## 5. Connect each system

All URLs use your `PUBLIC_BASE_URL`.

**Shopify** (Settings -> Notifications -> Webhooks, or the app config), JSON, all to `https://engage.mendeez.com/api/webhooks/shopify`, signing secret = `SHOPIFY_WEBHOOK_SECRET`:
`customers/create`, `customers/update`, `orders/create`, `orders/updated`, `orders/cancelled`, `orders/paid`, `refunds/create`, `checkouts/create`, `checkouts/update`, `products/create`, `products/update`, `products/delete`, `customers/redact`, `customers/data_request`.
Then run the **one-time history import**. The hourly job (`POST /api/cron/hourly`, step `hourly:shopify-import`) continues it a batch at a time until it is complete; to speed it up call that endpoint repeatedly with the cron secret (a dedicated `POST /api/admin/sync/shopify-import` route is planned, see API.md section 8). Historical orders never start COD flows or journeys.
Checkout opt-in: add a cart/checkout attribute `whatsapp_opt_in=true` (and optionally `sms_opt_in`) when the customer ticks the box; Shopify's own email consent is picked up automatically.

**OMS:** send stage changes to `POST https://engage.mendeez.com/api/webhooks/oms` signed with `X-OMS-Signature` (hex HMAC-SHA256 of the raw body, secret `OMS_WEBHOOK_SECRET`). Engage writes tags and time-stamped notes back to `OMS_BASE_URL` (contract in API.md). Make the OMS "Pending Orders" list filterable by these tags: `Customer confirmed`, `Customer cancelled`, `Address change requested`, `Unconfirmed`, `High COD Risk`.

**WhatsApp:** in the Meta app, Webhooks -> WhatsApp Business Account -> callback URL `https://engage.mendeez.com/api/webhooks/whatsapp`, verify token = `WA_VERIFY_TOKEN`, subscribe to `messages`. Create and get these templates approved (names are configurable in the `cod` setting): `cod_order_confirmation` (3 quick-reply buttons: Confirm / Cancel / Change address; body variables `{{1}}` name, `{{2}}` order no., `{{3}}` items, `{{4}}` total, `{{5}}` address), `cod_order_reminder` (same buttons; `{{1}}` name, `{{2}}` order no., `{{3}}` total), `order_confirmed`, and optionally `cod_prepaid_offer`. Set `CHATBOT_FORWARD_URL` if your existing chatbot should receive inbound messages and answer first (it calls `POST /api/v1/conversations/:id/handover` to pass to a person).

**SMS:** configure the aggregator to call `POST https://engage.mendeez.com/api/webhooks/sms?token=<SMS_WEBHOOK_SECRET>` for delivery receipts and inbound replies. If your aggregator's API differs from the contract in API.md, only `src/server/providers/sms.ts` needs to change.

**Email:** add the DNS records your provider gives you (SPF, DKIM, and a DMARC record such as `v=DMARC1; p=quarantine; rua=mailto:dmarc@mendeez.com`).
* Resend: webhook `POST https://engage.mendeez.com/api/webhooks/resend` (Svix secret = `RESEND_WEBHOOK_SECRET`).
* SES: SNS topic for the configuration set `mendeez-engage`, subscribed to `https://engage.mendeez.com/api/webhooks/ses?token=<SES_WEBHOOK_TOKEN>` (the subscription confirmation is handled automatically).

New IPs and domains start with the automatic warm-up (see section 8).

**GTECH:** Engage pulls outlet sales and stock hourly and nightly (`GTECH_BASE_URL`, contract in API.md).

**Website:** create the site key, allow your store origin(s), and paste one line before `</head>` in the Shopify theme (`layout/theme.liquid`).
1. Generate the key as a signed-in admin: `POST /api/admin/tracking/key` returns `{"public_key": "pk_..."}` (browser fetch from the dashboard, or curl with your `mdz_session` cookie). Rotating it later stops the old key immediately.
2. Allow your store origin(s) (CORS) in the `settings` row `tracking` (seeded with `https://mendeez.com`):
   ```sql
   update settings set value = jsonb_set(value, '{allowed_origins}', '["https://mendeez.com","https://www.mendeez.com"]') where key = 'tracking';
   ```
3. Add the script to the theme:
   ```html
   <script async src="https://engage.mendeez.com/api/engage.js" data-key="pk_..."></script>
   ```
The script is async, batches events, uses `sendBeacon` / `fetch keepalive` so it never blocks rendering or page unload, gives each visitor an anonymous id and, when the visitor identifies (form, login, pop-up), attaches their earlier browsing to the customer profile (`POST /api/v1/track` with `identify`). It posts to `<script origin>/api` by default; override with `data-api="https://host/api"`. Web push also needs your Firebase web SDK and service worker; after the browser grants permission call `engage.registerPush(token)`.
After editing `tracking/engage.js` run `node scripts/build-tracking.mjs` and commit `src/server/generated/tracking.ts`.

**Sending API key** for the chatbot, outlets or other systems: `POST /api/admin/api-keys` (admin). The key is shown once and stored only as a SHA-256 hash.

## 6. How the important guarantees are met

| Requirement | How |
|---|---|
| No duplicate sends | `messages.idempotency_key` is UNIQUE (every campaign/journey/COD/API send derives a deterministic key); `enqueue_message` inserts with `ON CONFLICT DO NOTHING`; consumers atomically claim `queued -> sending`; Resend also gets the key as `Idempotency-Key`. Webhooks are de-duplicated in `webhook_events`. |
| Never lose a message | The row and its queue entry are created in one transaction. pgmq visibility timeouts bring back anything a crashed consumer was holding. Provider errors and outages retry with exponential backoff (15 s ... 1 h, 6 attempts), then `failed` with the reason, an alert and (WhatsApp) SMS fallback. Poison messages go to the dead-letter queue. A sweep re-enqueues orphans. OMS write-backs and outgoing webhooks use durable outboxes with their own queue. |
| Triggered messages within 2 minutes | COD template goes out 60 s after the order; the drain and journey jobs run every minute; triggered messages skip batching. |
| 50,000+ messages a day | Batched claims, per-provider rate limits shared through Postgres; campaigns are inserted in chunks and released in batches each minute. Move the drain to a standalone Node worker if you need more (ARCHITECTURE.md section 9). |
| Provider rate limits | WhatsApp 40/s, SMS 20/s, email by warm-up stage, push 200/s (tune with `PROVIDER_RATES`). |
| One send gate | `src/server/core/gate.ts`: suppression, consent per channel, order-update bypass, frequency cap (atomic in SQL), quiet hours (defer, not drop), Smart Send, WhatsApp validity. Test sends are the only bypass. |
| Customer data stays in our database | Everything is in Supabase; exports and deletions (planned admin endpoints, see API.md section 8) are logged in `activity_log` and `data_requests`. |

## 7. Scheduled jobs

| Cron (UTC) | PKT | Endpoint | Work |
|---|---|---|---|
| `* * * * *` | every minute | `/api/queue/drain` | Process queue batches: sends, journey steps, OMS/webhook retries, dead letters |
| `* * * * *` | every minute | SQL `release_scheduled_messages(2000)` | Scheduled messages whose time has come: status to queued + queue entry, atomically |
| `* * * * *` | every minute | `/api/cron/campaigns` | Campaign scheduler (one-time, periodic, A/B winner, completion, throttled batches) |
| `* * * * *` | every minute | `/api/cron/journeys` | Enqueue due journey enrollments, scheduled journeys, abandoned cart/checkout scan |
| `* * * * *` | every minute | `/api/cron/cod` | COD reminder (4 h), Unconfirmed (24 h) |
| `* * * * *` | every minute | `/api/cron/outbox` | Safety net: put orphaned messages and stuck OMS write-backs / outgoing webhooks back on their queues |
| `*/5 * * * *` | every 5 min | SQL `sweep_orphan_messages`, `sweep_webhook_retries` | Safety nets: re-enqueue `queued` rows older than 15 min with no queue entry, stale `sending` rows and stuck retries |
| `*/15 * * * *` | every 15 min | `/api/cron/monitor`, `/api/cron/warmup` | Monitoring and alerts, segment refresh; email reputation and warm-up ramp |
| `0 * * * *` | hourly | `/api/cron/hourly` | Browse-abandonment scan, GTECH sync, Shopify import continuation, WhatsApp template status |
| `50 20 * * *` | 01:50 | SQL | Event partitions (`ensure_event_partitions`), pruning (`prune_ephemeral`), RFM + lifecycle + VIP (`refresh_customer_calculated`), bought-together, old cron log cleanup. Runs first so the data is fresh for the 02:00 job |
| `0 21 * * *` | 02:00 | `/api/cron/daily` | Groups `sync` (Shopify catalogue, GTECH, WhatsApp templates) and `scoring` (recommendation scoring, segment refresh and size history, birthday journey); the `sql` group is also available through `?group=sql` |
| `0 4 * * 1` | Mon 09:00 | `/api/cron/weekly` | Weekly summary email to managers |

pg_cron runs in UTC and Pakistan has no daylight saving, so the offset is always +5 hours. Inspect runs with `select * from cron.job_run_details order by start_time desc limit 50;` and queue depth with `select * from public.queue_metrics();` (service role).

## 8. Email deliverability and IP warm-up

`ip_warmup_stages` (seeded in `0009_seed.sql`, editable): 50/min -> 100 after 5,000 sent -> 200 after 25,000 -> 300 after 100,000 -> 500 -> 1000 -> 2000 (full). Capacity is reserved per minute atomically (`reserve_email_capacity`); anything above the limit waits in the queue. The data for the Schedule step's spam-protection panel (planned `GET /api/admin/warmup?audience=N`) comes from `core/warmup.ts` ("up to 200 emails a minute", "40,000 more until 300/min"). The warm-up job checks bounce and complaint rates over the last 24 hours every 15 minutes: >= 2% bounces or >= 0.1% complaints halves the speed, double that quarters it, >= 5% / >= 0.3% pauses sending; an alert is raised each time. Hard bounces and complaints go on the suppression list automatically.

## 9. Security notes

* Every inbound webhook is signature-verified over the raw body (Shopify HMAC, Meta `X-Hub-Signature-256`, OMS HMAC, Svix, shared tokens for SMS/SES). A bad signature returns 401 and nothing is processed.
* `/api/cron/*` and `/api/queue/drain` require `Authorization: Bearer <CRON_SECRET>` (constant-time comparison). Without the secret they return 401.
* The dashboard uses the signed, HTTP-only `mdz_session` cookie; `/api/admin/*` checks the role on every call and writes the activity log. A Supabase JWT is accepted for API clients.
* The public API uses hashed API keys with scopes; the tracking script uses a public site key, an origin allow-list and per-IP rate limits.
* All Supabase tables have RLS on; the app uses the service-role key only on the server (`src/server/db/client.ts`).
* No secret is in code; configuration comes from `process.env`.
* AI: drafts created by the AI assistant are logged with the planned `POST /api/admin/activity/ai-draft`. Discount limits are enforced server-side in `core/discount.ts` regardless of who created the draft.

## 10. Known limits

* Segment refresh evaluates rules in application code in resumable batches (150 customers per batch). It is exact, but for a very large base heavy event rules take several ticks. Past a few hundred thousand customers, move the hot rule types into SQL.
* The drain endpoint is time-boxed by the host's function limit; a busy system should run the standalone worker (ARCHITECTURE.md section 9).
* The Shopify product block reads the synced `products` table (kept current by `products/*` webhooks and the daily sync), not the Admin API on every send.
* Web push needs the Firebase web SDK on the site; the backend covers subscription storage and FCM sending.
* The AI assistant itself is a dashboard concern; the backend provides what it needs (live segment counts, template checks, audit logging, discount limits).
