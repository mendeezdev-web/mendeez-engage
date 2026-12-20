# Mendeez Engage backend architecture

The backend runs inside the Next.js app and talks to Supabase. There is no separate worker service and no extra queue product: Postgres is the database, the queue (pgmq) and the scheduler (pg_cron).

```mermaid
flowchart LR
  subgraph Outside
    SH[Shopify]
    OMS[OMS]
    WA[WhatsApp Cloud API]
    SMSP[SMS aggregator]
    EM[Resend / SES]
    SITE[Website + engage.js]
    EXT[Chatbot / outlets / other systems]
  end
  subgraph "Next.js app (Node runtime)"
    WH["/api/webhooks/*"]
    PUB["/api/v1/track, popups, forms, push; /api/s /o /u /c"]
    API["/api/v1/events, profiles, consent, suppression"]
    ADM["/api/admin/*"]
    CR["/api/cron/*"]
    DR["/api/queue/drain"]
    SRV["src/server/** (core logic, jobs, providers)"]
  end
  subgraph "Supabase (Postgres)"
    TBL[("tables: customers, messages, orders, events ...")]
    PGMQ[("pgmq: send, journey_step, webhook_retry, dead_letter")]
    PGC["pg_cron + pg_net"]
  end
  SH --> WH
  OMS <--> WH
  WA <--> WH
  SMSP --> WH
  EM --> WH
  SITE --> PUB
  EXT --> API
  PGC -- "HTTP + CRON_SECRET" --> CR
  PGC -- "HTTP + CRON_SECRET" --> DR
  WH & PUB & API & ADM & CR & DR --> SRV
  SRV <--> TBL
  SRV <--> PGMQ
  DR -- send --> WA
  DR -- send --> SMSP
  DR -- send --> EM
```

## 1. Code layout

| Path | Contents |
|---|---|
| `src/app/api/**/route.ts` | Thin Next.js route handlers (all `runtime = 'nodejs'`, `dynamic = 'force-dynamic'`). Each verifies the caller (signature, API key, cron secret, session), parses the body (zod) and calls a handler function. A shared `safe()` wrapper turns a crash into a JSON 500 so webhook senders retry. |
| `src/app/api/_lib/` | Route glue: `http.ts` (JSON responses, error shape, zod parsing), `auth.ts` (`requireApiKey`, `authorizeAdmin`, `PERMISSIONS`, `audit`), `cron-auth.ts` (`requireCronSecret`), `cors.ts` (site key + origin allow-list), `ratelimit.ts` (per-IP limits), `html.ts` (unsubscribe / COD pages), `handlers/*` (payload handling for Shopify, OMS, WhatsApp, SMS/email providers, public tracking, public API, settings API). |
| `src/server/core/*` | Business rules: identity, consent, the send gate, the send pipeline, COD state machine, warm-up, attribution, A/B tests, segments, content rendering, discount codes, OMS outbox. Framework-agnostic: functions take `(env, db, ...)`. |
| `src/server/jobs/*` | Scheduled work: campaigns, journeys, segments, recommendations, Shopify/GTECH sync, monitoring, daily steps, warm-up ramp; `cron.ts` maps each `/api/cron/<job>` to its steps. |
| `src/server/queue/*` | `Queue` interface, `PgmqQueue` (production), `MemoryQueue` (tests), `drainQueues()`, the queue handlers, job locks. |
| `src/server/providers/*` | WhatsApp, SMS, email (Resend/SES), push (FCM), Shopify, OMS, GTECH clients. |
| `src/server/db/*` | `rest.ts` (the `Db` interface and a small PostgREST client; core depends on the interface), `client.ts` (`getDb()`, the only place the service-role key is read). |
| `src/server/env.ts`, `types.ts` | Lazily validated `getEnv()` (zod) and the `Env` shape. |
| `src/server/generated/tracking.ts` | The tracking script embedded as a string, built by `scripts/build-tracking.mjs` from `tracking/engage.js`. |
| `supabase/migrations/*.sql` | Schema, SQL functions, queues (`0010_queues.sql`), cron schedule (`0011_cron.sql`). |

Rules that keep the logic portable: core code never reads `process.env` directly (it receives an `Env` object from `getEnv()`), never imports Next.js, and never assumes a request. That is what lets the same functions run in a route handler, a test or a standalone Node process (section 9).

