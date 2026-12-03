# 0029. Domain events and notification delivery

- Status: Accepted
- Date: 2026-12-04
- Builds on: [0013](0013-english-only-code.md) (notifications store a key and params),
  [0024](0024-match-lifecycle.md), [0026](0026-deposit-commitment-art-328.md) (deposits, sweeper).

## Context

Things happen in several domains (a match is accepted, a deposit is paid, a venue may have
closed), and people need to hear about them on the right channel: in the app, by web push, by
Zalo (ZNS) or by email. Two failure modes matter most: a message lost because the process died
between "commit" and "send", and the same message sent twice because a job was retried. Channels
cost money (ZNS is billed per message) and have rate limits; players should not be woken at
night for anything that can wait.

## Decision

### One path: transactional outbox

A producer calls `publishEvent(tx, event)` **inside its own transaction**: one line per call site
(match accepted, deposit paid, match closed in `matches.ts`; status changed in venue truth's
`recomputeVenue`). The event row and its outbox row (an `AFTER INSERT` trigger) commit or roll back
with the business change, so there is no "changed but never announced" and no "announced but
rolled back". Events carry a contract-typed `code` and `params` (`DomainEventCode`,
`DomainEventParams` in `packages/contract/src/notifications.ts`), validated before the insert.
A `dedupe_key` (unique) makes a repeated publish a no-op.

Events carry ids, not display names. Club names are read when the event is dispatched, so a
renamed club is shown with its current name and the event stays free of copy (ADR 0013).

### Dispatcher (consumer) and idempotency

`dispatchOutbox` (worker, role `scm_notifier`) claims due outbox rows with
`FOR UPDATE SKIP LOCKED`, one event per transaction:

1. Resolve recipients from the rule for the code (`NOTIFICATION_RULES`, pure): the audience clubs'
   active members (all or admins), a club named in params (must be in the audience), one user
   (must be an active member), or the clubs following a venue. The actor is excluded where the
   rule says so.
2. Read preferences, quiet hours and reachability (email, phone, push subscription).
3. Plan (pure `planEvent`): one notification per recipient (key + params, category, an
   `event:<dedupe_key>` dedupe key) and one delivery per enabled and reachable external channel.
4. Insert notifications with `ON CONFLICT DO NOTHING` on `(club_id, recipient_id, dedupe_key)`;
   deliveries only for notifications actually inserted. A replayed event therefore adds nothing.
5. Schedule or cancel reminders (below) and delete the outbox row.

A failing event is retried with backoff and parked (`failed_at`) after 8 attempts, or at once
when its params no longer parse. It never blocks the events behind it.

### Delivery

`deliverDue` claims due deliveries with a lease (`status = 'sending'`, `lease_until`), sends
**outside** any transaction, and settles with an optimistic guard (same status and attempt
count), so a worker that lost its lease cannot overwrite the winner. Every attempt is a row in
`notification_delivery_attempts` (append-only). Outcomes:

- sent; retry with equal-jitter exponential backoff (per channel policy, Retry-After honoured up
  to the cap); failed permanently (`invalid_address`, `subscription_gone`, `rejected`,
  `template_not_configured`, `channel_not_configured`, `no_address`), after the last attempt
  (`retries_exhausted`), or when the next try would land after the message's expiry (`expired`).
- A provider call that throws is `unknown` (retryable); one that hangs is `timeout`.
- Rate limits: fixed one-minute windows per channel (`notification_rate_windows`); a delivery
  over the limit is pushed to the next window without spending an attempt.
- Digest: two or more due, digestible, pending deliveries for the same recipient, channel and
  club are sent as one `digest` message (count + category, or `mixed`); the others become
  `digested` and point at the lead.

### Preferences, quiet hours, time-critical messages

