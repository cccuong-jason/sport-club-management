# 0031. One scheduler, ops jobs, a shared rate limiter, and result-free pitch fees

- Status: Accepted
- Date: 2026-12-04
- Builds on: [0024](0024-match-lifecycle.md) (fee split), [0026](0026-deposit-commitment-art-328.md)
  (Art. 328 deposit, sweeper, settlement record), [0027](0027-discovery-read-side.md) (opponent
  suggestions, in-memory rate limits), [0028](0028-remote-venue-verification.md) (verification
  tick), [0029](0029-domain-events-and-notification-delivery.md) (outbox, retention notes).

## Context

Periodic work was spread over the worker: the match sweeper, the verification tick and the
notification jobs each scheduled themselves, and the daily venue recompute and the discovery
refresh were CLI scripts nobody ran. Nobody could tell whether a job had run, failed or was
stuck, and two worker processes could run the same job at once. The API's discovery rate limits
lived in process memory, so a second API instance doubled every budget. The outbox and the
delivery attempts grew without bound.

On the money side, the owner decided on 4 Dec 2026 that **no fee share may depend on the match
result**: `loser_pays` made the pitch fee a stake on the score, which Penal Code Art. 321
(gambling) treats as a risk (ADR 0026 flagged it). Club-to-club refunds that go overdue were
visible only as a reputation counter: neither club was told, and opponent suggestions ignored them.

## Decision

### Data model (written before the tables)

Rules from round 2 apply: UUIDv7 keys, text + CHECK instead of new Postgres enums, append-only
logs with projections, integer VND, `timestamptz` in UTC, constraints in the database, an index
only where a named query needs it, forward-only migrations, schema drift test.

