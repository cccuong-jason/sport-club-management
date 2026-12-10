# 0044. Internal ops portal for crawling, staff roles and a versioned config store

- Status: Accepted (owner request of 11 Dec 2026; details delegated to Claude where noted)
- Date: 2026-12-11
- Builds on: [0015](0015-venue-data-access.md) (operator access, "moves to Clerk roles when the
  operator UI exists"), [0031](0031-scheduler-ops-and-result-free-fees.md) (scheduler, ops
  reader), [0034](0034-storage-portability-and-crawl-scale.md) (roles registry, portable SQL,
  content-addressed raw documents), [0035](0035-crawler-vietnam-scope-and-keyless-sources.md)
  (source registry, cells, frontier), [0036](0036-crawl-coverage-change-detection-and-social-registry.md)
  (coverage), [0037](0037-geocoding-and-entity-resolution.md) (venue match review),
  [0040](0040-unnamed-venues-and-closure-hints.md) (closure decisions)

## Context

The phase is "crawl every football venue in Vietnam". Running that today means the worker CLI,
environment variables, operator bearer tokens and SQL. The owner asked (11 Dec 2026) for "a
portal to manage crawling and the configuration it needs". It is an internal tool, the only UI of
this round, built from the existing tokens and shadcn components (the visual style comes later).

Three things were missing underneath:

1. **People.** Internal routes know two bearer tokens (service, operator) from the environment.
   ADR 0015 said operator access moves to Clerk roles once an operator UI exists.
2. **Configuration.** Every tunable is a constant in code (`DEFAULT_VENUE_TRUTH_CONFIG`,
   `DEFAULT_MATCHER_CONFIG`, `OPS_JOBS` crons, host intervals, ...). Changing one needs a deploy,
   and nobody can see which value ran when.
3. **Commands.** The web and API may not import the crawler (layer rule), so they cannot start a
   run themselves.

## Decision

### 1. Staff roles

- A `staff_members` row gives a signed-in user (`users.id`, so a Clerk identity) one of three
  roles: `viewer` < `operator` < `admin`.
  - `viewer` reads every screen;
  - `operator` also starts and cancels runs, switches sources, re-queues frontier entries and
    cells, and decides review items;
  - `admin` also publishes and rolls back configuration.
- **Granting is a CLI command only:**
  `pnpm --filter @scm/core staff grant --email <e> --role <r> [--as <name>]`, plus
  `revoke --email <e>` and `list`. The user must have signed in once (a `users` row). The CLI
  connects with `DATABASE_MIGRATION_URL` (or `DATABASE_URL`), prints JSON, and audits as
  `cli:<name>`. No HTTP route grants or revokes.
- **Web:** `/[locale]/ops/*` checks the session (Clerk, or test sign-in in e2e) and the staff
  row on every request. Anyone else gets a 404, so the area's existence is not revealed.
- **API:** the portal's routes (`/internal/ops/*`) accept an operator token or a Clerk session
  token whose user is staff. The older `/internal/*` routes keep their tokens unchanged.
  - A staff principal is `{ kind: 'staff', userId, role }`; an operator token is
    `{ kind: 'token', id, role: 'operator' }`.
  - Read requests need `viewer`; write requests need `operator`.
  - Configuration writes need `admin`.
  - Operator tokens count as `operator`, so they cannot publish configuration.
  - The ingest service token gets 403 on these routes.
- **Audit:** every write from the portal or the new routes appends to `ops_audit_log`: who
  (`staff:<id>`, `token:<id>`, `cli:<name>`), when, the action code, the target, and before and
  after. Crawler and config writes append in the same transaction as the change. Review
  decisions already have their own append-only logs (merge events, labels). They run in their
  own transactions, so their audit row follows right after the commit.

### 2. Config store (`packages/core/src/config-store`)

- **Modules.** A module is an id, a Zod schema, a defaults constant and the list of consumers
  that read it live.
  - Each schema lives next to its module, like the defaults (e.g.
    `venue-truth/domain/config-schema.ts`).
  - The registry (`config-store/modules.ts`) only imports and lists them. A module of another
    task plugs in with one entry.
