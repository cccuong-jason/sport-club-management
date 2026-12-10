# 0041. Disputed results get an operator decision; phones are verified by SMS; the API signs users up

- Status: Accepted (owner task of 10 Dec 2026, "backend debt"; details delegated to Claude)
- Date: 2026-12-11
- Builds on: [0024](0024-match-lifecycle.md) (match state machine),
  [0026](0026-deposit-commitment-art-328.md) (Art. 328 settlement, obligations, match events),
  [0029](0029-domain-events-and-notification-delivery.md) /
  [0030](0030-player-channels-webpush-sms.md) (outbox, SMS, push receipts),
  [0031](0031-scheduler-ops-and-result-free-fees.md) (shared rate limiter),
  [0034](0034-storage-portability-and-crawl-scale.md) (roles registry, portable SQL)

## Context

Five items from the known-debt table:

1. **Disputed results waited forever.** When the two clubs report different results, the
   proposal is flagged `disputed` and never auto-confirms. Nothing could close it: the deposit
   stayed held, reputation and level ratings never moved.
2. **Nobody verified phone numbers.** `users.phone_number` was used as entered. A deposit is
   a promise to a stranger club; they must be able to reach a person.
3. **The API could not sign anyone up.** Mobile clients (Zalo Mini App, Expo) needed the user
   to have signed in on the web once. Concurrent first calls would also have raced: the email
   upsert refused the second caller as a conflict.
4. **Small items:** `venues.owner_claimed` stayed set after the owner's account was deleted;
   notification date params rendered as raw ISO; no service worker posted push receipts, so
   every critical push also produced its SMS fallback.

## Decision

### 1. Result disputes

A counter-report opens a **result dispute** holding both clubs' claims. While it is `open`, the
clubs can still change their claim (counter again) or agree (confirm, or report the same
result): the dispute is then `settled` and the match closes as agreed, as before.

An **operator** (internal operator token) works a queue (`open` and `appealed`, oldest first)
and reads each dispute with both claims, per-side check-in evidence (players, first and last
check-in, median distance; no identities or coordinates) and the match event log. The operator
decides **a result** (outcome, scores both or neither) or **a void**, with a **reason code**
whose allowed values depend on the verdict (`checkin_evidence`, `event_evidence`,
`party_admission`, `claims_agree_on_outcome`, `other` for a result; `insufficient_evidence`,
`conflicting_evidence`, `misconduct`, `other` for a void) and an internal note.

- A first decision is **provisional** for an **appeal window** (72 h, config). Both clubs'
  admins are notified with the deadline. Either club's admin may **appeal once** with a reason
  code; the same side again is a replay, the other side is refused (`appeal_not_allowed`).