The service-role key is read in one place (`src/server/db/client.ts`) and never reaches the browser. `getEnv()` validates lazily, so `next build` works without secrets.

## 2. The send pipeline

A message is always a database row first. The queue only carries the row id.

```mermaid
sequenceDiagram
  participant S as Campaign / journey / COD / API
  participant DB as Postgres
  participant Q as pgmq send
  participant D as /api/queue/drain
  participant P as Provider
  S->>DB: rpc enqueue_message(row, delay)
  Note over DB,Q: one transaction: INSERT ... ON CONFLICT (idempotency_key) DO NOTHING, then pgmq.send
  loop every minute (pg_cron)
    D->>Q: read batch (visibility timeout 120 s)
    D->>DB: rpc claim_message_for_send(id, lease)
    alt claimed
      D->>D: gate (suppression, consent, caps, quiet hours, WhatsApp validity)
      D->>P: send (rate limited per provider)
      P-->>D: accepted / error
      D->>DB: status sent, or failed with reason
      D->>Q: delete message
    else already sent / not claimable
      D->>Q: delete message (duplicate)
    end
  end
```

1. **Enqueue.** `enqueue_message` inserts the `messages` row and the pgmq entry in one transaction. A row therefore cannot exist without a queue entry, and the unique `messages.idempotency_key` makes a repeated enqueue a no-op. Messages scheduled far in the future stay as `scheduled` rows with no queue entry; the scheduler releases them (`release_scheduled_messages`) when they are due.
2. **Claim.** `claim_message_for_send` atomically moves `queued -> sending`, increments `attempts` and sets `locked_until`. It also re-claims a `sending` row whose lease has expired (a crashed consumer). Two consumers can never both send the same message.
3. **Gate.** `core/gate.ts` is the single send gate: suppression list, consent per channel, order-update bypass, frequency cap (atomic in SQL), quiet hours (deferred, not dropped), Smart Send, WhatsApp number validity. Test sends are the only bypass.
4. **Send.** The provider call is rate limited (section 6). WhatsApp that cannot be delivered can fall back to SMS according to the campaign rules.
5. **Finish.** Success: status `sent`, delivery receipts arrive later through the webhooks. Temporary failure: the message is re-queued with a delay. Permanent failure: status `failed` with the reason (and an alert).

## 3. Queues

Created in `0010_queues.sql`. They live in the `pgmq` schema, which is not exposed through PostgREST; the app calls SECURITY DEFINER wrappers in `public` (`queue_send`, `queue_send_batch`, `queue_read`, `queue_delete`, `queue_archive`, `queue_set_vt`, `queue_metrics`) that only the `service_role` may execute.

| Queue | Payload | Visibility timeout | Consumer |
|---|---|---|---|
| `send` | `{ messageId }` | 120 s | Sends the message (section 2). Backoff 15 s x 2^n with jitter, capped at 1 hour, honours `Retry-After`. Message-level failures get 6 attempts; provider OUTAGES (5xx / 429 / network) do not use attempts: a per-channel circuit breaker (`provider_health`, rows `send:<channel>`) defers the whole queue and probes with backoff (15 s ... 10 min) until the message is 24 h old (transactional) or 6 h old (marketing). |
| `journey_step` | `{ enrollmentId }` | 60 s | Claims the enrollment (`next_run_at` pushed forward as a lease) and advances the journey one or more steps. |
| `webhook_retry` | `{ kind: 'oms' \| 'outgoing', id }` | 60 s | OMS write-backs (max 20 attempts) and outgoing webhook deliveries (max 8). Delay = backoff in minutes, capped at 60. |
| `dead_letter` | `{ source, body, reason, read_ct }` | 60 s | Marks the message or outbox row failed, raises an alert (`notify`), archives the entry. |

**Visibility timeout.** `pgmq.read` hides a message for the timeout. If the consumer crashes, the message becomes visible again and is delivered to the next drain call. Duplicate deliveries are harmless because the database claim is atomic.

**Poison guard.** If a `send` entry has been read more than 8 times while its row is still `sending`, it goes to the dead-letter queue instead of looping forever.

## 4. Scheduling (pg_cron + pg_net)

