# 0028. Remote venue verification: inquiries, owner claims, player reports

- Status: Accepted
- Date: 2026-12-04

## Context

Venue truth (ADR 0014) turns observations into facts with a decaying confidence and keeps a
verify queue of venues worth checking. Nobody works that queue yet. Visiting pitches does not
scale, but most venues answer a Zalo message or a phone call, owners want to correct their own
listing, and players notice when a pitch closes or a price changes. This ADR covers the
operations that turn those three channels into observations. It is core only: contract, core,
API and worker, with no UI.

## Decision

### Inquiries (operator to venue)

- An inquiry is one question to one venue on one channel: `zalo`, `sms` or `phone_call_log` (an
  operator's manual call). A messaged inquiry names a **versioned template** (`templateId` +
  `templateVersion`) and stores only message keys and params (`VenueInquiry.confirmDetails.v1`,
  `VenueInquiry.confirmStatus.v1`). It never stores rendered text (ADR 0013). A new wording is a
  new version, and inquiries keep the version they were sent with.
- Status: `draft -> sent -> replied | no_reply | wrong_number`, and `replied -> closed_confirmed |
  wrong_number`. `no_reply` can still become `replied` when a late answer arrives. The pure state
  machine is in `domain/inquiry-state.ts`, and an invalid move answers `inquiry_invalid_transition`.
  `closed_confirmed` means the inquiry is closed with its answers recorded; whether the venue is
  open or closed is a separate `status` observation.
- **Who to ask.** `planInquiryTasks` queues `zalo_inquiry` verification tasks by priority:
  demand x [(1 - confidence)(0.5 + 0.5 staleness) + 0.5 min(1, conflicts/2) + 0.5 min(1, open
  reports/3)]. Staleness is the share of the 90-day verified window that has passed since the
  last verification. The planner skips venues verified within 30 days, venues with no listed
  phone or Zalo, and venues at the unreachable limit. `dispatchInquiries` takes the highest
  priority tasks (`for update skip locked`), at most 20 per run, and only between 08:00 and
  20:00 Asia/Ho_Chi_Minh.
- **Sending** goes through the `VenueMessenger` interface. Production uses Zalo ZNS
  (`zaloZnsMessenger`: the access token and an id per approved template, from env). Tests use
  `fakeMessenger`. Without a token the messenger answers `messenger_not_configured` (503). A
  provider outage keeps the draft and answers `messenger_unavailable` (503). An invalid recipient
  ends the inquiry as `wrong_number`.
- **Replies** come in through `POST /internal/venue-inquiries/replies` (service token; the Zalo
  webhook adapter calls it). They are idempotent on `providerReplyId` and matched by the
  provider message id, otherwise by sender and channel within 30 days. The worker interprets
  them:
  1. Rules first (`config/inquiry-reply-rules.vi.json`: quick replies, then folded phrase lists
     with negation).
  2. The crawler's Extractor (the LLM) for anything the rules cannot read. The worker adapts it,
     because core never imports the crawler.

  Answers become `operator_inquiry` observations (prior 0.9; a verifying source, so the venue
  becomes `verified` for 90 days), linked to the inquiry in `verification_evidence`. A confirmed
  reply also records `status = open` and the contact that answered. A closure answer records a
  non-open status. An unclear reply stays `replied` for an operator, who records the outcome by
  hand (`POST .../outcome`) or logs a call (`POST .../calls`).
- **SLA and retries.** With no reply after 3 days the inquiry becomes `no_reply`, and the task
  is held until the next attempt: 2, 4, then 8 days later (capped at 14), up to 3 attempts.
  After the last attempt the task is done (`no_answer`). A wrong number, or exhausting all
  attempts, adds one to `venues.phone_unreachable_count`, and any answer resets it. Three in a
  row make the venue `possibly_closed`, as ADR 0014 already defines.

### Owner claims (user to venue)

- A signed-in user claims a venue. A 6-digit one-time code goes to the venue's **listed** Zalo
  or phone (from its computed facts, never a number the user types), through the same
  messenger. _Changed by [0030](0030-player-channels-webpush-sms.md) and its addendum: by SMS, and
  only to a number from an allowed source._
