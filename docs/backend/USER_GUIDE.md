# Mendeez Engage: guide for the marketing team

This explains how the system behaves behind the dashboard, so you know what will happen before you press Send. No technical knowledge needed.

## 0. Signing in

1. Open the Mendeez Engage address your admin gave you (for example `https://engage.mendeez.com`). You land on the sign-in page.
2. Enter your work email and password and press Sign in. Your admin creates your account and chooses your role; there is no public sign-up.
3. After five wrong attempts the account is locked for five minutes. Your session lasts 8 hours; after that you sign in again. Use the sign-out button in the menu when you finish, especially on a shared computer.
4. You land on the page that suits your role (support agents go to the Inbox, viewers to the Dashboard report, everyone else to the home page). The menu only shows the sections your role can open; if you type the address of a page you are not allowed to see, you are sent back to your home page.
5. Forgot your password? Ask an admin to reset it. Never share a login: the Activity log records who did what, by name.

## 1. Customers

Every person is one profile, identified by **mobile number first, then email, then Shopify id**. Numbers are cleaned automatically (`0300-1234567`, `+92 300 1234567` and `923001234567` are the same person).

* Someone browsing without logging in is an anonymous visitor. When they enter an email or phone (pop-up, checkout, form), their earlier browsing is attached to their profile.
* If a phone and an email belong to two different existing profiles, the system does **not** merge them. It adds a suggestion under Customers -> Merge suggestions for a person to review.
* Calculated fields (total orders, total spent, last order date, RFM score, lifecycle stage, VIP) refresh every night. They are read-only.

## 2. Consent: who can be messaged

* **Marketing** messages go only to people who opted in on that channel (WhatsApp, SMS, email and push are separate). The source and time of every opt-in are stored.
* **Order updates** (confirmation, shipped, delivered, COD confirmation) are service messages and do not need marketing consent.
* Replying STOP (WhatsApp or SMS), clicking unsubscribe, or a spam complaint opts the person out immediately. Hard-bounced emails and invalid numbers are blocked automatically.
* Imported lists need a declared consent and source. Contacts without opt-in can be imported but will not receive marketing.

## 3. Segments

A segment is a set of rules joined by AND / OR, for example "bought a Kurta in the last 90 days AND city is Lahore AND NOT bought in the last 14 days". Rule types: did / did not do an event, customer attribute, bought a product/category/collection, engaged with a campaign, member of another segment, date conditions.

* The builder shows a live count and a sample while you edit. Saved segments refresh every 15 minutes; the count history is kept for the trend chart.
* Prebuilt segments are ready to use: Champions, Loyal, At risk, Lost, New customers, VIP, Cart abandoners, COD customers, Outlet buyers.
* **Find buyers** (on a product or collection) lists the people most likely to buy it from their purchase history, recent browsing and a prediction score, and can turn the list into a segment.

## 4. Campaigns

Steps: Audience, Channel and content, Schedule, Review, Send.

* **Channels:** WhatsApp (approved templates), SMS (sender MENDEEZ), email, push, pop-up. A campaign can have fallback rules, for example WhatsApp then SMS if the number is not on WhatsApp or delivery fails.
* **Content tools:** merge tags (`{{first_name}}`, `{{last_order_total}}`), product blocks (best sellers, new arrivals, recently viewed, recommended), a discount code per customer with its own expiry, and short tracked links.
* **SMS:** 160 characters per part, 70 for Urdu. The builder shows the number of parts and the cost. "Reply STOP to opt out" is added automatically.
* **WhatsApp:** only approved templates can start a conversation. Use "Check template" before submitting to Meta; approval usually takes minutes to a day. Free text works only within 24 hours of the customer's last message.
* **Schedule:** send now, at a set time, or repeating (daily/weekly/monthly). Large sends are spread over time on purpose (see "Email speed" below). Messages that would land in quiet hours are held until the morning, not dropped.
* **Approval:** executives prepare drafts; a manager or admin approves and publishes.
* **Test send:** goes to the numbers/addresses you type, marked as a test, and ignores consent and caps so you can always preview.
* **A/B test:** up to 4 variants on a share of the audience. After the test period the system sends the winner (by clicks or by revenue) to everyone else and tells you how confident the result is. If it is a tie, it uses variant A and says so.

### Rules that protect customers (apply to every marketing send)

| Rule | Default | Notes |
|---|---|---|
| Frequency cap | 1 marketing message per customer per day, 3 per week | Across all channels and campaigns; order updates are exempt. Change in Settings. |
| Quiet hours | 10 pm to 9 am Pakistan time | Held until 9 am. Order updates are exempt. |
| Smart Send | Skip customers who just received a message (optional per campaign) | Saves sends and goodwill. |
| Suppression list | Always | Permanent. A person on it can never be messaged by marketing. |
| WhatsApp number check | Always | Numbers known not to be on WhatsApp are skipped (or fall back to SMS). |

In the campaign report, "Not sent" shows how many were skipped and the reason for each (no consent, cap reached, suppressed, quiet hours, invalid number).

## 5. Journeys (automations)

A journey starts from a trigger and runs steps automatically. Triggers include: signed up, abandoned cart, browse abandonment, placed order, order confirmed / shipped / delivered / delivery failed, return received, price drop, back in stock, birthday, first purchase anniversary, win-back (no order for N days), and any custom event.

* **Steps:** send (any channel), wait (for a time, until a time of day, or until an event), if/else, wait for a reply or click, add/remove from a segment, update a field, notify the team, webhook, exit.
* **Entry and exit rules:** choose whether a customer can enter again (and after how many days), and which events remove them (for example "placed order" ends the abandoned-cart journey).
* **Editing safely:** publishing creates a new version. People already inside finish on the version they started with; new people use the new one. Use **Validate** before publishing: it finds dead ends, missing templates and loops.
* Per-step statistics (entered, sent, delivered, clicked, converted) are on the journey page.
* Order-update journeys (shipped, delivered, ...) are driven by the OMS: when the order stage changes in the OMS the message goes out within 2 minutes.

