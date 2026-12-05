# 0034. Storage portability (Supabase now, any Postgres + PostGIS later) and crawl data at scale

- Status: Accepted
- Date: 2026-12-05

## Context

Production starts on Supabase (managed Postgres 17 with PostGIS) and must be able to move to any
Postgres 16+ with PostGIS (RDS, Neon, Cloud SQL, self-hosted) without a rewrite. Supabase differs
from a plain server in ways that break naive setups:

- The `postgres` login is **not a superuser**. It has `CREATEROLE`, `CREATEDB` and `BYPASSRLS`.
  On Postgres 16+ a non-superuser who creates a role only gets `ADMIN` on it, not `SET`: after our
  migrations (`CREATE ROLE scm_app ...`) the owner cannot `SET LOCAL ROLE scm_app` until it grants
  the role to itself. Every repository call does that `SET LOCAL ROLE`.
- Extensions live in the `extensions` schema, whose `USAGE` is not granted to `PUBLIC`.
- The Data API roles (`anon`, `authenticated`, `service_role`) get default privileges on `public`.
- The shared pooler (Supavisor) answers on 5432 in session mode and on 6543 in transaction mode,
  where consecutive transactions may run on different server sessions and prepared statements
  break.

The crawler also stored raw documents (HTML, JSON, images) in object storage under a key built
from the source reference, and wrote snapshot rows one by one. Raw documents grow without bound,
and nothing ever removed snapshot rows, job keys or bytes.

## Decision

### 1. Portability rules (enforced)

| Rule | Enforced by |
| --- | --- |
| The database is reached through `DATABASE_URL` only. No supabase-js, Supabase Auth, Storage API, Realtime, `auth.uid()` policies or Supabase-only extensions. | `test/portability.test.ts` scans every workspace's dependencies and all code, migrations and scripts. |
| PostGIS and pg_trgm work in `public` or in a separate schema (`extensions` by default). | `search_path` is set per login role by the bootstrap; migrations never qualify extension objects; the PGlite suite runs with extensions in `extensions`, the PostGIS CI job too, and the import target has them in `public`. |
| Roles are creatable by Supabase's non-superuser `postgres` and on plain Postgres. | The bootstrap (below) is idempotent; `portability.int.test.ts` runs it as a non-superuser `CREATEROLE` owner on PGlite and CI runs it on PostGIS 17. |
| The worker needs a session connection. | `assertSessionConnection` at startup: a transaction-mode URL is refused with `session_connection_required`. |
| The web app and the API may use transaction mode. | All state is per transaction (`SET LOCAL ROLE`, `set_config(..., true)`, `pg_advisory_xact_lock`); a test fails on session-level constructs in `packages/core/src` and `apps/api/src`; prepared statements are switched off for transaction-mode URLs (`driverOptions`). |

### 2. Role bootstrap

`pnpm db:bootstrap` (and the same statements inside `pnpm db:migrate`, before and after the
migrations) runs idempotent SQL, also printable as `packages/core/sql/bootstrap.sql` for a SQL
editor:

1. `CREATE SCHEMA IF NOT EXISTS extensions`; each extension is created there only if it is
   installed nowhere yet (an existing `public` install stays where it is).
2. Every `scm_*` role is created `NOLOGIN` if missing.
3. Each service login is granted the roles it uses (web: `scm_app`; api: adds `scm_venue_writer`,
   `scm_ops_reader`, `scm_sms_reporter`, `scm_notifier`, `scm_social_operator`; worker: adds `scm_crawler`,
   `scm_match_system`, `scm_scheduler`, `scm_retention`), checked with `pg_has_role(..., 'SET')`
   on 16+ (`MEMBER` before). Superusers are skipped.
4. `USAGE` on every schema holding our extensions is granted to every `scm_*` role, and checked.
5. `ALTER ROLE <login> SET search_path TO "$user", public, <every schema holding our extensions>`:
   applies at login, through any pooler.
6. The Data API roles lose every privilege on our tables, sequences and functions in `public`,
   and the default privileges that would hand them new ones.

### 3. Connection modes and startup checks

`classifyDatabaseUrl` names the mode from the URL without logging it (`*.pooler.supabase.com`:
6543 transaction, else session; `db.<ref>.supabase.co`: direct; port 6543 or `?pgbouncer=true`:
transaction; `DATABASE_POOL_MODE` overrides). The worker and the API run `assertDatabaseReady`
at start (`DB_STARTUP_CHECK=false` skips it): extensions reachable from the roles' search path,
roles grantable, migrations neither missing nor ahead, and for the worker a session probe
(`set_config(..., false)` must stick across three reads). Failures print codes only:
`extension_missing`, `extension_not_on_search_path`, `role_missing`, `role_not_granted`,
`migrations_missing`, `migrations_behind`, `migrations_ahead`, `session_state_not_kept`. `pnpm
db:check` prints the same report.

