# Mendeez Engage API reference

Base URL: `https://engage.mendeez.com` (your app domain, `PUBLIC_BASE_URL`). Every path below is under `/api` (for example `POST /api/v1/events`). All bodies are JSON. Times are ISO 8601 (UTC unless an offset is given); business-day logic (caps, quiet hours) uses Pakistan time (UTC+5).

Five kinds of caller, five kinds of auth:

| Surface | Caller | Auth |
|---|---|---|
| Public API (`/api/v1/events`, `/api/v1/profiles`, `/api/v1/consent`, `/api/v1/suppression`, `/api/v1/conversations/:id/handover`) | Chatbot, outlets, other systems | `Authorization: Bearer mdz_live_...` (API key with scopes) |
| Tracking (`/api/engage.js`, `/api/v1/track`, `/api/v1/popups`, ...) | The website script | Public site key `pk_...` + origin allow-list |
| Webhooks (`/api/webhooks/*`) | Shopify, OMS, Meta, SMS, Resend, SES | Signature or token per provider |
| Admin (`/api/admin/*`) | The dashboard | The `mdz_session` cookie (dashboard login) or `Authorization: Bearer <Supabase user JWT>`, plus a role check |
| Cron and queue (`/api/cron/*`, `/api/queue/drain`) | pg_cron / any scheduler | `Authorization: Bearer <CRON_SECRET>` |

Errors: `{ "error": "message", "code": "machine_code", "details"?: [...] }` with 400 (bad request, malformed JSON), 401 (auth), 403 (role or scope), 404, 413 (too large), 422 (valid JSON, schema or data invalid; `details` lists `{path, message}`), 429 (rate limited), 500 (internal error: webhook senders then retry). Codes: `bad_request`, `invalid_json`, `validation_failed`, `unauthorized`, `forbidden`, `not_found`, `payload_too_large`, `unprocessable`, `rate_limited`, `internal_error`, `locked`.

---

## 1. Public API (API key)

Create a key with `POST /api/admin/api-keys` (admin). Scopes: `events:write`, `profiles:write`, `profiles:read`, `segments:read`, `inbox:write`. Keys look like `mdz_live_...`, are sent as `Authorization: Bearer <key>` (or the `X-Api-Key` header), are stored only as SHA-256 hashes, and the plain key is returned once. A revoked key stops working on the next request.

### POST /api/v1/events  (scope `events:write`)

Record one event or up to 100. Identify the customer with any of `phone`, `email`, `shopify_id`, `customer_id` or `anonymous_id`. Unknown customers are created (matched by phone first, then email, then Shopify id; phones are normalised to `+923XXXXXXXXX`).

```json
{
  "name": "Outlet Purchase",
  "phone": "0300-1234567",
  "properties": { "outlet": "Dolmen Mall", "total": 7400 },
  "timestamp": "2026-12-20T10:15:00+05:00",
  "idempotency_key": "gtech-inv-88231"
}
```
Batch: `{ "events": [ {...}, {...} ] }`.

```bash
curl -X POST https://engage.mendeez.com/api/v1/events \
  -H "Authorization: Bearer mdz_live_xxxxxxxx" -H "Content-Type: application/json" \
  -d '{"name":"Outlet Purchase","phone":"0300-1234567","properties":{"outlet":"Dolmen Mall","total":7400},"idempotency_key":"gtech-inv-88231"}'
```
A missing or unknown key returns `401`; a key without the scope returns `403`; more than 100 events in one call returns `413`.

Response `200`:
```json
{ "accepted": 1, "duplicates": 0, "failed": 0, "results": [ { "ok": true } ] }
```
`idempotency_key` makes retries safe: a repeat is counted under `duplicates` and does nothing. If every event fails the status is `422`. Events trigger journeys and update segments, exactly like events from the website or Shopify. `name` is required (max 80 chars).

### POST /api/v1/profiles  (scope `profiles:write`)