Per user: on/off per category x external channel (in-app is always on), quiet hours (default
22:00-07:00 in Asia/Ho_Chi_Minh, a fixed UTC+7 offset: Vietnam has no DST; start inclusive, end
exclusive, windows may wrap midnight) and digest on/off. Defaults: matches, payments and reminders
by push and Zalo; venues and club news by push; email off. Quiet hours **defer** a delivery to the
end of the window, they never drop it. Time-critical messages ignore quiet hours: deposit due in
2 h, match starting in 3 h, and a cancellation 12 h or less before kick-off. Updates use optimistic
concurrency (`version`; 409 `preferences_version_conflict`).

### Reminders

Reminders are rows (`scheduled_reminders`), created and cancelled by events: `match.accepted`
schedules "deposit due in 2 h" (per payer club), "starts in 3 h" and "confirm the result" (1 h after
the end); deposit paid, cancelled, expired and result confirmed cancel them. The worker gives each
reminder a delayed pg-boss job (`startAfter`, `singletonKey` = reminder id). Firing locks the row
and publishes a new event through the same outbox (dedupe `reminder:<id>`); a cancelled reminder
is a no-op and a late one (after its due time) is marked `skipped`. A sweep every 5 minutes fires
reminders whose job was lost and re-arms upcoming ones. Correctness never depends on pg-boss: jobs
only say "look now".

### Channels