pg_cron runs in UTC. Pakistan time is UTC+5 with no daylight saving, so `02:00 PKT` is `21:00 UTC`. Each HTTP job calls a secured endpoint through the helper `public.call_app(path, body, timeout_ms)`, which reads the app URL and the secret from Supabase Vault (`mendeez_app_url`, `mendeez_cron_secret`) and uses `pg_net` to send `Authorization: Bearer <CRON_SECRET>` (60 s timeout; the drain loop runs about 55 s per call). SQL-only jobs run directly inside Postgres.

| Schedule (UTC) | PKT | Target | Work |
|---|---|---|---|
| every minute | every minute | `POST /api/queue/drain` | Claim and process queue batches (send, journey_step, webhook_retry, dead_letter). |
| every minute | every minute | SQL `release_scheduled_messages(2000)` | Scheduled messages that are due: status to queued plus queue entry in one transaction. |
| every minute | every minute | `POST /api/cron/campaigns` | Campaign scheduler (one-time, periodic, A/B winner, completion, throttled batches). |
| every minute | every minute | `POST /api/cron/journeys` | Find due journey enrollments and enqueue them; scheduled journeys; abandoned cart/checkout scan. |
| every minute | every minute | `POST /api/cron/cod` | COD reminders (4 h) and Unconfirmed marking (24 h). |
| every minute | every minute | `POST /api/cron/outbox` | Safety net: put orphaned messages and stuck OMS write-backs / outgoing webhooks back on their queues. |
| every 5 minutes | every 5 min | SQL `sweep_orphan_messages(15, 1000)`, `sweep_webhook_retries(10, 500)` | Safety nets: re-enqueue orphaned messages and stuck retries. |
| every 15 minutes | every 15 min | `POST /api/cron/monitor` | Monitoring and alerts, resumable segment refresh. |
| every 15 minutes | every 15 min | `POST /api/cron/warmup` | IP warm-up ramp: email reputation check, stage advance, housekeeping. |
| `0 * * * *` | hourly | `POST /api/cron/hourly` | Browse-abandonment scan, GTECH sync, Shopify import continuation, WhatsApp template status. |
| `50 20 * * *` (SQL) | 01:50 | direct SQL | Event partitions, pruning, RFM + lifecycle + VIP, bought-together, cron log cleanup. Runs first so the 02:00 jobs see fresh data. |
| `0 21 * * *` | 02:00 | `POST /api/cron/daily` | Groups `sync` (Shopify catalogue, GTECH, WhatsApp templates) and `scoring` (recommendation scoring, segment refresh and size history, birthday journey). `?group=sql|sync|scoring` runs one group; the daily call without a group runs all (the SQL group repeats harmlessly). |
| `0 4 * * 1` | Mon 09:00 | `POST /api/cron/weekly` | Weekly summary email to managers. |

The exact schedule is in `supabase/migrations/0011_cron.sql`; a unit test parses it and asserts the UTC expressions match the PKT intent. Long jobs run in steps (`dailySteps`) so each HTTP call finishes inside the host's time limit, and `withJobLock` (table `job_locks`) stops two overlapping invocations of the same job from running at once.

If pg_cron is unavailable, any external scheduler that can send an HTTP POST with the bearer secret works (see the README).

## 5. COD order confirmation

```mermaid
stateDiagram-v2
  [*] --> pending_send: order placed (COD)
  [*] --> skipped_prepaid: order placed (prepaid)
  pending_send --> awaiting_reply: WhatsApp sent (about 60 s)
  pending_send --> awaiting_reply: WhatsApp failed, SMS link sent
  awaiting_reply --> confirmed: Confirm button
  awaiting_reply --> cancelled: Cancel button
  awaiting_reply --> awaiting_address: Change address button
  awaiting_address --> address_change_requested: customer sends the new address
  awaiting_reply --> reminded: 4 h without answer (one reminder)
  reminded --> confirmed: Confirm
  reminded --> cancelled: Cancel
  reminded --> awaiting_address: Change address
  reminded --> unconfirmed: 24 h after first message
  awaiting_reply --> unconfirmed: 24 h after first message
  unconfirmed --> confirmed: late answer (also cancel / change address)
  confirmed --> cancelled: customer changes mind
  cancelled --> confirmed: customer changes mind
  pending_send --> unconfirmed: 24 h and the first message never went out
  awaiting_reply --> closed: team acts in the OMS (open states and unconfirmed lock)
  reminded --> closed: team acts in the OMS
  unconfirmed --> closed: team acts in the OMS
  skipped_prepaid --> [*]
  closed --> [*]
```