Create or update a customer. Match order: phone, email, Shopify id. If the keys point at two different existing customers nothing is merged automatically; a merge suggestion is created for a human to review.

```json
{
  "phone": "+92 300 1234567", "email": "ayesha@example.com", "name": "Ayesha Khan",
  "city": "Lahore", "gender": "female", "language": "Urdu", "birthday": "1994-03-12",
  "custom": { "preferred_size": "M" },
  "consent": { "whatsapp": true, "sms": true, "email": false },
  "consent_source": "outlet_form"
}
```
Response: `{ "customer_id": "uuid", "created": true, "matched_on": null }` (`matched_on` is `"phone" | "email" | "shopify_id" | null`).
Invalid phone (not a Pakistani mobile) or email returns `422`. `consent` values are explicit opt-in or opt-out; the source and time are logged.

### POST /api/v1/consent  (scope `profiles:write`)

```json
{ "phone": "+923001234567", "channel": "whatsapp", "status": "opted_out", "source": "chatbot STOP" }
```
`channel`: `whatsapp | sms | email | push | popup`. `status`: `opted_in | opted_out`. Identify by `customer_id`, `phone` or `email` (the customer must exist: `404` otherwise). Opt-outs are immediate and also stop anything already queued for that channel.

### POST /api/v1/suppression  (scope `profiles:write`)

Permanently block an address from all marketing: `{ "phone": "+923001234567" }` and/or `{ "email": "x@y.com" }`. Response `{ "ok": true }`.

### POST /api/v1/conversations/:id/handover  (scope `inbox:write`)

The existing chatbot calls this to pass a conversation to a person; the conversation opens in the shared inbox tagged `handover`. `404` if unknown.

### Event names

Built-in names (listed in `event_definitions`, editable): `Page Viewed`, `Product Viewed`, `Collection Viewed`, `Searched`, `Added to Cart`, `Removed from Cart`, `Checkout Started`, `Complete Order`, `Order Stage Changed`, `Signed Up`, `Subscribed`, `Message Sent`, `Message Delivered`, `Message Opened`, `Message Clicked`, `Message Replied`, `Message Unsubscribed`. The system also emits `Back in Stock`, `Back in Stock Requested` and `Price Dropped` from its scanners. Any other name (for example `Outlet Purchase`) is accepted and appears in the segment builder automatically.

---

## 2. Tracking endpoints (website)

Install the script (see README). It sends these; you rarely call them by hand.

| Endpoint | Purpose |
|---|---|
| `GET /api/engage.js` | The tracking script (cacheable) |
| `POST /api/v1/track` | Batched events. Body: `{ key, anonymous_id, session_id?, identify?: {email?, phone?, name?}, context?: {url, referrer, device, utm}, events: [{ id?, name, ts?, properties? }] }` (max 50 events). When `identify` is present the anonymous history is stitched onto the customer. Returns `401` for a bad key or origin, `429` when rate limited. |
| `GET /api/v1/popups?key=...&anon=<anonymous_id>` | Active pop-ups for this visitor and page |
| `POST /api/v1/popup-events` | Pop-up viewed / clicked / closed (feeds pop-up stats) |
| `POST /api/v1/forms/submit` | Sign-up form: identifies, records channel consent with source and time |
| `POST /api/v1/push/subscribe` | Store a web push token for the customer or visitor |
| `GET /api/s/:code` | Short link: records the click (with attribution) and redirects |
| `GET /api/o/:id.gif` | Email open pixel (always returns a 1x1 GIF) |
| `GET /api/u/:token`, `POST /api/u/:token` | Unsubscribe page, and the one-click unsubscribe (RFC 8058) |
| `GET /api/c/:token`, `POST /api/c/:token` | COD order confirm / cancel / change address page (used when WhatsApp is unavailable; link sent by SMS) |