- **Versions.** A version stores an *override* document: only the leaves that differ from the
  defaults.
  - Effective value = `deepMerge(defaults, latest version's overrides)`, validated by the schema.
  - Objects merge key by key; arrays and scalars replace.
  - Publishing takes a full document. It is validated, and `diffOverrides(defaults, document)`
    is stored. So `deepMerge(defaults, diffOverrides(defaults, d))` equals `d`
    (property-tested).
  - A new key in the code's defaults reaches every environment without a migration.
  - A key removed from the code makes the stored override invalid. Readers then fall back to the
    defaults and report the module as `invalid`; the portal shows it.
  - Publishing a document equal to the effective value is refused (`config_unchanged`).
  - Keys of the defaults cannot be deleted, only changed.
- **Approval.** Publishing *is* the approval. Only an `admin` may publish, and the version
  records who did it. A two-person rule can come later as a status on the version, without
  migrating data.
- **Concurrency.** Publish and rollback name the version they started from (`baseVersion`). The
  version number is `max + 1` under a unique `(module, version)`, so two publishes from the same
  base cannot both win: the second gets 409 `config_version_conflict`.
- **Rollback.** Rolling back to version N appends version M with N's overrides (`kind =
  rollback`, `rollback_of = N`). `N = 0` means the code's defaults (empty overrides). History is
  never rewritten, and the effective value after a
  rollback equals the one at N exactly (property-tested).
- **Diff.** The diff is a list of changed leaf paths with before and after. It is computed on
  the effective values and shown before publishing.
- **Readers.** `configReader(db)` caches each module's effective value for a short TTL
  (30 s by default).
  - A job that reads through it picks up a new version within the TTL, without a restart.
  - A database error keeps the last good value; with none yet, it uses the defaults.
  - Concurrent reads of an expired module share one database query.
  - The worker wraps the reader in a synchronous view (`liveConfig`) for code that cannot await
    (the HTTP client's host spacing), refreshed before each job. It re-reads `scheduler` every
    minute and re-schedules only the jobs whose cron changed.
  - An invalid stored document uses the defaults. Both cases are reported with a code.
- **Registered today:**

  | Module | Defaults | Read live by |
  | --- | --- | --- |
  | `venue_truth` | `DEFAULT_VENUE_TRUTH_CONFIG` without `closure` | `venue_truth_recompute` |
  | `venue_closure` | its `closure` part (ADR 0040) | `venue_truth_recompute` (closure evaluation) |
  | `discovery` | `DEFAULT_DISCOVERY_CONFIG` | `discovery_refresh` |
  | `crawl_politeness` | host intervals and per-source rate and recrawl overrides | crawl HTTP client and pipeline |
  | `crawl_retention` | `DEFAULT_CRAWL_RETENTION` | `crawl_retention` |
  | `entity_resolution` | `DEFAULT_MATCHER_CONFIG` | `venue_dedupe` |
  | `player_card` | `PLAYER_CARD_RULES` | the API's player card routes, `player_stats_refresh` (amendment) |
  | `scheduler` | cron per job (`OPS_JOBS`) | the worker scheduler, which re-reads and re-schedules |
  | `result_disputes` | `DEFAULT_RESULT_DISPUTE_CONFIG` (ADR 0041, appeal window) | the API's dispute routes |
  | `phone_verification` | `DEFAULT_PHONE_VERIFICATION_CONFIG` (ADR 0041) | the API's phone routes and deposit acceptance (amendment) |
  | `crawl_verification` | `DEFAULT_CRAWL_VERIFICATION_CONFIG` (ADR 0045: judge and accuracy) | `crawl_verification_judge`, `source_accuracy_refresh` (amendment) |

  - **Precedence.** Environment variables that already tune these (`JOB_CRONS`,
    `CRAWL_RETENTION_*`) keep the last word, so an operator in an emergency is never overridden
    by the store. The portal marks such values as "set by env".
  - **Secrets** are never stored or shown. Each service (web, api, worker) reports at start
    whether each secret it knows is set (`ops_service_env`, booleans only). The portal shows
    "set / not set" per service.

### 3. Commands to the worker

- **Starting a run.** The portal writes a `crawl_run_requests` row (area, sources, dry run,
  force, page budget).
  - The worker's new job `crawl_run_requests` runs every minute. It claims pending rows with
    `FOR UPDATE SKIP LOCKED` and calls `pipeline.startRun` once per source (trigger `api`).
  - It records each source's run id, or the refusal code (`unknown_area`,
    `source_not_configured`, ...). The request ends `started` if any source started, else
    `failed`.
  - A claim older than 10 minutes (a worker that died) can be claimed again; finishing is
    conditional on the same claim, so a late worker cannot overwrite a newer result.
  - A dry run sends nothing to ingest; its counts still land in the run log.
- **Cancelling.** Cancelling a run ends it as `stopped` with reason `cancelled`. The pipeline
  already skips every job of a run that is no longer `running`. Cancelling a pending request
  marks it `cancelled` before any worker claims it.
- **Areas.** Areas are crawler config (`areas.json`). The worker copies their ids and names into
  `crawl_areas` at start, so the portal can offer them without importing the crawler.

### 4. Portal screens (`/[locale]/ops`)

| Screen | Contents |
| --- | --- |
| Overview | Runs in the last 24 h, failures, blocked sources, queue depth, coverage by province |
| Sources | The registry: switch, effective rate and recrawl days, last result, licence and attribution from the row's settings |
| Runs | Request a run (area, sources, dry or live); pending requests; history with per-step counts, reasons and outcomes; cancel; snapshot viewer |
| Frontier, Cells | Filter by source, status and area; re-queue; mark done |
| Reviews | Venue match pairs (merge, keep separate) and venues flagged `possibly_closed` with their decision trail |
| Config | Modules; edit with errors next to each field; diff; publish with a note; history; rollback |
| Secrets, Audit | Set / not set per service; the audit log |

- **Blocked sources.** A source is blocked when one of its recent runs ended on a blocking code:
  `robots_disallowed` (robots), `search_challenged` and `social_source_halted` (checkpoint),
  `upstream_denied`, `upstream_rejected` and `rate_limited` (HTTP 4xx), `upstream_error`,
  `upstream_busy` and `index_unavailable` (HTTP 5xx), `network_error` (network). A halted social
  platform also counts.
- **Queue depth.** Crawl work waiting, not pg-boss internals: frontier entries due now, cells
  due now and pending jobs of running runs. The pg-boss schema belongs to pg-boss.
- **Snapshot viewer.** Text only, at most 200,000 characters, read from the content store. HTML
  is reduced to text, then a PII filter replaces:
  - email addresses;
  - Vietnamese phone numbers, except one a venue lists publicly in venue truth (amendment);
  - 9- and 12-digit identity-like numbers;
  - links to personal social profiles.

  Without a configured content store, the viewer says so (`snapshot_store_unavailable`). When
  retention already deleted the bytes, it says the content is gone. Binary documents are not
  shown.
- **Review queues.** Venue matches in the review band use the existing decision functions (ADR
  0037) as `scm_venue_writer`, with actor `operator:ops-portal`. Flagged closures are listed
  read-only (`listFlaggedClosures`, keyset on `(since, venue_id)`): the flag clears itself when
  new evidence arrives (ADR 0040), so there is no decision to take yet.
- **Web actions** are server actions that call `@scm/core` directly (no hop through the API),
  with the same role checks, and return message codes under `Actions`. Config preview returns
  the field issues as codes with params, shown next to each field.
- **Verification and per-source accuracy** (task T, ADR 0045): see the amendment.

### 5. API

- **Routes.** Every screen has a route under `/internal/ops/*` in the contract and in OpenAPI
  (`auth: 'staff'`, with `x-required-role`).
- **Pagination.** Lists use keyset cursors (`cursor`, `limit` <= 100, `nextCursor`).
- **Errors.** problem+json with a generic `code` and, for portal errors, a specific
  `problemCode`:
  - 400 `validation_failed`: `config_invalid` (with `errors[]` carrying `path`, `code` and
    `params`), `config_unchanged`, `unknown_area`;
  - 401 `unauthenticated`, 403 `forbidden` (role too low or service token);
  - 404 `not_found`: unknown module, version, source, run, request, entry, cell or snapshot;
  - 409 `conflict`: `config_version_conflict`, `run_not_running`, `run_request_not_pending`,
    `frontier_entry_leased`, `cell_leased`;
  - 503 `unavailable`: `snapshot_store_unavailable`; 429 `rate_limited`.
- **Rate limits.** Each principal gets 600 reads and 60 writes per minute (the shared limiter
  when Redis is configured, in-process otherwise). Responses are `cache-control: no-store`.

## Data model

All tables are global (no `club_id`). Keys are UUIDv7, kinds are text with a CHECK, times are
timestamptz in UTC. The logs are append-only (`SELECT` and `INSERT` grants only). New role:
`scm_ops_portal` (NOLOGIN), used by web and api.

| Table | Kind | Columns (essentials) | Written by | Read by |
| --- | --- | --- | --- | --- |
| `staff_members` | state | `user_id` PK -> users, `role` (viewer, operator, admin), `granted_by`, `granted_at`, `updated_at` | CLI (as `scm_ops_portal`) | `scm_ops_portal` |
| `ops_audit_log` | append-only | `id`, `actor`, `action` (snake_case code), `target_type`, `target_id`, `before`, `after` (jsonb), `at`; index `(target_type, target_id, id)` for a target's trail | `scm_ops_portal` | `scm_ops_portal` |
| `config_versions` | append-only | `id`, `module`, `version` (unique per module, >= 1), `overrides` (jsonb object), `kind` (publish, rollback), `rollback_of` (set iff rollback), `note`, `created_by`, `created_at` | `scm_ops_portal` | `scm_ops_portal`, `scm_app` (every service reads config) |
| `crawl_run_requests` | command | `id`, `area_id`, `source_ids` (text[], 1..20), `dry_run`, `force`, `max_pages`, `status` (pending, started, failed, cancelled), `results` (jsonb per source), `requested_by`, `requested_at`, `claimed_at`, `finished_at`; partial index on `requested_at` where pending (the worker's claim) | `scm_ops_portal` (insert, cancel), `scm_crawler` (claim, finish) | both |
| `crawl_areas` | projection of `areas.json` | `id` PK, `name`, `name_en`, `kind`, `province_id`, `updated_at` | `scm_crawler` (sync at start) | `scm_ops_portal` |
| `ops_service_env` | state | `(service, name)` PK, `is_set`, `reported_at`; never a value | `scm_app` (each service at start) | `scm_ops_portal` |

- **Grants on existing tables** (column-level where it writes):
  - `scm_ops_portal` reads `crawl_runs`, `crawl_sources`, `crawl_cells`, `crawl_frontier` and
    `crawl_snapshots`;
  - it updates `crawl_sources (enabled, updated_at)`, `crawl_runs (status, stop_reason,
    finished_at)`, and `status, due_at, attempts, lease_run_id, lease_until, last_error_code,
    updated_at` of `crawl_frontier` and `crawl_cells`;
  - it updates `crawl_cells (finished_at)` too, so marking a cell done records when;
  - it reads `blob_objects`, for the snapshot viewer with the Postgres content store;
  - each table gets an RLS policy for that role.
- **Indexes.** `crawl_snapshots_run_idx` on `crawl_snapshots (run_id)` for a run's documents.
- **Service roles:**
  - the web needs `scm_ops_portal` and, for the portal's reads and review decisions,
    `scm_ops_reader`, `scm_venue_writer` and `scm_social_operator` (same functions the API
    already calls);
  - the API needs `scm_ops_portal`;
  - the worker uses `scm_crawler` for requests and areas.
- **Job.** New job `crawl_run_requests` (every minute, CHECK updated in this migration).

## Consequences

- People get access with a CLI grant. Operator tokens keep working for scripts. Configuration
  can only be published by a person with the `admin` role.
- A change to a registered tunable is live within 30 s for its listed consumers, and it is
  versioned, attributable and reversible.
- `player_card` and `phone_verification` are read live since the amendment below.
- The web login gains database roles it did not have (`scm_ops_portal`, `scm_ops_reader`,
  `scm_venue_writer`, `scm_social_operator`). On a single Supabase login this changes nothing;
  split logins get them from `pnpm db:bootstrap`. **Owner action:** run `pnpm db:migrate` and
  `pnpm db:bootstrap` on deploy, then `pnpm --filter @scm/core staff grant --email <you>
  --role admin` once you have signed in.
- Queue depth leaves out pg-boss's own backlog of non-crawl jobs; `/internal/jobs` covers those.
- Follow-ups: a `staff` page once the owner restyles. The owner decided on 2026-12-11 that one
  staff member publishing is enough (no second approver); the audit log stays.

## Amendment (2026-12-11): live rules, venue numbers, verification screens

Owner decisions of 2026-12-11, built in the follow-up PR.

1. **Player card rules are live.** Every player card repository entry point takes
   `rules: PlayerCardRules` (default `PLAYER_CARD_RULES`) and passes the right part to each
   domain call. The API reads `config.get('player_card')` per request (cached 30 s); the worker
   reads it at each `player_stats_refresh` run (roster auto-confirmation, stats, percentiles).
   A rule changes what happens from the next request or run on; facts already stored (a closed
   rating window, a confirmed roster) are not recomputed.
2. **Phone verification is live.** The API's phone routes read `phone_verification` per
   request: code lifetime, attempts, cooldowns, daily caps and the shared limiter budgets
   (a limiter is built from the current budgets; its counters are shared by scope, so a budget
   change applies to the existing window). Deposit acceptance reads
   `requireVerifiedPhoneForDeposits` from the store too; `REQUIRE_VERIFIED_PHONE`, when set,
   still wins (listed as an env override). Tests may still pin a config.
3. **Result disputes** were already live in the API (the appeal window is fixed when the first
   decision is taken). The match sweeper's `finalize` and `settle` commands read no tunable, so
   the worker needs no reader for them.
4. **Venue numbers in the snapshot viewer.** A phone number is shown unmasked only when its
   E.164 form equals a `phone` or `zalo` fact of a live (not merged) venue in venue truth, read
   as `scm_app` like any public venue read. Every other number is masked. The viewer reports
   how many numbers it left visible. The same mask runs over the LLM judge's quotes on the
   verification screen.
5. **Crawl verification config** (ADR 0045) is registered as `crawl_verification` (judge and
   accuracy tunables). The worker reads it at each run; `LLM_JUDGE_DAILY_TOKENS`,
   `LLM_JUDGE_DAILY_COST_MICROS` and `LLM_JUDGE_MAX_VENUES_PER_RUN`, when set, win for the
   judge's budget. The accuracy job and an operator's prior decision both lay the approved
   priors over the store's `venue_truth` (not the code defaults), so "the prior in force" is
   the same number everywhere.
6. **Two screens.** `Verification` shows verdicts per field and kind (counts open the venues
   behind them), each venue's verdicts with the judge's answers and quotes, and the judge's
   daily budget and runs. `Source accuracy` shows the latest weekly precision per source kind
   or family with the change from the week before, the pending prior proposals (operators
   approve or reject; each decision is audited as `source_prior_approved` or
   `source_prior_rejected`), and the priors in force. Both read through T's functions as
   `scm_ops_reader`; decisions go through `decidePriorProposal` as `scm_venue_writer`.