### 4. Export and import (the later move)

`pnpm db:export --out <dir> [--with-queue]` takes one consistent snapshot
(`pg_export_snapshot()` in a `REPEATABLE READ` transaction) and runs `pg_dump --data-only` of our
schemas only (`public` tables we own, without extension members such as `spatial_ref_sys`; the
`pgboss` queue optionally), writing a manifest: row counts per table, sequence values, the
migration journal (count, latest, hashes), extension versions and file checksums.
`pnpm db:import --from <dir>` refuses a target that has a journal or a queue already
(`target_not_empty`), bootstraps roles, runs our migrations (so the target's PostGIS layout and
grants are its own), truncates seeded rows, restores the data in one transaction with RLS
forcing and user triggers off (no outbox side effects; both back on in `finally`), analyzes, and
verifies counts, sequences and the migration version against the manifest
(`verification_failed`, `migration_version_mismatch`). Passwords go to the tools through
`PGPASSWORD`, never argv.

### 5. Raw documents out of the database

Raw crawl documents are **content-addressed**: named by the sha256 of their raw bytes, stored
gzip-compressed, checked against their name on every read (`blob_corrupt` otherwise, including a
gzip bomb past 16 MB). `ContentStore` has four implementations: memory (tests, dry runs), disk
(development), Postgres `bytea` (tests and tiny setups; `blob_objects`) and any S3-compatible
store with path-style URLs (Supabase Storage's S3 endpoint, R2, MinIO, AWS S3) through signed
`fetch`. The database keeps metadata only (`crawl_snapshots`: key, source, reference, sha256,
sizes, content type, related keys). `CRAWL_BLOB_STORE=fs|s3|postgres` picks the store
(`CRAWL_S3_*`, with the older `CRAWL_R2_*` names accepted); missing settings fail with
`blob_store_not_configured` naming the variables.

The crawler writes **rows first, then bytes**: one statement upserts a page and its images
(`saveCrawlSnapshots`) and removes any collection mark of their blobs, then the bytes are put
(idempotent). A failure in between fails the job and the retry writes both again.

### 6. Crawl data at scale

- **Batch upserts:** snapshots per document tree (one statement), observations per candidate
  (already the case), job keys and venue sources unchanged (one row per job by nature).
- **Indexes**, each for one query of the retention job: a hash index on `crawl_snapshots.sha256`
  ("is this blob still referenced?", equality only, smaller than a btree on 64 hex characters), a
  btree on `last_seen_at` (expiry, oldest first), a partial GIN (`jsonb_path_ops`) on `related`
  where non-empty ("does a kept page list this image?"), and a BRIN on
  `crawl_job_keys.completed_at` (insert-only, time-ordered).
- **Retention** (`crawl_retention` job, daily 04:15 Asia/Ho_Chi_Minh, as `scm_crawler`):
  snapshot rows not seen for `CRAWL_RETENTION_SNAPSHOT_DAYS` (180) go unless they are the latest
  of their reference or a kept page lists them; blobs no row references any more get a mark in
  the same transaction; marks older than `CRAWL_RETENTION_BLOB_GRACE_HOURS` (24) are locked
  (`FOR UPDATE SKIP LOCKED`), re-checked, and either cleared or their bytes deleted; job keys
  older than `CRAWL_RETENTION_JOB_KEY_DAYS` (30) go. A snapshot write deletes the mark first and
  waits on the collector's row lock, so bytes are never deleted under a row that names them.
- **Social snapshots** (ADR 0033) use the same store and the same protocol: `social_retention`
  (03:45) deletes its expired rows and marks their blobs in the same transaction; it no longer
  deletes bytes by key, because identical bytes may back another snapshot. `crawl_retention`
  (04:15) collects them after the grace period.
- **Observations stay append-only** (ADR 0015). No role gains `DELETE` on them; a test checks
  that `scm_crawler`, `scm_retention` and `scm_venue_writer` are refused. Compacting repeated
  crawl observations is an open question for the owner (below).
- **No partitioning yet:** at the measured sizes the indexes keep every hot query under a
  millisecond, and retention deletes in batches of 1,000. Partitioning `observations` by month
  is the step past roughly 10M rows (same threshold as ADR 0031's retention debt).

### Data model

| Table | Key | Columns | Constraints | Access |
| --- | --- | --- | --- | --- |
| `blob_objects` (new) | `sha256` text | `byte_size`, `stored_size` int, `data` bytea, `created_at` timestamptz | sha256 is 64 hex; sizes non-negative; `octet_length(data) = stored_size` | `scm_crawler` select/insert/delete; forced RLS; `scm_app` none |
| `crawl_blob_gc` (new) | `sha256` text | `marked_at` timestamptz (index) | sha256 is 64 hex | `scm_crawler` (update only for `FOR UPDATE`); forced RLS |
| `crawl_snapshots` | `key` | unchanged; new indexes above | | unchanged |
| `crawl_job_keys` | `key` | unchanged; new BRIN | | unchanged |
| `job_runs`, `scheduled_jobs` | | `job` CHECK gains `crawl_retention` | | unchanged |

Keys are natural (the content hash), so no UUIDs are added; both new tables are projections of
the crawler's state (marks are transient). Migrations 0029 (generated) and 0030 (grants, RLS,
indexes) are additive.

### Measured (synthetic crawl, `pnpm --filter @scm/core bench:crawl`)

100,000 snapshots (every tenth a page listing an image), 100,000 observations over 2,000
venues, 100,000 job keys, 2026-12-05. PGlite: Postgres in WASM, in-process, on the development
host. PostGIS 17: the `postgis/postgis:17-3.5` service of the CI job (a shared GitHub runner,
client over TCP); the job prints the full report in its summary on every run.

| Measure | PGlite | PostGIS 17 (CI) |
| --- | --- | --- |
| Snapshot rows, one statement each (2,000 sample) | 1,290 rows/s | 966 rows/s |
| Snapshot rows, batched upserts of 500 | 18,446 rows/s (14x) | 13,702 rows/s (14x) |
| Recrawl of 10,000 known snapshots (upsert, batches of 500) | 616 ms | 946 ms |
| Observations, batches of 1,000 | 16,955 rows/s | 13,843 rows/s |
| Job keys, batches of 1,000 (100,000) | 1.5 s | 2.0 s |
| Observations of one venue (recompute read), `observations_venue_field_idx` | 0.91 ms | 0.40 ms |
| "Is this blob referenced?", `crawl_snapshots_sha_hash` | 0.17 ms | 0.19 ms |
| "Does a kept page list this snapshot?", `crawl_snapshots_related_gin` | 0.49 ms | 0.53 ms |
| Candidate match by source reference, `venue_sources_source_ref_key` | 0.15 ms | 0.12 ms |
| Job keys past the cutoff | `crawl_job_keys_completed_brin` | same plan |
| Expire 49,910 snapshots and mark their blobs (50 batches) | 24.7 s | 26.4 s |
| Expire 50,000 job keys | 0.45 s | 0.41 s |

Both engines chose the intended index for every lookup above (the report includes the plans).

Sizes at 100k rows (KiB): `crawl_snapshots` 51,152 (pkey 16,968; sha hash 6,200; last seen
1,248; related GIN 320, partial); `observations` 31,384 (idempotency key 11,504); `crawl_job_keys`
9,096 (pkey 4,880; BRIN 24). For comparison, the btree primary key on the similar-length `key` text takes 16,968.
Snapshot rows average about 520 bytes, so a million snapshots is about 0.5 GB of table, while the
documents themselves stay in object storage.

## Consequences

- One code path for Supabase and any other Postgres: moving is `db:export`, `db:bootstrap` +
  `db:import` on the target, a `db:check`, and new connection strings (runbook in
  `docs/engineering/deployment.md`).
- `pnpm db:migrate` needs a session or direct connection; it bootstraps roles itself, so a fresh
  Supabase project needs no manual SQL besides creating the project.
- The CI job `integration (PostGIS, Supabase layout)` runs migrations twice, `db:check`, the
  whole core integration suite, an export/import into a database with PostGIS in `public`, and
  the benchmark, against `postgis/postgis:17-3.5` with a non-superuser owner. The PGlite job stays.
- Snapshot keys stay as they were (source reference + content), so existing rows remain valid;
  their bytes in the older layout (`crawl/<source>/<hash>.<ext>`) are not read any more. No
  production crawl data existed, so nothing is migrated.
- Raw documents older than the snapshot retention are gone; facts keep their source reference
  and evidence hash, only the bytes behind an old evidence key disappear.
- Open question: whether repeated identical crawl observations may be compacted (it would need a
  carve-out from the append-only rule and a proof that truth does not change).