`NotificationChannel` (`send(message) -> ChannelResult`) with a fake for tests and three adapters:
web push (VAPID, `web-push` for encryption, our `fetch` for transport; 404/410 removes the
subscription), Zalo ZNS (approved template per message key from `ZALO_ZNS_TEMPLATES`; phone
normalised to 84xxxxxxxxx; provider error codes mapped to retry or permanent) and email
(Postmark templates `scm-<messageKey>`, owner's choice). An adapter without its keys answers
`channel_not_configured` (permanent) and the worker logs only booleans and counts.

### Roles and access

- `scm_app` may INSERT events whose audience includes its current club (RLS `WITH CHECK`) and
  outbox rows; it cannot read, update or delete them. `scm_venue_writer` may insert venue events
  with an empty audience.
- `scm_notifier` (worker only, `withNotifier`): reads events, owns the outbox, writes
  notifications, deliveries, attempts (SELECT + INSERT only), reminders and rate windows; reads
  only `users(id, email, phone_number)` and `clubs(id, name)`.
- Preferences, settings and push subscriptions are user-owned: RLS on `app.user_id`.
- `venue_follows` is club-owned (RLS on `club_id`, admin-only writes).
- Nobody may UPDATE or DELETE `domain_events`.

### API

`GET /v1/clubs/{clubId}/notifications` (keyset pages, unread count), `POST .../{id}/read`,
`POST .../read-all`, `GET|PUT /v1/me/notification-preferences`,
`POST|DELETE /v1/me/push-subscriptions[/{id}]` (register is idempotent: 201 then 200),
`GET /v1/push/vapid-public-key` and club venue follows (`GET|PUT|DELETE
/v1/clubs/{clubId}/venue-follows[/{venueId}]`).

## Data model

| Table | Owner | Kind | Key / cardinality | Growth |
| --- | --- | --- | --- | --- |
| `domain_events` | global (audience club ids) | append-only fact | UUIDv7 id; unique `dedupe_key`; one per business change | ~10 per match, 1 per venue status change |
| `outbox_pending` | worker | queue (transient) | PK `(consumer, event_id)`; 0..1 per event and consumer | near zero at rest |
| `notifications` (existing, extended) | club | projection (inbox) | unique `(club_id, recipient_id, dedupe_key)`; events x recipients | ~30 per match (two squads) |
| `notification_deliveries` | club (composite FK to notifications) | state | unique `(notification_id, channel)`; 0..3 per notification | <= notifications x 3 |
| `notification_delivery_attempts` | worker | append-only fact | unique `(delivery_id, attempt)`; 1..6 per delivery | ~1.1 x deliveries |
| `scheduled_reminders` | worker | state | unique `dedupe_key`; 2-3 per accepted match | small |
| `notification_rate_windows` | worker | counter | PK `(channel, window_start)` | 3 rows per minute in use |
| `notification_preferences` | user | state | PK `(user_id, category, channel)`; only rows that differ from defaults | <= 15 per user |
| `notification_settings` | user | state | PK `user_id`; version for optimistic concurrency | 1 per user who saved |
| `push_subscriptions` | user | state | unique `(user_id, endpoint)`; 0..n per user (one per browser) | a few per user |
| `venue_follows` | club | state | PK `(club_id, venue_id)` | tens per club |

Enum-like columns are `text` with CHECK constraints generated from the contract's Zod enums; a
parity test reads the constraints from the migrated database. Timestamps are `timestamptz`
(UTC); local reasoning happens in code. JSONB only for event and message params (open-ended).

**Hot paths and their indexes:**

- Outbox drain: `outbox_pending_due_idx (consumer, available_at, event_id) WHERE failed_at IS NULL`.
- Due deliveries: `notification_deliveries_due_idx (next_attempt_at) WHERE status = 'pending'`;
  expired leases: `..._lease_idx (lease_until) WHERE status = 'sending'`; digest grouping:
  `..._digest_idx (recipient_id, channel, club_id) WHERE status = 'pending' AND digestible`.
- Inbox: existing `notifications_recipient_idx (club_id, recipient_id, created_at)`, keyset on
  `(created_at, id)`.
- Reminders: `scheduled_reminders_due_idx (fire_at)` and `..._subject_idx (subject_id)`, both
  `WHERE status = 'scheduled'`.
- Venue followers: `venue_follows_venue_idx (venue_id)`; push targets:
  `push_subscriptions_endpoint_idx (endpoint, created_at)` (latest owner of a shared endpoint).

**Retention and partitioning (not yet automated):** `domain_events` and
`notification_delivery_attempts` grow without bound; both are time-ordered (UUIDv7 ids,
`started_at`) and are candidates for monthly range partitions once they pass ~10M rows, with
events kept 13 months and attempts 90 days. Delivered and failed deliveries older than 90 days can
be deleted; notifications are kept as the inbox. Rate windows older than a day can be deleted.

**Migrations:** 0019 (tables, additive columns on `notifications`) and 0020 (role, grants, RLS,
trigger). Forward-only and additive. On a large production `notifications` table, the new unique
indexes should be built with `CREATE INDEX CONCURRENTLY` (and the constraint attached with
`USING INDEX`) outside the migration transaction.

## Consequences

- One reliable path for every domain: publishing is one line, and correctness (no loss, no
  duplicates) comes from the database, not from the queue.
- Producers depend on the publisher only; the notifications module never imports matches or
  venue code (it reads club and user columns through grants).
- Real Zalo and email sending needs owner action: an approved ZNS template per message key and a
  refreshing OA access token; a Postmark server with templates named `scm-<messageKey>`.
- The web app still renders message params as given: ISO dates would show raw, so the messages
  in this change avoid date placeholders (follow-up below).

## Follow-ups

- **Zalo OA token refresh:** `ZALO_ZNS_ACCESS_TOKEN` accepts a getter; a refresher (refresh token
  in a secret store) is needed before production.
- **Settlement obligations overdue** (ADR 0026's sweeper) are club-to-club; `obligation.overdue`
  here is member-level. Add a `match.obligation_overdue` code with debtor/creditor clubs and wire
  it in the sweeper.
- Web: format `*At` params as dates in `messageValues` (like `amount`), a service worker for push,
  and the preferences screen.
- Retention jobs and partitions (above), and an operator view of parked outbox rows
  (`outboxStats`).
- Gaps in existing tables: `notifications.type` is a Postgres enum (new tables use text + CHECK);
  `notifications.id` defaults to `gen_random_uuid()` (v4) while new rows from the dispatcher use
  UUIDv7; older notifications have no `category` (null, shown as "club").