- Codes are stored as HMAC-SHA256(`claimId:code`) with `VENUE_CLAIM_CODE_SECRET`, compared in
  constant time, and expire after 15 minutes.
- Limits: 5 wrong codes per code; 3 codes per claim; 5 codes per venue and 5 per user per
  rolling day; 3 active claims per user. A send failure rolls the claim back.
- Refusal codes: `claim_code_invalid` (403), `claim_code_expired`, `claim_attempts_exhausted`,
  `claim_not_pending` (409) and `claim_rate_limited` (429).
- A verified claim sets `venues.owner_claimed`. `deriveVenueStatus` then ranks the venue
  `owner_claimed`, below `possibly_closed` and above `verified`.
- If a second user verifies the code while the venue already has a verified owner, the second
  claim goes to `under_review`. An operator approves it, which revokes the other claim with
  `conflict_resolved`, or rejects it. Operators can revoke any claim, and the owner can withdraw
  their own. Pending claims nobody finishes expire 24 hours after their code does.
- **Owner edits** are `owner` observations (`sourceRef = venue_claim:<id>`), weighed by the
  truth model like any other source. They are never direct overwrites.

### Player reports

- Kinds: `closed`, `wrong_price`, `wrong_phone`, `wrong_pitch_type`, each with an optional
  correction and an optional https photo URL. The report keeps a snapshot of the facts it
  disputes.
- A report with a correction becomes a `player_report` observation with prior 0.3. Its weight is
  account-age factor x reliability:
  - Account-age factor: linear from 0.05 up to 1 at 30 days old.
  - Reliability: the Beta(2, 2) posterior mean of the reporter's confirmed and refuted outcomes.
- Every report raises the venue's inquiry priority.
- **Anti-abuse.**
  - At most 10 reports per user per day (`report_rate_limited`, 429).
  - The same venue and kind within 24 hours is refused (`report_duplicate`, 409).
  - The `Idempotency-Key` header replays the first answer.
  - Reports are held for review (`pending_review`) when:
    - the reporter's reliability is below 0.25; or
    - 3 or more reports from accounts younger than 7 days reach one venue within 24 hours (a
      burst). Only the new accounts' reports are held; established reporters still apply.
  - An operator applies or dismisses a held report. Dismissing counts as refuted.
  - Reports applied before a burst was detected stay applied. Observations are append-only, and
    their weight is at most 0.3 x 0.05 x reliability.
- **Ground truth.** When an inquiry or a call records answers, open reports on those fields are
  judged against them: `confirmed` or `refuted`. The result updates the reporter's reliability.
  Owner edits are not ground truth, since owners have a stake in the answer.

### Operator API

Everything is reachable through the contract (`venue-verification-routes.ts`):

- Operator token: the queue page (tasks with venue signals and review counters), inquiries
  (create, send, outcome, call log), claim reviews (list, decide, revoke) and report reviews
  (list, decide).
- Service token: the reply webhook.
- Signed-in users: reports, claims, verify, withdraw, owner edits.

Every refusal is problem+json with a specific `code` (`VenueVerificationProblemCode`).

### Worker

`apps/worker` runs one pg-boss queue, `venue-verification-tick` (singleton policy), every 10
minutes in Asia/Ho_Chi_Minh. Each tick runs these steps in order: expire claims, time out
inquiries, interpret replies, plan tasks, dispatch inquiries. Every step is idempotent. A failing
step is logged by code, and the other steps still run.

## Data model

Every table here is **global venue data, not club-owned** (ADR 0015). None of them has a
`club_id` or appears in `CLUB_OWNED_TABLES`. Access:

- Through `withVerificationWriter` as `scm_venue_writer`.
- `scm_app` (the web role) has no grant on any of them.
- RLS is enabled and forced.
- The writer reads only `users (id, name, created_at)`: a column grant, so no email or phone.

Primary keys are UUIDv7, generated in the app (time-ordered, index friendly). Enumerations are
`text` + CHECK, built from the Zod enums in the contract, and a test parses the migration and
checks the two lists match.