Tracking endpoints send CORS headers only for origins in `settings.tracking.allowed_origins`, and answer `OPTIONS` pre-flight requests. The script sends its JSON as `Content-Type: text/plain` (a "simple" request, so browsers need no pre-flight, and `sendBeacon` works while the page unloads); the server parses the body as JSON whatever the content type. Per-IP rate limits apply per minute and are shared by all app instances through Postgres: `track` 600, `popups` 300, `popup-events` 300, `push/subscribe` 60, `forms/submit` 30 (`429` beyond that). The IP is the first entry of `x-forwarded-for`, else `x-real-ip`, so run the app behind a proxy that sets it.

```bash
curl -X POST https://engage.mendeez.com/api/v1/track -H "Content-Type: text/plain" -H "Origin: https://mendeez.com" \
  -d '{"key":"pk_...","anonymous_id":"3f2c...","events":[{"id":"e1","name":"Page Viewed","properties":{"page_type":"home"}}]}'
# {"ok":true,"accepted":1,"stitched":0,"identified":false}
```

Response of `POST /api/v1/track`: `{ "ok": true, "accepted": n, "stitched": n, "identified": bool }`. Event `id` makes retries safe (de-duplicated per visitor).

---

## 3. Webhooks (inbound)

Always answered quickly; processing is de-duplicated (`webhook_events`) so provider retries are safe. A bad signature returns `401` and nothing is stored.

| Endpoint | Source | Verification |
|---|---|---|
| `POST /api/webhooks/shopify` | Shopify | `X-Shopify-Hmac-Sha256` (base64 HMAC-SHA256 of the raw body, `SHOPIFY_WEBHOOK_SECRET`); de-dupe on `X-Shopify-Webhook-Id`. Topics: `customers/*`, `orders/*`, `refunds/create`, `checkouts/*`, `products/*`, `customers/redact`, `customers/data_request`. |
| `GET /api/webhooks/whatsapp` | Meta verification | `hub.verify_token` must equal `WA_VERIFY_TOKEN`; echoes `hub.challenge` |
| `POST /api/webhooks/whatsapp` | Meta | `X-Hub-Signature-256: sha256=<hex HMAC>` with `WA_APP_SECRET`. Handles delivery statuses (sent/delivered/read/failed), inbound messages and quick-reply buttons (COD), STOP/START keywords, and forwards to `CHATBOT_FORWARD_URL` if configured. |
| `POST /api/webhooks/oms` | OMS | `X-OMS-Signature: <hex HMAC-SHA256 of raw body>` with `OMS_WEBHOOK_SECRET` |
| `POST /api/webhooks/sms` | SMS aggregator | `X-Signature` (hex HMAC) or `?token=<SMS_WEBHOOK_SECRET>` |
| `POST /api/webhooks/resend` | Resend | Svix headers (`svix-id`, `svix-timestamp`, `svix-signature`) with `RESEND_WEBHOOK_SECRET` |
| `POST /api/webhooks/ses` | Amazon SES via SNS | `?token=<SES_WEBHOOK_TOKEN>` (handles the SNS subscription confirmation) |
| `POST /api/webhooks/email` | Resend or SES | Provider-neutral URL: routed by `EMAIL_PROVIDER` to the Resend (Svix) or SES (token) handler. Either this or the provider-specific URL can be configured at the provider |

Hard bounces and spam complaints add the address to the suppression list automatically.

---

## 4. OMS contract

### OMS to Engage: stage changes

`POST /api/webhooks/oms`, signed as above.

```json
{
  "event_id": "oms-evt-1029384",
  "order_ref": "#1042",
  "stage": "dispatched",
  "courier_status": "out_for_delivery",
  "courier": "Leopards",
  "tracking_number": "LE123456789",
  "tracking_url": "https://track.example/LE123456789",
  "at": "2026-12-20T09:30:00+05:00",
  "note": "optional free text"
}
```
* `event_id` is required and is the de-duplication key.
* `order_ref` is the Shopify order id or the order number as the OMS shows it (`#1042`).
* `stage`: `approved | cancelled | booked | dispatched | delivered | returned | refused`. `courier_status`: e.g. `out_for_delivery`, `delivery_failed`, `delivered`.
* Each call stores order stage history, fires the "Order Stage Changed" event (which starts order confirmed / shipped / delivered / delivery-failed / return journeys), refreshes customer stats on terminal stages, and stops COD automation if a person already acted on the order.
* Response: `{ "result": "ok" | "unknown_order" | "duplicate" }`.