```mermaid
sequenceDiagram
  participant SH as Shopify
  participant APP as /api/webhooks/shopify
  participant DB as Postgres + pgmq
  participant DR as drain worker
  participant WA as WhatsApp
  participant C as Customer
  participant WHK as /api/webhooks/whatsapp
  participant OMS as OMS
  SH->>APP: orders/create (HMAC verified, de-duplicated)
  APP->>DB: order row, start COD flow, enqueue confirmation (delay 60 s)
  DR->>WA: template with Confirm / Cancel / Change address
  WA->>C: message
  C->>WA: taps Confirm
  WA->>WHK: inbound button reply (X-Hub-Signature-256)
  WHK->>DB: COD transition: confirmed (latest answer wins unless the team acted in the OMS)
  DB-->>OMS: outbox: tag "Customer confirmed" + time-stamped note (webhook_retry queue, retried until OK)
  Note over DB: cron /api/cron/cod: +4 h one reminder (SMS link if WhatsApp was not delivered), +24 h tag "Unconfirmed"
```

The transitions are a pure function (`core/cod.ts`: `(context, event) -> (context, actions)`); `core/cod-runner.ts` executes the actions (send messages, write OMS tags/notes) and persists the context. If a person already acted on the order in the OMS the context is `locked` and later customer replies change nothing. Customers with 2 or more refused/returned COD orders get the `High COD Risk` tag.

## 6. Rate limits

* **Per provider (sending).** Each drain invocation has an in-memory token bucket (`TokenBucket`) as a fast path, and `reserve_provider_capacity(provider, n, per_second)` reserves capacity in the shared table `provider_throttle_second`, so several app instances together stay under the limit. Defaults: WhatsApp 40/s, SMS 20/s, email by warm-up stage, push 200/s. Override with `PROVIDER_RATES`. Messages that do not get capacity are re-queued with a short delay, not dropped.
* **Email warm-up.** `reserve_email_capacity` limits emails per minute by stage (50/min rising to 2000/min). Above the limit messages wait in the queue.
* **Inbound (public endpoints).** `rate_limit_hit(bucket, key, limit, window_s)` over the table `rate_limits`, keyed by IP (`x-forwarded-for` first entry or `x-real-ip`). Tracking ingest allows 600 requests per window per IP, form submissions 30.

## 7. Failure, retry and idempotency model

| Risk | Defence |
|---|---|
| Duplicate send | `messages.idempotency_key` is unique; every campaign, journey, COD and API send derives a deterministic key. `claim_message_for_send` is atomic. Resend also receives the key as `Idempotency-Key`. Webhooks are de-duplicated in `webhook_events`; events with an idempotency key are de-duplicated in SQL. |
| Lost message | The row exists before (and atomically with) the queue entry. A consumer crash leaves the entry in the queue and it reappears after the visibility timeout. `sweepOrphans` re-enqueues `queued` rows older than 15 minutes and `sending` rows whose lease expired. |
| Provider down | Provider errors and 429/5xx re-queue with exponential backoff (15 s, 30 s, 1 min ... 1 h, jitter, `Retry-After` honoured) behind a per-channel circuit breaker that does not consume attempts; after 24 h (transactional) / 6 h (marketing) the message becomes `failed` with the reason, an alert and (WhatsApp) the SMS fallback. Timeouts on providers without idempotency (SMS, WhatsApp, SES) are recorded as sent-unconfirmed, never resent. |
| Poison message | `read_ct > 8` while still `sending` goes to the dead-letter queue; the handler marks the message failed ("dead-lettered after repeated consumer errors") and alerts. |
| Webhook retries | Providers retry on non-2xx. Handlers return 401 for a bad signature (nothing stored), 200 for duplicates, 500 on internal errors so the provider retries. Processing is idempotent. |
| OMS / outgoing webhook down | Durable outbox rows plus the `webhook_retry` queue: backoff capped at 60 min, 20 attempts for the OMS and 8 for outgoing webhooks, then dead letter. |
| Overlapping cron runs | `withJobLock` (`acquire_job_lock` / `release_job_lock`) with a TTL, plus atomic claims on every row that a job processes. |
| Late app instance / host timeout | Drain stops claiming new work when its time budget is nearly used; unprocessed messages remain in the queue. |