- When the window passes, the decision becomes **final** (lazily on the next read or command,
  like every match deadline, and by the sweeper's new `finalize_result_dispute` kind). A
  decision after an appeal is final at once: there is no second appeal.
- While a decision stands, the clubs cannot report or confirm (`result_under_review`).
- **Effects apply once, at finalization.** A result is written to `match_results` with
  `confirmed_by = 'operator'` and the match closes through the existing path: Art. 328
  settlement (ADR 0026), reliability, and the level rating when there is a score. A void
  closes the match in a new terminal status **`voided`**: no fault, the deposit is refunded
  (`result_voided` obligation), no reputation or rating effect, everyone is notified.
  Operator-decided results do not count as two-sided confirmations in the player card's
  skill signal.
- **Races.** Every write locks the match row first (as every match command does), then the
  dispute row. A late confirmation and an operator decision therefore serialize: whichever
  commits first wins and the other gets a code (`dispute_not_open` or `result_under_review`).
  Replays (same decision, same appeal, same claim) return the same state and version and add
  no event, notification or log row.

The rules live in a pure state machine (`decideDispute`); the projection is rebuildable from
`match_events` (`foldResultDispute`, property-tested).

### 2. Phone verification

The user's own number is verified with a **six-digit SMS code** through the existing
`SmsProvider` (eSMS adapter; the fake in tests) and OTP sender, with a new template
`PhoneVerification.codeMessage.v1` (plain GSM-7, to be registered with the carriers).

- Codes are stored as **HMAC-SHA256** keyed by `PHONE_VERIFICATION_SECRET` (32+ chars) and
  bound to the verification id and the number; never stored, logged or returned in clear.
- **Expiry** 10 min; **5 attempts** per code; **60 s resend cooldown**; **5 codes** per
  verification; **8 codes per user per day**.
- **Shared limiter** budgets (ADR 0031): per destination number (5 a day, whoever asks), per
  client address (20 an hour) and code checks per user (30 an hour).
- **E.164 for Vietnamese carriers:** any accepted spelling of a VN mobile is normalised; the
  prefix must belong to a mobile network (Viettel, Vinaphone, MobiFone, Vietnamobile,
  Gmobile, Itelecom, Wintel; source: Wikipedia, "Telephone numbers in Vietnam"). Numbers are
  portable since 2019, so the network is the issuing one and only informational.
- On the right code, `users.phone_number` becomes the E.164 number and
  **`users.phone_verified_at`** is set. A verified number belongs to one account
  (`phone_in_use`, told only to whoever holds the code). Changing the number clears the
  verification (trigger), and profile edits store VN mobiles as E.164 so a re-spelling does not.
- **Deposits need a reachable person:** accepting a match post with a deposit needs the
  acting admin to have a verified number (`phone_verification_required`), behind
  `requireVerifiedPhoneForDeposits` (default **on**; `REQUIRE_VERIFIED_PHONE=false` turns it
  off in the API).
- Tunables are an exported Zod schema plus defaults (`PhoneVerificationConfig`,
  `ResultDisputeConfig`) for the config registry.

### 3. Sign-up through the API

The API authenticator verifies the Clerk session token; an unknown subject is **signed up on
that first call**: an `IdentityDirectory` (Clerk Backend API in production, a fake in tests)
returns the person's primary email, which must be **verified**
(`identity_email_unverified`, 403), and name; the user row is created or linked to a member
an admin pre-created by email. Calls racing for one subject share one sign-up per process, and
`upsertUserFromIdentity` is now idempotent across processes (the email upsert accepts a row the
same Clerk id just linked; a race on the Clerk id re-reads). An email linked to another
identity is `identity_email_conflict` (409); the provider being down is
`identity_provider_unavailable` (503). `GET /v1/me` returns the caller.

### 4. Smaller items

- **`owner_claimed` on user deletion:** `deleteUserAccount` deletes the user and, in the same
  transaction, recomputes `owner_claimed` and venue truth for the venues they had a verified
  claim on. A trigger cannot do it (venues are writable by `scm_venue_writer` only, FORCE
  RLS). The daily truth job first runs a set-based safety net for deletions made any other way.
- **Dates in notifications:** the web formatter formats `at` / `*At` params (ISO instants) as a
  Vietnam-time date and time in the reader's locale, like `amount` / `*Amount`.
- **Push receipts:** a service worker (`/sw.js`) shows each push with text it fetches from
  `/api/push/render` (the worker holds no copy) and, when the payload says `receipt: true`,
  posts `/api/notifications/{id}/receipt` (same origin, session cookie), which acknowledges
  the notification so its SMS fallback is skipped. No page registers it yet (no UI in this
  change).

## Data model

All additive (migrations 0043 generated, 0044 custom).

- `match_status` gains `voided`; `result_confirmed_by` gains `operator`;
  `settlement_obligations.reason` gains `result_voided`; `match_events.code` gains the six
  `result_dispute_*` codes; `domain_events.code` gains `match.result_dispute_decided`,
  `match.result_dispute_appealed`, `match.voided`.
- **`result_disputes`** (projection, one per match): UUIDv7 id; `(match_id, host_club_id,
  guest_club_id)` composite FK to the match; text + CHECK status
  (`open | settled | decided | appealed | final`); each side's claim (outcome, scores, time);
  the current decision (round 1|2, verdict, outcome, scores, reason, time); appeal window;
  appeal (side, reason, time); `settled_at`, `finalized_at`; `version`. CHECKs encode the state
  machine per status, the claim and decision shapes and the appeal window. Indexes: the queue
  (`status, opened_at` where open or appealed) and the finalization sweep (`appeal_closes_at`
  where decided). RLS (FORCE): the two parties read and write; `scm_match_system` reads ids,
  statuses and deadlines only (column grants).
- **`result_dispute_decisions`** (append-only log: trigger plus no UPDATE/DELETE grants): one
  row per round (`unique (dispute_id, round)`), verdict, scores, reason, operator id, internal
  note (≤ 1000). The full history is also in `match_events`.
- **`phone_verifications`**: UUIDv7 id, user (cascade), E.164 number (CHECK mobile pattern),
  network (CHECK), status `pending | verified | superseded`, code HMAC (CHECK 64 hex), expiry,
  attempts, sends, last send, verified time; one pending row per user (partial unique);
  `(user_id, created_at)` for the daily cap. RLS: own rows for the new role
  **`scm_phone_verifier`**, which may also read and update only `users.(phone_number,
  phone_verified_at)` and write its own SMS record and budget.
- **`users.phone_verified_at`** (timestamptz); CHECK: a verified number is a VN mobile in
  E.164; partial unique index on verified numbers; trigger: a changed number loses its
  verification, and `scm_app` can never set `phone_verified_at`.
- **`sms_messages.phone_verification_id`** (FK, set null); at most one subject per SMS.

## Consequences

- Disputes end, with an audit trail and one appeal; the deposit and ratings follow the
  decision exactly once. Operators need an internal token and, later, a screen.
- Committing to a deposit needs a verified phone. The web has no verification screen yet: the
  web match flow does not exist yet either, and the API answers `phone_verification_required`.
- Mobile clients can sign in without the web. The Clerk instance must require verified emails
  (it does by default).
- New owner actions: `PHONE_VERIFICATION_SECRET`, register the SMS template, grant
  `scm_phone_verifier` and `scm_match_system` to the API login (`pnpm db:bootstrap`), and wire
  a Clerk `user.deleted` webhook to `deleteUserAccount` when account deletion ships.