| Table | Kind | Purpose | Key constraints |
| --- | --- | --- | --- |
| `venue_inquiries` | state | One question to a venue | Partial unique `(venue_id) where status in (draft, sent)`: one active inquiry per venue. Partial unique `(channel, provider_message_id)`. CHECK: template present unless a call log; E.164 recipient; `sent_at` set once sent; reply due after sent; attempt 1..20. |
| `venue_claims` | state | A user's claim on a venue | Partial unique `(venue_id, user_id) where status in (pending_code, under_review, verified)`. Partial unique `(venue_id) where status = verified`: one owner. CHECK: E.164 destination; non-negative counters; `verified_at` and `revoked_at` set with their status; reasons in their enums. |
| `venue_reports` | state | A player's report | Partial unique `(reporter_user_id, idempotency_key)`. CHECK: kind matches field; held reports have a reason; weight and reliability in [0, 1]; https photo. `fact_snapshot` and `proposed` are JSONB (shape per field, validated by the contract). |
| `reporter_reliability` | projection | Confirmed and refuted counts per user | PK `user_id`; rebuildable from `report_resolved` events. |
| `verification_events` | append-only | Every transition and action (who, when, from, to, payload) | Exactly one subject (`num_nonnulls(inquiry_id, claim_id, report_id) = 1`). Partial unique `idempotency_key` (reply ids, interpretation runs). Writer has SELECT and INSERT only. |
| `verification_evidence` | append-only | Links observations to the inquiry, claim or report that produced them | PK `observation_id`; one subject. SELECT and INSERT only. |

- **Changes to existing tables:** `venues.owner_claimed boolean not null default false`, and
  two `source_kind` values, `operator_inquiry` and `player_report`. Migrations 0017 (tables,
  enum values, column) and 0018 (grants, RLS) are additive and forward-only. A test runs every
  migration from zero on PGlite and compares tables, columns, types, nullability, indexes and
  constraints with the Drizzle schema files.
- **Indexes**, each backing a query:
  - Due replies: `(reply_due_at) where status = sent`.
  - Reply matching: `(recipient, sent_at)`.
  - Rate limits: events `(user_id, kind, occurred_at)` and `(venue_id, kind, occurred_at)`.
  - Review lists: `(status, created_at)`.
  - Unresolved reports per venue and field.
  - Event timelines per subject.
- **Concurrency.**
  - State rows are locked (`for update`) before each transition.
  - Per-venue and per-user advisory transaction locks serialize claim requests and reports.
  - The partial unique indexes are the last wall.
  - Interpretation claims each reply once through an event idempotency key, so two workers
    cannot apply one reply twice.

## Consequences

- Operators can work the verify queue remotely, and every answer is evidence that is
  traceable to the message, call, claim or report that produced it.
- `owner_claimed` is now a derived status, not a reserved enum value.
- Paid services stay behind interfaces. Without keys, each route fails with a clear code.

**Open questions:**

- Is `closed_confirmed` the right name for "closed with answers"? The task wording may have
  meant "the venue confirmed it is closed". We model a venue closure as a `status` observation
  instead.
- The 3-day reply SLA, the backoff and the attempt count are starting values in
  `DEFAULT_VENUE_VERIFICATION_CONFIG`.
- Should a wrong-number answer also lower the confidence of the phone fact directly, not only
  through the unreachable counter?

**Follow-ups:**

- Verify the Zalo webhook signature in an adapter. For now the service token guards the
  webhook.
- A provider send can succeed while the commit after it fails, which allows a duplicate send.
  The fix is an outbox, or using the inquiry id as ZNS `tracking_id` (already sent) to
  de-duplicate on the provider side.
- When a user is deleted, their claims cascade away, but `venues.owner_claimed` stays set until
  the next claim action on that venue. A recompute hook should clear it.
- Partition `verification_events` by month beyond about 50M rows.
- Gaps in existing venue tables: they use Postgres enums (`source_kind`, `venue_status`) and
  UUIDv4 keys, against this ADR's text + CHECK and UUIDv7. Converting them is a separate
  migration.
- An operator UI for the queue and the review lists.