Known trade-off: if the process dies in the milliseconds between a WhatsApp or SMS provider accepting a message and the row being updated, the lease expiry can cause one more send (email is protected by the provider idempotency header).

## 8. Authentication surfaces

| Surface | Verification |
|---|---|
| `/api/webhooks/shopify` | `X-Shopify-Hmac-Sha256` over the raw body (`SHOPIFY_WEBHOOK_SECRET`) |
| `/api/webhooks/whatsapp` | GET: `hub.verify_token` equals `WA_VERIFY_TOKEN`. POST: `X-Hub-Signature-256` with `WA_APP_SECRET` |
| `/api/webhooks/oms` | `X-OMS-Signature` hex HMAC (`OMS_WEBHOOK_SECRET`) |
| `/api/webhooks/sms`, `/ses`, `/resend` | token or HMAC, token, Svix signature |
| `/api/v1/events`, `profiles`, `consent`, `suppression`, `conversations/:id/handover` | `Authorization: Bearer mdz_live_...` (SHA-256 hashed key, scopes) |
| `/api/v1/track`, `popups`, ... | public site key `pk_...` plus an origin allow-list and per-IP limits |
| `/api/admin/*` | `mdz_session` cookie (dashboard login) or a Supabase JWT, plus a per-endpoint role check |
| `/api/cron/*`, `/api/queue/drain` | `Authorization: Bearer <CRON_SECRET>`, compared in constant time |

Signatures are always computed over the raw request body (`await req.text()` first, parse afterwards). `src/proxy.ts` leaves `/api/**` outside the login wall; each endpoint authenticates itself.

## 9. Moving the worker out of Next.js later

`drainQueues(deps, opts)` in `src/server/queue/drain.ts` takes `deps = { db, env, queue }` (plus optional clock/sleep/handlers for tests) and `opts = { deadline | budgetMs, batchSize, concurrency, queues, pollIntervalMs, maxMessages }`. It has no Next.js dependency. `/api/queue/drain` only authenticates (CRON_SECRET) and calls it with a time budget below the route's `maxDuration`. To run it as a standalone Node worker (for higher volume, or when your host has short function time limits):

1. Create a small `worker.ts` that builds `env` and `db` the same way the route does (`getEnv()`, `getDb()` need `server-only` stubbed or equivalent code that reads `process.env`) and `queue = new PgmqQueue(db)`.
2. Call it in a loop: `await drainQueues({ db, env, queue }, { budgetMs: 55_000, batchSize: 50, concurrency: 10, pollIntervalMs: 1000 })`. With `pollIntervalMs > 0` it keeps polling until the budget ends instead of returning when the queues are empty. Restart the loop immediately; exit cleanly on SIGTERM.
3. Run several copies if needed; the database claim (`claim_message_for_send`), pgmq visibility timeouts and the shared provider-rate table keep them correct.
4. Remove the `mendeez-queue-drain` pg_cron job (`select cron.unschedule('mendeez-queue-drain')`), or keep it as a safety net. No logic changes are needed.

The cron endpoints work the same way: `runCron(job, env, db)` in `src/server/jobs/cron.ts` is a plain function, so a standalone process can run the jobs on its own timer.

## 10. Testing

Tests run from the repository root with vitest (`npx vitest run`), using the config in `vitest.config.ts`.

* Unit tests for pure rules: COD state machine, send gate, warm-up, identity, phone, attribution.
* Drain tests use `MemoryQueue`: retry, backoff, dead letter, time budget, concurrent claims.
* HMAC tests for every webhook (Shopify, Meta, OMS, Svix) with the raw body.
* Auth tests for the cron secret and API keys, rate-limit tests, enqueue idempotency tests.
* `src/server/db/sql.test.ts` (PGlite, optional) applies every migration and exercises the SQL functions against a plain-table pgmq stub. `0011_cron.sql` is skipped there (no pg_cron/pg_net in PGlite) and verified by a parser test instead.