### Engage to OMS: tags and notes (write-back)

Engage calls these on your OMS (`OMS_BASE_URL`, header `X-API-Key: <OMS_API_KEY>`). Calls go through a durable outbox and are retried until they succeed, so the OMS may briefly see them late but never loses them.

`POST {OMS_BASE_URL}/orders/{order_ref}/tags`
```json
{ "tag": "Customer confirmed", "source": "mendeez-engage" }
```
`POST {OMS_BASE_URL}/orders/{order_ref}/notes`
```json
{ "note": "Customer confirmed via WhatsApp (button) at 20 Dec 2026 14:05 PKT", "author": "Mendeez Engage", "at": "2026-12-20T09:05:12.000Z" }
```
Tags used: `Customer confirmed`, `Customer cancelled`, `Address change requested`, `Unconfirmed`, `High COD Risk`. Every state change also writes a time-stamped note, so the OMS comment thread shows the whole conversation history. `{order_ref}` is the order number when known, else the Shopify id. Non-2xx responses are retried with backoff.

### COD states

`pending_send -> awaiting_reply -> reminded -> confirmed | cancelled | awaiting_address -> address_change_requested | unconfirmed | closed`, plus `skipped_prepaid` (prepaid orders are never asked). See ARCHITECTURE.md for the diagram. Rules: first message within 60 seconds of the order; reminder after 4 hours (or an SMS link if the WhatsApp message was not delivered); marked Unconfirmed 24 hours after the first message; the customer's latest answer wins unless a person has acted in the OMS (`locked`). Customers with 2 or more refused/returned COD orders get the `High COD Risk` tag.

---

## 5. GTECH contract (outlet POS)

Engage pulls (hourly and nightly). Header `X-API-Key: <GTECH_API_KEY>`.

`GET {GTECH_BASE_URL}/sales?since=<ISO>&page=<n>`
```json
{
  "data": [{
    "invoice_id": "INV-88231", "phone": "03001234567", "name": "Ayesha", "outlet": "Dolmen Mall",
    "at": "2026-12-20T10:15:00+05:00", "total": 7400, "discount": 0, "status": "completed",
    "items": [{ "sku": "MN-1021-M", "title": "Kurta", "category": "Kurtas", "quantity": 1, "price": 7400 }]
  }],
  "next_page": 2
}
```
`next_page` is `null` on the last page. Each sale becomes an in-store order (`source: in-store`, number `GT-<invoice_id>`, de-duplicated by invoice) and a `Complete Order` event with `channel: "in-store"` and the outlet, linked to the customer by phone (created if new). This feeds RFM, lifecycle stages, "bought in outlet" segments and journeys. `status: "returned"` stores the order as returned.

`GET {GTECH_BASE_URL}/stock` returns `{ "data": [ { "sku": "MN-1021-M", "quantity": 3, "size": "M" } ] }`; quantities are summed per SKU across outlets and set the product's in-stock flag (used for back-in-stock logic).
Manual trigger: `POST /api/admin/sync/gtech`.

---

## 6. SMS aggregator contract

Only `src/server/providers/sms.ts` knows this; change it if your aggregator differs.

Send: `POST {SMS_API_URL}/send`, `Authorization: Bearer <SMS_API_KEY>`
```json
{ "sender": "MENDEEZ", "to": "923001234567", "text": "...", "unicode": false, "reference": "<our message id>", "callback_url": "https://engage.mendeez.com/api/webhooks/sms?token=<SMS_WEBHOOK_SECRET>" }
```
Success: `{ "id": "provider-msg-id" }` (or `message_id`). HTTP 429/5xx are retried; 400 with "invalid number" is a permanent failure and marks the number invalid.
Balance (for the low-balance alert): `GET {SMS_API_URL}/balance` returns `{ "balance": 12345 }`.

