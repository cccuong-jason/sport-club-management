# 0019. Crawler: queue pipeline on pg-boss, run log, idempotency, its own database role

- Status: Accepted
- Date: 2026-12-03

## Context

Phase 1 needs every football venue in a city, kept fresh. That means discovering venues from
several sources, fetching pages, extracting facts and handing them to the venue truth service
(Task A, `POST /internal/ingest`, contract in `packages/contract/src/venue-ingest.ts`). The work
is long, retried, rate-limited per host and partly paid (Places, LLM). It must be restartable
without double effects and must leave a record of what each run did.

## Decision

- **Shape.** `packages/crawler` (`@scm/crawler`) holds the pipeline, sources, normalizers and
  extractors behind small interfaces (`CrawlStore`, `BlobStore`, `HostLimiter`, `Enqueuer`,
  `IngestSink`, `Extractor`, `SourceAdapter`). It imports only `@scm/contract`, zod and the
  Anthropic SDK; lint forbids `@scm/core` there. `apps/worker` (`@scm/worker`) binds those
  interfaces to Postgres (`@scm/core/crawler`), snapshot storage and pg-boss, and has the CLI.
- **Jobs.** `discover(run[, cell]) -> fetch(ref) -> extract(snapshot) -> emit(candidate)`, plus
  `finalize(run)` (ends the run when nothing is pending, or at its deadline) and
  `recrawl(area, source)` (cron schedules from `config/areas.json`). Payloads are validated with
  Zod on receipt.
- **Queue: pg-boss 12 on Postgres.** It runs on PGlite through its official adapter
  (`fromPglite`, `backend: 'pglite'`), so tests, the CLI dry run and local runs use the real queue
  on the same embedded database as the app tables; no in-memory queue was needed. Every queue
  uses the `exclusive` policy with the job's idempotency key as `singletonKey`: one queued or
  active job per key. Retry limit, delay, exponential backoff and expiry are per queue
  (`QUEUE_OPTIONS`).
- **Idempotency.** Keys: `discover:<run>:<cell|area>`, `fetch:<run>:<source>:<sha(ref)>`,
  `extract:<run>:<snapshot>`, `emit:<sha(candidate)>`. A finished job records its key in
  `crawl_job_keys`; a redelivered job with a recorded key does nothing. Snapshots are
  content-addressed by source ref and bytes, so an unchanged page is stored once.
- **Errors are codes.** Every failure is a `CrawlError(code, retryable)`. Retryable codes
  (`upstream_busy`, `timeout`, `rate_limited`, `llm_rate_limited`, `ingest_unavailable`...) go back
  to the queue while retries remain; others end the job and are counted on the run under their
  code (`reasons`). A run where every job failed and nothing was emitted ends `failed` with the
  most frequent error code as its reason.
- **Run log** (`crawl_runs`, own schema file `crawler-schema.ts`): trigger, dry run, status, stop
  reason, deadline, counters (discovered, pages fetched, snapshots, extracted, candidates,
  emitted, skipped, errors), LLM calls and tokens, budgets, `outcomes` (ingest outcome counts) and
  `reasons` (skip/error code counts). Counters are updated atomically in SQL.
- **Budgets and pacing.** Page budget per run (`pages_fetched < max_pages`, checked in SQL before
  each request), LLM token budget per run (reserve an upper bound before the call, settle with
  real usage after), a run deadline, and per-host spacing through `crawl_host_slots` so several
  worker processes share one rate limit per host.
- **Data access.** Crawler tables are global (not club-owned): venues are public facts, not tenant
  data. They are not in `CLUB_OWNED_TABLES` and have no `club_id`. Instead they get a dedicated
  role: `scm_crawler` may read and write only the four `crawl_*` tables (RLS enabled and forced,
  policy `TO scm_crawler`), `scm_app` has every privilege on them revoked, and `scm_crawler` has
  none on club tables. Integration tests prove both directions. The venue tables themselves
  belong to Task A (ADR 0015 on that branch); the crawler reaches them only through the ingest
  endpoint.

## Consequences

- The crawler can be tested without a database (in-memory store, queue and sink) and end to end
  with PGlite plus real pg-boss, without network (recorded fixtures).
- pg-boss creates its own `pgboss` schema at start; the worker's login role needs to create it
  once (the same owner role that runs migrations).
- A job lost by the queue beyond its retries leaves `jobs_pending` above zero; the run then ends
  at its deadline with reason `deadline`. That is visible, not silent.
- Migrations `0002_crawler.sql` / `0003_crawler_rls.sql` were generated on top of `main`; other
  Phase 1/2 branches also add migrations, so whichever merges later regenerates its numbers.