| Table | Kind | Keys and constraints | Indexes (query) |
| --- | --- | --- | --- |
| `scheduled_jobs` | projection, one row per job | `job` text PK (CHECK: known names); `enabled`, `cron`, `stale_after_seconds > 0`; lease (`lease_holder`, `lease_run_id`, `lease_until`, all set or all null); last run columns; `consecutive_failures >= 0`; `last_status` CHECK | PK only (≈10 rows) |
| `job_runs` | append-only log, one row per finished run | `id` UUIDv7 PK (= the lease's run id); `job` CHECK; `status` in (`succeeded`, `failed`, `abandoned`); `finished_at >= started_at`; `duration_ms >= 0`; `error_code` set iff not succeeded; `result` jsonb counters | `(job, started_at desc)`: status API "recent runs of a job"; `started_at`: retention |
| `rate_limit_buckets` | counters | PK `(scope, key_hash, window_start)`; `count >= 1`; `expires_at > window_start`; `scope` length and `key_hash` length CHECKs | `expires_at`: cleanup job |
| `team_unpaid_obligations` | projection of flagged obligations | `obligation_id` PK; `club_id` (debtor) FK clubs; `overdue_at` | `(club_id, overdue_at)`: count and oldest per debtor |
| `team_reputations.oldest_overdue_at` | new column | CHECK `(obligations_overdue = 0) = (oldest_overdue_at is null)` | none (read with the row) |
| `match_posts.fee_split` | enum to text | CHECK in (`split_even`, `host_pays`, `guest_pays`, `custom`); `host_fee_share`, `guest_fee_share` bigint, set iff `custom`, both `>= 0`, sum = `pitch_fee` | none |

- **Run log vs. projection.** `job_runs` is insert-only (no UPDATE or DELETE grant except for the
  retention role). The state of a running job is the lease in `scheduled_jobs`. A run that dies
  leaves its lease; the next holder that takes over the expired lease appends an `abandoned` row
  for it. Runs that did nothing are not logged for high-frequency jobs (`logNoop: false`); they
  only refresh `last_success_at`, so the log stays small (a 5-second tick would add 17k rows a day).
- **Rate-limit keys are hashed** (`sha256`, base64url): an IP address or user id never lands in
  the table. Rows live at most two windows.
- **`team_unpaid_obligations`** exists because a debtor's obligations from matches with other
  clubs are invisible under RLS in the transaction that changes one obligation. The projection is
  public-read (it is reputation) and writable only by a party of the obligation (policy checks the
  obligation through the writer's own RLS).

### Pitch fee without the result

`FeeSplitRule` is now `split_even | host_pays | guest_pays | custom`. `custom` carries fixed
`customFeeShares { host, guest }` in the post; they must add up to `pitchFee` and are part of the
terms the guest accepts. There is no edit endpoint, so the shares are fixed before the match.
`feeShares(rule, pitchFee, custom)` takes no score, so the shares are known from creation and are
now also on the public post. Migration 0023 converts the column from the `fee_split_rule` enum to
text, turns every `loser_pays` row into `split_even` and drops the enum type. Matches have no UI
and no production data yet, so no `match_events` row is written for the conversion; a deployment
with real matches would need one. Posting `loser_pays` is a 400 `validation_failed`.

### One scheduler

`apps/worker/src/scheduler.ts` owns every periodic job. Definitions are pure data in core
(`OPS_JOBS`: name, default cron in Asia/Ho_Chi_Minh, `staleAfterSeconds`, lease TTL, `logNoop`):

| Job | Default cron | What it calls |
| --- | --- | --- |
| `venue_truth_recompute` | `0 3 * * *` | `recomputeVenueTruth`, then queues `discovery_refresh` |
| `discovery_refresh` | `*/15 * * * *` | `refreshVenueSearch` (incremental) |
| `match_sweep` | `* * * * *` | the sweeper scan; items still fan out to the per-kind queues |
| `verification_tick` | `*/10 * * * *` | `runVerificationTick` |
| `notify_dispatch` / `notify_deliver` | `* * * * *` + in-process tick | `dispatchOutbox` / `deliverDue` |
| `notify_sweep` | `*/5 * * * *` | lost reminders |
| `retention` | `30 3 * * *` | below |
| `rate_limit_cleanup` | `*/15 * * * *` | expired buckets |

Each job is one pg-boss queue with the `stately` policy (at most one queued and one active job)
and one `boss.schedule` entry keyed by the job name, so a restart updates instead of duplicating.
**Single flight does not rely on pg-boss**: before running, the handler takes the job's lease in
`scheduled_jobs` with one atomic upsert (`... on conflict do update ... where lease_until < now`).
A second worker, or a pg-boss retry after an expiry, finds the lease held and skips. The holder
renews the lease every third of its TTL; a crashed holder's lease expires and the next run takes
over (and logs the old run as `abandoned`). Release is guarded by the run id, so a holder that
lost its lease cannot clear the winner's.

Flags: `SCHEDULER` (master switch, default on), `JOBS_DISABLED` (comma list of job names),
`JOB_CRONS` (`name=cron;name=cron`), and the existing `MATCH_SWEEPER`, `MATCH_SWEEP_CRON`,
`VERIFICATION_SCHEDULE`, `NOTIFICATIONS`, `CRAWL_SCHEDULES` keep working: each one that is off
disables its jobs (worker included, so a manual send to the queue no longer runs a disabled job),
and `MATCH_SWEEP_CRON` is the sweeper's cron unless `JOB_CRONS` sets one. A job whose handler
is not wired in the process is registered as disabled. Daily jobs (`catchUp`) are scheduled with
`missed: 'once'` and retried by the queue after a failure; frequent jobs simply run again at the
next tick. Earlier schedule entries (the sweeper's `match-sweep` key, the notification and
verification entries without a key) are removed on start. Recrawl schedules stay as they are
(per area, ADR 0018). On start the worker
writes each job's effective definition (enabled, cron, stale-after) into `scheduled_jobs`, so the
API can report health without knowing the worker's environment.

**Status and health.** `GET /internal/jobs` (operator token) lists every job: enabled, cron,
lease, last run, consecutive failures, recent runs and a computed `health`:
`disabled | never_run | running | ok | late | failing`. `late` means enabled and no success within
`stale_after_seconds`; `failing` means the last run failed. `GET /health/jobs` (public, for an
uptime monitor) answers only `{ status, counts }`, with 503 when any enabled job is late or
failing, or when no job is registered at all (the worker never started).
The API reads through `scm_ops_reader` (SELECT only).

### Shared rate limiter

`pgRateLimiter` (core) implements the API's `RateLimiter` with a **sliding-window counter** in
`rate_limit_buckets`: one atomic `insert ... on conflict do update set count = count + 1 returning`
for the current fixed window, plus the previous window's count weighted by the part of it still
inside the sliding window. No read-modify-write happens in the application, so any number of API
instances share one budget exactly. `take` became async. The in-memory fixed window stays for
tests and for an API without a database. A refused request still counts (a flood stays refused).
Role: `scm_app` (the API already has it), with a policy on this table only. With a database, the
discovery routes use it by default (scopes `discovery:anonymous` 60/min, `discovery:user`
120/min). The
`rate_limit_cleanup` job deletes expired buckets in batches.

### Unpaid obligations in reputation and suggestions

The matches domain maintains, in the same transaction as every obligation transition:
`team_unpaid_obligations` (insert when an obligation becomes flagged, delete when it stops),
then `team_reputations.obligations_overdue` and `oldest_overdue_at` recomputed from it under the
reputation row lock (concurrent transitions of one debtor serialize on that lock). Migration
0023 backfills both from existing obligations. `TeamReputation.settlement` gains
`unpaidObligationsCount`, `oldestOverdueAt` and `oldestOverdueDays`.

Opponent suggestions read both from `team_reputations`. A candidate with unpaid obligations is
not excluded; its score is multiplied by `1 - penalty`, with
`penalty = min(max, base + perExtra x (count - 1) + perWeek x weeksOverdue)` (defaults 0.2, 0.1,
0.05, cap 0.6), the reason `unpaid_obligation` is added and `reliable` is withheld. More unpaid
obligations or an older one never raise the score (property-tested).

### `settlement.obligation_overdue` event

When an obligation becomes overdue (`mark_overdue`, the sweeper's transition), the matches domain
publishes `settlement.obligation_overdue` in that transaction: obligation, match, debtor and
creditor clubs, amount, due and overdue instants; audience = both clubs; dedupe key per
obligation (an obligation goes overdue once: `overdue_at` is never cleared). The notification rule
sends to both clubs' admins, category `payments`, with a key per side
(`settlementOverdueDebtor`, `settlementOverdueCreditor`). The older member-level
`obligation.overdue` code is unchanged.

### Retention

The `retention` job (role `scm_retention`, the only role with DELETE on these tables) deletes in
batches of 1000, oldest first, each batch its own short transaction:

- `domain_events` older than `RETENTION_EVENTS_DAYS` (default 395, 13 months) **with no
  `outbox_pending` row** (every consumer is done; parked failures stay for an operator);
- `notification_delivery_attempts` older than `RETENTION_ATTEMPTS_DAYS` (90);
- finished `notification_deliveries` (`sent`, `failed`, `cancelled`, `digested`) older than
  `RETENTION_DELIVERIES_DAYS` (90), walked by their UUIDv7 key; a summary delivery is newer than
  the deliveries it carries, so those go first (no foreign key links them); attempts cascade;
- `job_runs` older than `RETENTION_JOB_RUNS_DAYS` (30).

An optional `RetentionArchive` (interface; `storageRetentionArchive` writes gzip JSON lines to the
storage interface, R2 or disk) receives each batch before it is deleted; a failed write leaves the
batch in place. The archive key is derived from the batch's first and last ids, so a retry
overwrites the same object. Notifications (the inbox) are not touched.

**When to partition:** when `domain_events` or `notification_delivery_attempts` passes about 10M
rows, or a retention batch run takes longer than its lease (10 minutes), switch both to monthly
range partitions on `occurred_at` / `started_at` (UUIDv7 ids keep the order) and drop whole
partitions instead of deleting rows. Until then, batched deletes on the time indexes are cheaper
to operate.

## Consequences

- One place to see and switch off periodic work; overlapping runs cannot happen even with several
  workers or a stuck pg-boss job.
- The API can run as several instances with one budget per caller.
- New owner actions: the worker login role must be allowed to `SET ROLE scm_scheduler` and
  `scm_retention`, the API login role `scm_ops_reader`.
- `take()` is async: every caller of a `RateLimiter` awaits it.
- `loser_pays` is gone from the contract; clients that sent it get a 400.

## Follow-ups

- An operator UI for jobs (manual trigger, pause) on top of `GET /internal/jobs`.
- Partitioning, when the thresholds above are reached.
- A `match_events` audit row for the fee-split conversion if matches with real data exist before
  this migration runs anywhere.