Delivery receipt and inbound callback: `POST /api/webhooks/sms`
```json
{ "id": "provider-msg-id", "reference": "<our message id>", "status": "delivered", "at": "2026-12-20T10:00:03Z", "event_id": "dlr-1" }
```
`status`: `delivered | failed | undelivered | rejected | expired`. Inbound reply: `{ "from": "923001234567", "text": "STOP" }` (`STOP` opts out immediately; `START` opts in). SMS length: 160 chars per part (GSM-7), 70 per part for Urdu/Unicode; the campaign builder shows parts and cost, and a "Reply STOP to opt out" line is appended to marketing messages.

---

## 7. Outgoing webhooks

Other systems (the OMS, a chatbot) can subscribe to Engage events. Create subscriptions in the `outgoing_webhooks` table (`url`, `secret`, `events[]`, `active`). `events` accepts exact names, a prefix such as `message.*`, or `*`.

Events: `message.replied`, `message.button_reply`, `message.inbound` (customer wrote on WhatsApp and no bot/COD logic handled it), `cod.state_changed`, and `event.<name_snake_case>` for every tracked event (for example `event.placed_order`).

Delivery: `POST <url>`, headers `X-Mendeez-Event: <name>`, `X-Mendeez-Signature: sha256=<hex HMAC-SHA256 of the raw body using the subscription secret>`.
```json
{ "event": "cod.state_changed", "at": "2026-12-20T09:05:12.000Z", "data": { "order_id": "uuid", "from": "sent", "to": "confirmed" } }
```
Return any 2xx to acknowledge. Failures are retried through the `webhook_retry` queue with exponential backoff (up to 8 attempts, delay capped at 60 minutes) and recorded in `webhook_deliveries`; after that the delivery is dead-lettered and an alert is raised.

---

## 8. Admin API (dashboard)

Authentication: the dashboard sends its session cookie (`mdz_session`, set by the login page) automatically. Other clients may send `Authorization: Bearer <Supabase user JWT>`; the user must exist and be active in `app_users`. A missing or invalid credential returns `401`; a valid user whose role is not allowed returns `403`. Every write is recorded in `activity_log`.

Roles: **A** admin, **M** manager (`marketing_manager` in the database), **E** executive (`marketing_executive`), **S** support (`support_agent`). Viewers have no admin endpoints.

Available now (admin only):

| Endpoint | What it does |
|---|---|
| `GET /api/admin/api-keys` | List API keys (name, prefix, scopes, last used, revoked). The hash is never returned |
| `DELETE /api/admin/api-keys/:id` | Revoke a key (the row is kept for the audit trail) |
| `GET /api/admin/webhooks` | List outgoing webhook subscriptions (the signing secret is never listed) |
| `POST /api/admin/webhooks` `{url, events[], active?}` | Create a subscription; `url` must be a public `https://` URL; the signing `secret` is returned once |
| `PATCH /api/admin/webhooks/:id` `{url?, events?, active?}` | Edit a subscription |
| `DELETE /api/admin/webhooks/:id` | Delete a subscription |
| `POST /api/admin/webhooks/:id/test` | Send one signed `webhook.test` delivery and report the endpoint's HTTP status (not queued, not retried) |

Role gates are defined once in `PERMISSIONS` (`src/app/api/_lib/auth.ts`): `settings` and `dataExport` admin only; `sendCampaigns` admin + manager; `draftCampaigns` and `manageSegments` admin + manager + executive; `inbox` admin + manager + support.

