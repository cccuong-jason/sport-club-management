# 0030. Player notification channels: web push first, SMS for critical messages and codes

- Status: Accepted
- Date: 2026-12-04, addendum 2026-12-26 (which number may receive a claim code)
- Amends: [0029](0029-domain-events-and-notification-delivery.md) (channels, routing),
  [0028](0028-remote-venue-verification.md) (owner-claim codes go by SMS).
- Builds on: [0013](0013-english-only-code.md) (keys and params, no copy in code).

## Context

ADR 0029 delivered notifications in-app, by web push, by Zalo ZNS and by email. On 2026-12-04
the owner decided that **Zalo is not used to reach players**. Without it, players are reached by:

- **Web push** (VAPID), as the primary channel; the in-app inbox is always written;
- **SMS**, only for critical messages, which cost money per message;
- **Email**, optional (off by default).

The critical messages are the owner-claim code, "deposit due soon", "match starts soon" and
"match cancelled". SMS goes out at once when the player has no push channel, and as a fallback
when a critical push was not delivered or not acknowledged in time.

Zalo ZNS stays as a disabled option for later. It still serves venue inquiries (ADR 0028), which
are messages to venue owners, not to players.

## Decision

### Routing policy (pure, `notifications/domain/channel-policy.ts`)

Every message key a rule produces has a policy (a test keeps the table complete):

| Key | Criticality | Primary (in order) | SMS |
| --- | --- | --- | --- |
| `matchCancelled` | critical | web push, email | fallback after 10 min if unacknowledged |
| `matchDepositDueSoon` | critical | web push, email | fallback after 15 min if unacknowledged |
| `matchStartingSoon`, `matchStartingSoonUnanswered` ([0056](0056-match-attendance-and-organiser-note.md)) | critical | web push, email | fallback after 10 min if unacknowledged |
| `matchExpired`, `matchResultConfirmed`, `venueStatusChanged`, `digest` | low | web push, email | never |
| every other key (and unknown, older keys) | normal | web push, email | never |

`routeDeliveries` turns a policy, the recipient's preferences, their reachable channels
(push subscription, Vietnamese mobile number, email) and the earliest send time into deliveries:

- **Primaries** go out at the earliest time, held to the end of quiet hours unless the
  message is time-critical (ADR 0029's rule: deadline reminders, and a cancellation within
  12 h of kick-off).
- **SMS** goes out only when all of these hold:
  - the key is critical;
  - the category is in the SMS matrix (`matches`, `reminders`);
  - the user has SMS on (the default for those two categories);
  - the user has a mobile number.
- **SMS timing:**
  - Next to a primary that can acknowledge (web push only), SMS is a **fallback**: due
    `afterMs` after the primary, also held by quiet hours, and stored with
    `fallback_when = 'unacknowledged'`.
  - Without one, SMS goes out **at once**, next to the primaries.
- Nothing is scheduled at or after the notification's expiry.

When a fallback is due, the worker cancels it if it is no longer needed, using
`fallbackDecision`. A fallback is cancelled when:

- the notification was read in the app, or
- the service worker sent a push receipt (`POST .../notifications/{id}/receipt`, which sets
  `notifications.acknowledged_at`), or
- for `undelivered` fallbacks (supported, unused by the table), a primary delivery was sent.

The cancel reasons are `acknowledged` and `primary_delivered`. A cancelled fallback costs nothing
and uses no budget.

### SMS cost guards

There are two caps per local day (Asia/Ho_Chi_Minh). They are enforced atomically in
`sms_daily_usage` by conditional upserts inside a savepoint, so many workers can never overspend:

| Cap | Default | Env | Applies to |
| --- | --- | --- | --- |
| per user | 4 / day | `SMS_PER_USER_PER_DAY` | notification SMS |
| platform | 300 / day | `SMS_DAILY_BUDGET` | notification SMS and claim codes |

- The platform cap is checked first. A refused SMS fails permanently with `sms_budget_exhausted`
  or `sms_user_cap`, and the provider is never called.