## 6. COD order confirmation

For every Cash on Delivery order:

1. Within about a minute of the order, a WhatsApp message goes out with three buttons: **Confirm**, **Cancel**, **Change address**.
2. The button the customer taps is written to the order in the OMS as a tag (`Customer confirmed`, `Customer cancelled`, `Address change requested`) plus a time-stamped note, so the team sees it in the Pending Orders list.
3. No answer after 4 hours: one reminder (by SMS with a confirm link if the WhatsApp was not delivered).
4. No answer after 24 hours: tagged `Unconfirmed` for the team to call.
5. Customers with 2 or more refused/returned COD orders are tagged `High COD Risk` so the team can call before dispatch (an optional prepaid-discount nudge can be enabled in Settings).
6. Prepaid orders are never asked. If a team member already acted on the order in the OMS (approved, cancelled, ...), the automation stops so it never contradicts the team.

If a customer answers twice, the latest answer wins (unless the team already acted). The COD report shows the confirmation rate, average time to confirm, cancellations and unconfirmed orders, by city and by day.

## 7. Email speed and deliverability (warm-up)

A new sending address must build trust with Gmail and others, or emails land in spam. Engage does this automatically:

* It sends at a safe speed per minute (starting at 50, rising to 2,000 as volume grows) and queues the rest, so a big campaign may take hours. The Schedule step shows the current stage and the time estimate, for example "up to 200 emails a minute; 40,000 more emails until 300 a minute".
* If bounces or spam complaints rise, it slows down or pauses on its own and alerts the team. Do not try to work around this; fix the list instead (remove old, unengaged addresses).
* Bounced and complaining addresses are suppressed automatically.

## 8. Pop-ups and forms

Create in the Pop-ups section: sign-up form, discount offer, exit intent, or announcement. Choose who sees it (segment, new vs returning, page, device, UTM), when (after N seconds, scroll depth, exit intent, page view count) and how often. Submitting the sign-up form identifies the visitor and records consent with the exact source. Stats (viewed, clicked, converted, revenue) are in Pop-up reports.

## 9. Uploading customers

Managers and admins: Customers -> Import: choose a CSV (up to 50,000 rows), map the columns, pick consent and source, then **Preview**. The preview says how many are new, how many already exist, and which rows are invalid (bad number, bad email). Import, then download the error file for the rows that failed.

## 10. Reports

* **Dashboard:** messages sent, delivered, read, clicked, revenue attributed, opt-in growth; daily, weekly, monthly.
* **Attribution:** an order is credited to the last campaign or journey the customer **clicked within 7 days**, or **viewed within 1 day** if there was no click. One order is credited once. You can change the windows per campaign.
* **Campaign and journey reports:** funnel, per-step, per-variant, and the reasons messages were not sent.
* **Customers:** RFM and lifecycle (new, active, at risk, lost) counts, opt-in counts by channel, bestsellers / new arrivals / trending products.
* Everything exports to CSV.

## 11. Roles

Every person has exactly one of five roles. Your admin assigns it.

| Role | Sections it can open | Can do | Cannot do |
|---|---|---|---|
| **Admin** | Everything, including Settings | Everything: channel and API setup, users and roles, API keys, data export and deletion, publish and approve campaigns and journeys, imports | Nothing is blocked |
| **Manager** (marketing manager) | Reports, Audience, Campaigns, Journeys, Templates, Inbox, Events | Create, approve, publish and send campaigns and journeys; segments; templates; imports; suppression; use the shared inbox; view customer profiles | Settings, users, API keys, data export/deletion |
| **Executive** (marketing executive) | Reports, Audience, Campaigns, Journeys, Templates, Events | Build drafts of campaigns and journeys, segments and templates; view profiles and reports. Drafts go to a manager or admin for approval | Publish or send, approve, import customer lists, Inbox, Settings, export |
| **Support** (support agent) | Inbox and customer profiles | Answer WhatsApp conversations in the shared inbox, view customer profiles | Send to segments, see reports, edit campaigns, Settings |
| **Viewer** | Reports | Read-only reports | Everything else |

Typical flow: an executive prepares a campaign, a manager reviews and publishes it, an admin looks after settings and users.

Every important change (publish, delete, export, role change, AI-created draft) is recorded in the Activity log with who and when. Ask your admin to turn on two-factor sign-in where it is available.

## 12. Privacy requests

A customer who asks for their data or deletion: an admin uses Customers -> Export or Delete. Deletion also keeps their number/email on the suppression list so they are never re-imported and messaged by mistake. Shopify's own data-request webhooks are handled automatically and logged.

## 13. When something looks wrong

| Symptom | Likely cause |
|---|---|
| A campaign sent to fewer people than the segment | Not opted in on that channel, suppressed, daily cap reached, invalid number. See the "Not sent" breakdown. |
| Messages not going out at night | Quiet hours; they send at 9 am. |
| Email campaign slow | Warm-up speed limit; see the Schedule panel. |
| A WhatsApp template is rejected | Open the template; Meta's reason is shown. Fix and resubmit. |
| COD message did not go out | Order is prepaid, customer has no valid WhatsApp number (SMS link is used instead), or the team already acted in the OMS. |
| An alert says "SMS balance low" or "provider failing" | Top up with the aggregator / check the provider status; queued messages retry automatically and nothing is lost: if a provider is down, messages wait in the queue and are sent when it is back (up to six attempts over several hours, then marked failed with the reason). |
