# Conversation channels: Instagram, Messenger, live chat

The shared inbox shows every conversation of one customer as one thread: WhatsApp, SMS, email, **Instagram DMs**, **Facebook Messenger** and **website live chat**.
The last three are **reply-only**: the customer writes first. They are never used in campaigns or journeys, never marketing, and need no marketing consent
(the marketing `Channel` type and the send gate's consent rules are unchanged).

| Channel | Customer is known by (`customer_identities`) | Inbound | Reply |
|---|---|---|---|
| Instagram | `instagram_id` (Instagram-scoped sender id) | `POST /api/webhooks/meta-social` (object `instagram`) | send queue, Graph API, 24-hour window |
| Messenger | `messenger_id` (page-scoped sender id) | `POST /api/webhooks/meta-social` (object `page`) | send queue, Graph API, 24-hour window |
| Live chat | `livechat_id` (the visitor's anonymous id) | `POST /api/v1/livechat/start-or-send` | stored message, the widget polls every 5 s |

One conversation per sender per channel (`conversations.external_id` = the sender id). Inbound messages are idempotent on `conversation_messages.provider_message_id`.
A sender nobody knows gets a minimal profile (no phone, no email, no consent rows) and an `activity_log` entry. Such a thread shows an **Unlinked** badge until it is linked.

## Meta app setup (Messenger + Instagram)

1. Meta for Developers: create (or reuse) a Business app. If you already have one for WhatsApp, use the same app: `META_APP_SECRET` can then stay empty (`WA_APP_SECRET` is used).
2. Add the products **Messenger** and **Instagram** (Instagram API with Messenger / "Instagram messaging").
3. Connect the Facebook Page and, for Instagram, the Instagram professional account that is linked to that Page. Allow access to messages for the Instagram account (Instagram app > Settings > Privacy > Messages > "Allow access to messages").
4. Generate a **Page access token** and set `META_PAGE_ACCESS_TOKEN`. Set `META_PAGE_ID`, and `IG_BUSINESS_ACCOUNT_ID` for Instagram.
5. Webhooks: callback URL `https://<your-domain>/api/webhooks/meta-social`, verify token = the value of `META_SOCIAL_VERIFY_TOKEN` (any string you choose). Meta calls it once with `hub.mode=subscribe`.
   Subscribe the fields:
   - object **Page** (Messenger): `messages`, `messaging_postbacks` (optional: `message_deliveries`, `message_reads` for Delivered / Read ticks)
   - object **Instagram**: `messages` (optional: `messaging_seen`)
6. Permissions: `pages_messaging`, `instagram_manage_messages`, `pages_show_list`, `instagram_basic`.
7. Live mode needs **App Review** for those permissions (and business verification). Until then, test with people who have a **role on the app** (admin / developer / tester): their messages work in development mode.
8. Every request is checked: `X-Hub-Signature-256` is the HMAC-SHA256 of the raw body with the app secret; unsigned or wrongly signed requests get 401, a wrong verify token gets 403.

### The 24-hour rule

A reply is allowed only within **24 hours of the customer's last message** (`messaging_type: RESPONSE`). The 7-day "human agent" tag is not used. The inbox checks it when the agent writes the reply
(the composer is replaced by a "Reply blocked" notice that says why, and the customer's other channels stay available), and the sender checks it again when the message leaves the queue.
Meta has no template that re-opens the window: the customer has to write again.

Replies are queued like every other inbox reply (`enqueueMessage`, purpose `transactional`, tag `service_reply`, idempotent), so retries, the circuit breaker and the worker apply. The sender is in
`src/server/providers/meta-social.ts` (`REPLY_ONLY_SENDERS`, called from the dispatch in `send.ts`). For these channels the gate has no marketing consent to find, so a marketing send would be blocked as `not_opted_in`;
the sender additionally refuses anything that is not a `service_reply`.

## Live chat

Off by default. Turn it on with the switch in **Settings > Channels > Website live chat** (admin only; it takes effect within about 30 seconds). The server variable `LIVECHAT_ENABLED` overrides the switch: `true` forces live chat on and `false` forces it off, and the switch is then locked. The widget is part of the tracking script you already put on the store:

```html
<script async src="https://<your-domain>/api/engage.js" data-key="pk_..."></script>
```

The script asks `GET /api/v1/livechat/config?key=pk_...` once when the page is idle. While live chat is off nothing is added to the page and the other endpoints answer 404.
With live chat on, a blue chat button appears bottom-right (it moves up if a pop-up is covering that corner). The visitor can leave a name, phone or email before the first message;
a phone or email links the chat to that customer's profile (same untrusted "identify" rules as the tracking script: it can match a profile but never edits one) and stitches the visitor's earlier browsing.
Agents reply from the inbox; the widget polls `GET /api/v1/livechat/messages` every 5 seconds while open (every 30 seconds in the background, to show a "new reply" dot).

The endpoints use the same site key and CORS allow-list (Settings > Tracking) as `/v1/track` and `/v1/popups`. Limits per IP and minute: 30 for sending (the strictest of the public endpoints, `/v1/forms/submit`),
300 for reading and polling, plus 20 messages per visitor per minute. All text is stripped of HTML and control characters and limited to 1000 characters.
Markup: `window.engage.openChat()` opens the widget from your own button.

**Privacy note:** live chat stores what visitors type (message text, the page they were on, an optional name, phone or email) in the conversations of this system, tied to their anonymous browser id and,
once they identify themselves, to their customer profile. Mention it in your privacy policy, and delete a customer's data through the normal customer deletion process.

## Linking a thread to an existing customer

A thread known only by a platform id can be merged into a customer we already have (Inbox > thread > **Link to customer**, roles admin, manager, support). Search by name, phone or email.
It uses the manual merge (`merge_customers`): identities, conversations, orders and events move to the chosen customer and the merge is recorded. Merging an automatically created profile needs no second step;
a profile that already has a phone, email or orders is refused with a confirmation prompt, so one click cannot fold two real people together. Every link is written to the audit log.