- Every attempt that reaches the provider uses a unit, because a failed send may still be billed.
  An attempt whose transaction rolls back gives its unit back.
- A cap of 0 turns SMS off.
- At the default budget and the public price below, the worst case is about 156,000 VND a day.

### SMS provider: eSMS.vn (brandname, customer-care type)

`SmsProvider` is an interface with `send` and `parseReports`. It has a fake for tests and local
runs, and one real adapter, `esmsProvider`.

**Why eSMS.vn:**

- public API documentation in English and Vietnamese, with a full error-code table;
- a **sandbox** (accepted and reported like a real send, never delivered or charged);
- an idempotency key: `RequestId`, de-duplicated for 24 h, code 124;
- a per-request `CallbackUrl` for delivery reports;
- a public price list.

The alternative compared was **SpeedSMS**. It prices per carrier (about 450/590/790 VND including
VAT) plus a 200,000 VND setup fee and 200,000 VND a month, and its API documentation is thinner
(no request-id de-duplication was documented).

**Sending.** The adapter sends to
`POST https://rest.esms.vn/MainService.svc/json/SendMultipleMessage_V4_post_json/` with:

- the customer-care type (`SmsType 2`) and plain text (`IsUnicode 0`);
- the number in national form (`0xxxxxxxxx`);
- our id as `RequestId`: the delivery id for notifications, the SMS id for codes.

A retry after a lost answer is therefore recognised by eSMS as the same message (124/199 →
success without a new id), not sent twice.

**Result handling.** Result codes map to failures:

| Codes | Failure | Retried? |
| --- | --- | --- |
| 101, 102, 104, 118, 140, 143, 177 | `not_configured` | no (permanent) |
| 103 | `insufficient_balance` | yes: a top-up fixes it |
| 108 | `invalid_number` | no |
| 146 | `template_not_registered` | no |
| 201 and unknown codes | `rejected` | no, never blindly |
| HTTP 429 | `rate_limited` | yes |
| HTTP 5xx, network errors | `unavailable` | yes |
| aborts | `timeout` | yes |

The adapter is not configured until all three of `ESMS_API_KEY`, `ESMS_SECRET_KEY` and
`ESMS_BRANDNAME` are set. Until then every send answers `not_configured`, and
`channel_not_configured` in the worker. Credentials travel in the JSON body (the provider's
design) and are never logged or described.

**Pricing** (public, read 2026-12-04): 520 VND per customer-care SMS. eSMS marks it as
fluctuating, so check `https://esms.vn/chinh-sach-gia` before going live.

**Phone numbers.** Numbers are E.164 Vietnamese mobiles (`+84` followed by 3/5/7/8/9 and eight
digits). The crawler's phone normalizer moved to `@scm/contract` (the crawler re-exports it), so
core and the crawler share one rule. Landlines get no SMS: `invalid_address` or `not_mobile`.

**Sources** (read 2026-12-04):