The functions behind the operations below already exist in `src/server` (`publishCampaign`, `approveCampaign`, `runSegmentRefresh`, `processUploads`, merge and export logic, ...) and are the contract for the dashboard actions. They are **not yet exposed as HTTP routes**; add them as thin handlers under `src/app/api/admin/**` using `authorizeAdmin(req, PERMISSIONS.<gate>)` and `audit()`:

| Planned endpoint | Roles | What it does |
|---|---|---|
| `GET /api/admin/warmup?audience=N` | A M E | Current email stage, per-minute limit, volume to next stage, and time estimate for N recipients (for the spam-protection panel) |
| `POST /api/admin/segments/preview` `{rules}` | A M E | Live count + sample for a rule group (AND/OR) |
| `POST /api/admin/segments/:id/refresh` | A M E | Recompute membership |
| `POST /api/admin/find-buyers` `{productId?, collectionId?, discount?: {category?, percent}, name?, top?}` | A M E | Find likely buyers of a product or collection (history + recency + prediction score) and optionally build a segment |
| `POST /api/admin/campaigns/:id/publish` | A M | Validate and schedule/send. Executives cannot publish; their drafts go to approval |
| `POST /api/admin/campaigns/:id/approve` | A M | Approve a pending draft |
| `POST /api/admin/campaigns/:id/pause`, `/resume`, `/cancel` | A M | Control a running campaign (cancel also cancels queued messages) |
| `POST /api/admin/campaigns/:id/test-send` `{to: string[], versionId?, sampleCustomerId?}` | A M E | Send a test (bypasses consent, caps and quiet hours, marked as a test) |
| `POST /api/admin/journeys/:id/validate` | A M E | Returns problems (dead ends, missing templates, loops, no exit) |
| `POST /api/admin/journeys/:id/publish` | A M | Publish a new immutable version; running enrollments finish on their version |
| `POST /api/admin/journeys/:id/pause`, `/resume` | A M | Pause or resume entries |
| `POST /api/admin/templates/:id/check` | A M E | WhatsApp/SMS/email rule check (length, variables, opt-out line, banned words) |
| `POST /api/admin/templates/:id/submit-whatsapp` | A M | Submit to Meta for approval |
| `POST /api/admin/customers/merge` `{primary, secondary, reason?}` | A M E | Merge two customers (history moves to `primary`; the merge is recorded) |
| `GET /api/admin/customers/:id/export` | A | Full data export (JSON) |
| `DELETE /api/admin/customers/:id` | A | Erase a customer and their events; the phone/email stay on the suppression list so they are never re-imported and messaged (request is logged) |
| `POST /api/admin/suppression` `{type: "phone"\|"email", value}` | A M | Add an address to the suppression list |
| `POST /api/admin/uploads/preview` `{rows, mapping}` | A M E | Validate a CSV (up to 50,000 rows): counts of new, updated, duplicate, invalid |
| `POST /api/admin/uploads/import` `{file_name, rows, mapping, existing: "update"\|"skip", consent: {channel: "opted_in"\|"opted_out"\|"unknown"}, source}` | A M E | Import; the declared consent and source are stored per customer |
| `GET /api/admin/uploads/:id/errors` | A M E | Failed rows as a downloadable CSV |
| `POST /api/admin/conversations/:id/reply` `{text}` | A M S | Agent reply from the shared inbox (inside the WhatsApp 24-hour window) |
| `POST /api/admin/sync/shopify-import` | A | Run/continue the history import (call until `done: true`) |
| `POST /api/admin/sync/gtech` | A | Pull GTECH sales and stock now |
| `POST /api/admin/activity/ai-draft` `{entity_type: "campaign"\|"journey"\|"segment"\|"template", entity_id, prompt}` | A M E | Audit entry for an AI-generated draft |


The dashboard UI currently runs on mock data; when it is wired to real data these reporting views (all in the database, read with the service role on the server) are the source for the report screens:

`v_campaign_stats`, `v_popup_stats`, `v_journey_stats`, `v_journey_node_stats`, `v_channel_stats`, `v_dashboard_daily|weekly|monthly`, `v_optin_counts`, `v_optin_daily`, `v_lifecycle_counts`, `v_cod_confirmation_stats`, `v_ab_results`, `v_event_counts_30d`, `v_bestsellers`, `v_new_arrivals`, `v_trending_7d`, `v_customer_calculated` (RFM, lifecycle stage, VIP flag, order stats).

---

## 9. Operations endpoints

### GET /api/health

Public, no database call. Returns `{ "ok": true, "service": "mendeez-engage", "time": "2026-12-20T09:00:00.000Z" }`. Use it for uptime monitoring and load balancer checks.

### POST /api/queue/drain

`Authorization: Bearer <CRON_SECRET>` (`401` otherwise, `503` if `CRON_SECRET` is not configured on the server). Claims batches from the pgmq queues (`send`, `journey_step`, `webhook_retry`, `dead_letter`), processes them, and acknowledges, retries with backoff or dead-letters each message. It stops before its time budget ends (default 45 s, max 50 s) so in-flight work finishes. Safe to call concurrently. Optional query parameters: `budgetMs` (1000 to 50000), `batchSize` (max 100), `concurrency` (max 20).

```bash
curl -X POST "https://engage.mendeez.com/api/queue/drain?batchSize=50" -H "Authorization: Bearer $CRON_SECRET"
```
```json
{ "ok": true, "processed": 31, "stoppedBy": "empty", "durationMs": 2412,
  "perQueue": { "send": { "read": 30, "acked": 28, "requeued": 1, "retried": 1, "deadLettered": 0, "skippedForBudget": 0 },
                "journey_step": { "read": 1, "acked": 1, "requeued": 0, "retried": 0, "deadLettered": 0, "skippedForBudget": 0 } } }
```
`stoppedBy` is `empty` (all queues drained), `deadline` (time budget used up; the rest waits for the next call) or `max_messages`.

### POST /api/cron/{campaigns,journeys,cod,outbox,monitor,warmup,hourly,daily,weekly}

`Authorization: Bearer <CRON_SECRET>`. Each runs one group of scheduled work as isolated steps (a failing step is logged and reported, the others still run) under a database lock named after the job (`job_locks`). What each does:

| Endpoint | Steps |
|---|---|
| `campaigns` | release due scheduled messages; campaign scheduler (one-time, periodic, A/B winner, completion) |
| `journeys` | enqueue due enrollments on the `journey_step` queue; scheduled journeys; abandoned cart / checkout scanners |
| `cod` | COD timers: 4-hour reminder (SMS link if WhatsApp was not delivered), 24-hour Unconfirmed |
| `outbox` | sweep orphaned messages back onto the queue; re-enqueue stuck OMS write-backs and outgoing webhooks |
| `monitor` | provider health, delivery-rate / journey / OMS alerts, segment refresh |
| `warmup` | email reputation (slow down or pause), warm-up stage advance, throttle table cleanup |
| `hourly` | browse-abandonment scan, GTECH sync, Shopify history import continuation, WhatsApp template status |
| `daily` | `?group=sql` partitions, pruning, RFM + lifecycle, bought-together; `?group=sync` Shopify catalogue, GTECH, templates; `?group=scoring` recommendations, segment refresh and history, birthdays. Without `group` all groups run in order. |
| `weekly` | weekly summary email to managers |

Response `200` (also when a step failed; check `ok`/`failed`), or `202` with `"locked": true` when another run of the same job is still in progress:

```json
{ "ok": true, "job": "cod", "locked": false, "failed": 0, "steps": [ { "name": "cod-timers", "ok": true, "ms": 41 } ] }
```
Calling an endpoint twice is safe: jobs hold a lock and every row they process is claimed atomically.

```bash
curl -X POST https://engage.mendeez.com/api/cron/cod -H "Authorization: Bearer $CRON_SECRET"
curl -X POST "https://engage.mendeez.com/api/cron/daily?group=sql" -H "Authorization: Bearer $CRON_SECRET"
```