- [Send OTP / customer-care message](https://developers.esms.vn/en/esms-api/send-sms-api/send-otp-customer-care-message.md)
- [Error codes](https://developers.esms.vn/esms-api/bang-ma-loi.md)
- [Callback URL](https://developers.esms.vn/esms-api/callback-url.md)
- [Sandbox](https://developers.esms.vn/esms-api/moi-truong-test-sandbox.md)
- [Template registration](https://developers.esms.vn/esms-api/ham-truy-xuat-va-dang-ky/ham-dang-ky-template-sms.md)
- [Brandname FAQ](https://helpcenter.esms.vn/cau-hoi-thuong-gap/sms-brandname.md)
- [eSMS price list](https://esms.vn/chinh-sach-gia)
- SpeedSMS: [brandname service](https://speedsms.vn/sms-brandname-service/),
  [prices](https://speedsms.vn/bang-gia-dich-vu-tin-nhan-thuong-hieu-cskh/),
  [API](https://speedsms.vn/sms-api-service/)

### SMS text and templates

- **Plain GSM-7 text.** A Unicode SMS holds 70 characters instead of 160 and costs more
  segments. Text is Vietnamese without accents: `toSmsText` folds accents and the D with
  stroke, maps brackets to parentheses, and drops characters outside the GSM-7 basic set
  (including the two-septet extension characters).
- **Template file.** Templates live in `packages/core/config/sms-templates.vi.json`, a
  message-template config file (ADR 0013 allows Vietnamese there). Each template has a key (the
  message key), its text, and a maximum length per param.
- **Load-time checks.** `parseSmsTemplates` validates the set when it loads:
  - the maximum length is at most one segment;
  - every placeholder has a positive maximum, and no param is unused;
  - the literal text is GSM-7 safe.
- **Rendering.** Params are folded and clipped to their maximum. Params ending in `At` are shown
  as local `HH:mm dd/MM`.
- **Length tests.** A test renders every template with every param at its maximum and requires
  one segment. Another test renders every template from what the rules actually produce, so a
  renamed param fails CI instead of failing a critical SMS.
- **Registered wording.** Carriers require customer-care templates to be registered: register
  the exact text, and add a new key version instead of editing a registered text.

### Delivery reports webhook

`GET /v1/webhooks/sms/{provider}?token=...` (eSMS sends `SMSID`, `SendStatus`, `SendSuccess`,
`SendFailed` as query params).

- **Token check.** The shared token is at least 32 characters (`SMS_WEBHOOK_TOKEN`) and is
  compared in constant time; a missing or wrong token is `401 webhook_unauthorized`. The callback
  URL with the token is only built for an `https` base URL (`SMS_CALLBACK_BASE_URL`).
- **Other problem codes:**
  - no provider or no token configured: `503 sms_not_configured`;
  - a provider other than the configured one: `404`;
  - not a report: `400 webhook_malformed`.
- **Idempotent.** A report is stored once per (provider, message id, provider status), so a
  provider retry is counted as a duplicate and changes nothing.
- **Status moves.** A message moves from `accepted` to `delivered` or `failed` once; the first
  final word wins, and later reports are kept for operators. Reports for unknown ids are stored
  as unmatched and still answered 200, so the provider stops retrying.
- **Transaction role.** The webhook runs as the new role `scm_sms_reporter`.
- eSMS documents no signature for callbacks. Its documented source addresses (103.29.26.39,
  103.29.26.80, 103.29.27.39) can be allow-listed at the edge as a second check.

### Owner-claim codes by SMS

`requestClaim` now takes an `OtpSender` instead of the Zalo `VenueMessenger`. The `channel`
input accepts `sms` only (default `sms`; `zalo` is now 400).

- **Destination.** _Changed by the addendum below: not any listed number._ The code goes to the
  venue's listed **mobile** number; a venue with only a
  landline is `no_contact_for_channel`.
- **Sending.** The sender renders `VenueClaim.codeMessage.v1`, reserves a platform budget unit,
  sends, and records the SMS (purpose `otp`, claim id, masked destination, never the code). It
  runs inside the claim's transaction: a failure rolls back the claim, the budget unit and the
  record together.
- **Unchanged.** Hashed codes, expiry, attempt limits and the resend cooldown stay as in
  ADR 0028.
- **Venue inquiries** still use the Zalo `VenueMessenger`.

### Web push hardening

- **Lifecycle.** Subscriptions answering 404/410, or with broken keys, are deleted (worker and
  test push). When an endpoint moves to another user, the stale registration is deleted before
  sending, so a shared browser never shows one user's message to another.
- **Payload.** The payload (`WebPushPayload` in the contract) is capped at 3,800 bytes, under the
  4,096-byte record limit with encryption overhead. An oversized payload is sent minimal
  (no params; the service worker reads the inbox), or not at all (`payload_too_large`,
  permanent). A push service's 413 is treated the same way.
- **Urgency and TTL** follow criticality: critical `high` with at most 4 h, normal `normal` with
  24 h, low `low` with 3 days. Time-critical messages are always `high`, and the TTL never
  outlives the message's expiry.
- **De-duplication.** `Topic` is the notification id (32 hex characters), so a resend after a
  retry or lease recovery replaces the queued copy on a device instead of adding a second one.
  The payload's `tag` lets the service worker collapse duplicates on screen. Critical payloads
  carry `receipt: true`, which tells the service worker to post the receipt.
- **Test notification.** `POST /v1/me/push-subscriptions/test` sends `pushTest` to each of the
  caller's browsers now, with a 5-minute TTL and outside the queue and inbox. It reports
  `{devices, delivered, removed}` and removes gone subscriptions. Problem codes:
  - `409 no_push_subscription`;
  - `429` (5 per user per 10 min);
  - `503 channel_not_configured` without VAPID keys.

### Zalo removed as a player channel

- **Code.** The player ZNS adapter (`channels/zalo-zns.ts`) and its env wiring are deleted.
  `NotificationChannelKind` is now `in_app | web_push | sms | email`.
- **Preferences.** The SMS column applies only to `matches` and `reminders`
  (`isPreferencePair`): 12 pairs instead of 15.
- **History.** `zalo` stays valid in the deliveries table (`StoredDeliveryChannel`) so history
  rows keep their meaning; nothing sends them.
- **Migration 0021:**
  - deletes stored Zalo preferences and rate windows;
  - cancels pending Zalo deliveries with `channel_not_configured`.
- **Bringing Zalo back later** for players means a new adapter behind `NotificationChannel`, a
  policy entry per key, and a migration that widens the CHECKs.

## Data model

| Table | Owner | Kind | Key / cardinality | Growth |
| --- | --- | --- | --- | --- |
| `sms_messages` | platform (roles below) | append-only fact + status | UUIDv7 id (= delivery id for notifications); unique `(provider, provider_message_id)`; 0..1 per SMS delivery, 1 per claim code sent | <= daily budget (300 a day by default) |
| `sms_delivery_reports` | platform | append-only fact | unique `(provider, provider_message_id, provider_status)`; 1..3 per SMS | ~2 per SMS |
| `sms_daily_usage` | platform | counter | PK `(local_day, scope)`, scope `global` or a user id | 1 + users who got an SMS, per day |
| `notifications.acknowledged_at` | club | column | set once (coalesce) by a push receipt | - |
| `notification_deliveries.fallback_when` | club | column | `unacknowledged` / `undelivered` / null; CHECK | - |

- **Constraints and columns:**
  - Enum-like columns are text with CHECKs generated from the contract
    (`SmsPurpose`, `SmsProviderId`, `SmsStatus`, `SmsReportStatus`, `FALLBACK_WHEN`).
  - `segments` is 1..10.
  - At most one of `delivery_id` / `claim_id` is set.
  - `status_at` is null exactly while `status = 'accepted'`.
  - Destinations are stored masked, and message text is never stored, because a claim code is
    secret.
- **Indexes.** The provider id lookup is the unique index; `sms_messages_local_day_idx` serves
  daily operator queries.
- **Grants and RLS** (forced; migration 0022):

  | Role | sms_messages | sms_daily_usage | sms_delivery_reports |
  | --- | --- | --- | --- |
  | `scm_app` (web) | none | none | none |
  | `scm_notifier`, `scm_venue_writer` | insert, `accepted` only | select / insert / update, never negative | none |
  | `scm_sms_reporter` | select id, provider, provider id and status; update status columns, from `accepted` to a final status only | none | select, insert |

  Nobody deletes SMS rows. An integration test checks each of these.
- **Migrations** 0021 (expand plus the Zalo clean-up) and 0022 (role and RLS) are additive and
  forward-only. The drift and parity tests cover the new tables and CHECKs.

## Consequences

- **What players get.**
  - Most players get push only, and SMS cost stays bounded by two caps.
  - Players without push still get critical messages, as long as they gave a mobile number.
  - Quiet hours hold SMS too, except for time-critical messages.
- **Budget accounting.**
  - A failed provider attempt uses budget (it may be billed).
  - A retried delivery uses a unit per attempt, even when eSMS de-duplicates it. This is
    conservative.
- **Receipts.** The service worker must post the receipt for critical payloads
  (`receipt: true`); until the web app does, every critical push gets its SMS fallback.
  Reading the notification in the app also cancels it.
- **Claim codes** depend on SMS keys and a registered template; without keys, claims answer
  `503 messenger_not_configured`.

## Owner actions

1. **eSMS account.**
   - Create the account and top up.
   - Set `ESMS_API_KEY`, `ESMS_SECRET_KEY` and `ESMS_SANDBOX=true` for the first runs.
   - Allow-list the API and worker egress IPs if the account requires it (code 140).
2. **Brandname.** Register a customer-care brandname of at most 11 characters with each carrier
   (5-7 working days; business documents needed), then set `ESMS_BRANDNAME`.
3. **Templates.** Register the four templates of `config/sms-templates.vi.json` exactly as
   written.
4. **Delivery reports.**
   - Set `SMS_WEBHOOK_TOKEN` (at least 32 random characters) and `SMS_CALLBACK_BASE_URL` (the
     API's public https URL).
   - Optionally allow-list eSMS's callback IPs at the edge.
   - Grant `scm_sms_reporter` to the API's login role.
5. **Budget.** Set `SMS_PER_USER_PER_DAY` and `SMS_DAILY_BUDGET`.
6. **Web push.** The API needs `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` too (the test push), not
   only the worker.

## Open questions

- **Fallback delays and caps** (10/15 min; 4 a user, 300 a platform per day): starting values,
  config only.
- **Should "deposit due soon" bypass quiet hours?** It is time-critical today, as in ADR 0029.
- **Email for critical messages:** it is primary when the user turns it on, but it does not
  acknowledge, so SMS is not skipped because of it.
- **Collecting mobile numbers** in onboarding, and verifying them (an SMS code to the user's own
  number), is not built: SMS uses the profile's number as entered.

## Addendum (2026-12-26): a claim code goes only to an independently sourced number

A claim code decides who owns a venue, so its destination needs a stricter rule than the number
shown to players. The listed phone is a computed fact: any source can move it, signed-in users
included.

- **Rule.** A code goes only to a mobile number stated by a source the claimant cannot write. The
  source kinds are an allow-list, `CLAIM_CONTACT_SOURCES` in `venue-verification/domain/claims.ts`.
  Any other kind is refused, a kind added later too.
- **Allowed today: `google_places`.** Google reviews changes to a listing. Not allowed:

  | Kinds | Why |
  | --- | --- |
  | `player_report`, `player_checkin`, `owner` | Written by users |
  | `osm`, `web_page`, `facebook_page`, `tiktok` | Anyone can edit or publish one |
  | `directory_site` | Some directories list what visitors submit; the kind does not say which |
  | `operator_inquiry`, `zalo_inquiry`, `operator` | An answer may come from the number that was asked, and the observation does not record who first named it |
  | `geocoder`, `llm_assessment` | Derived from other sources |

- **Which number.** `claimContact` scores the allowed observations alone, with venue truth's own
  scoring, so a source counts with its newest statement. Merged venues count; sources on probation
  (ADR 0048) do not. The number may differ from the listed one: other sources can neither supply
  the destination nor block it.
- **Every step.** A resend picks the number again. Entering a code checks that the number it went
  to is still the claim number, in normalised form; otherwise the answer is `claim_code_expired`,
  without using an attempt, and a new request goes to the current number. This also voids codes
  that were pending when the rule was introduced.
- **No such number:** `no_contact_for_channel`, as for a venue without a mobile.
- **Inquiries are unchanged.** They ask whichever number is listed, to find out whether it reaches
  the venue. Their answers give no ownership.

**Consequences.** A venue without a mobile on Google Places cannot be claimed: there is no second
way (operators only decide between claims whose code was right). Claims verified earlier are not
re-examined.

**Open for the owner:** a way to claim with an operator's check of documents, and whether single
directories can be trusted (that needs a per-source flag, not a kind).
