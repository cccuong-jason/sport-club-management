# Deployment: database and raw-document storage

Supabase hosts Postgres for now; the code also runs unchanged on any Postgres 16+ with PostGIS
(ADR 0034). This page covers the database and crawl storage only; web, API and worker hosting are
separate (see `docs/status.md`, "Hosting").

## Rules that keep the move cheap

- Services reach the database through `DATABASE_URL` only. No supabase-js, Supabase Auth, Storage
  API, Realtime or `auth.uid()` policies (a test fails if any appears).
- Roles, grants and the `search_path` come from the idempotent bootstrap (`pnpm db:bootstrap`,
  also run by `pnpm db:migrate`), never from clicks in a dashboard.
- PostGIS and pg_trgm may live in `extensions` (Supabase) or `public` (most other hosts).
- The worker, migrations, export and import need a **session or direct** connection. The web app
  and the API may use a **transaction** pooler.

## 1. Create the Supabase project

1. Create a project in the region closest to the users (Singapore, `ap-southeast-1`, for
   Vietnam). Note the project ref and the database password (password manager, never the repo).
2. Dashboard, **Connect**: note three connection strings.

   | Name | Host and port | Mode | Who uses it |
   | --- | --- | --- | --- |
   | Direct | `db.<ref>.supabase.co:5432` | direct (IPv6 unless the IPv4 add-on is on) | migrations, export/import from an IPv6 host |
   | Session pooler | `aws-0-<region>.pooler.supabase.com:5432`, user `postgres.<ref>` | session | worker, migrations, export/import |
   | Transaction pooler | `aws-0-<region>.pooler.supabase.com:6543`, user `postgres.<ref>` | transaction | web, API (serverless or many instances) |

   The code recognizes these hosts and ports; a worker pointed at 6543 refuses to start with
   `session_connection_required`. For any other pooler set `DATABASE_POOL_MODE`.
3. **Data API:** Settings, API: turn the Data API off (or expose no schemas). The bootstrap also
   revokes `anon`, `authenticated` and `service_role` from our tables and default privileges, so
   nothing is reachable through PostgREST even if the Data API is turned back on.

## 2. Enable PostGIS and bootstrap the roles

Nothing needs a click: `pnpm db:migrate` creates `postgis` and `pg_trgm` in the `extensions`
schema if they are missing, creates the `scm_*` roles, grants them to the connecting login, sets
the login's `search_path` and revokes the Data API roles. From a trusted machine with this repo:

```sh
DATABASE_MIGRATION_URL='postgres://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres' \
  pnpm db:migrate
DATABASE_URL='<same session URL>' pnpm db:check
```

`db:check` prints a JSON report and exits 1 on any problem (`extension_missing`,
`extension_not_on_search_path`, `role_missing`, `role_not_granted`, `migrations_behind`,
`migrations_ahead`). Run both again after every deploy that adds migrations; they are idempotent.

Without a shell: paste `packages/core/sql/bootstrap.sql` into the SQL editor (it targets the
`postgres` login), then run the migrations from CI or a trusted machine.

### Optional: one login per service

Sharing `postgres` is simplest. To give each service only its roles, create logins in the SQL
editor (`CREATE ROLE scm_web_login LOGIN PASSWORD '...'`, same for api and worker), then:

```sh
DATABASE_MIGRATION_URL='<session URL as postgres>' \
  pnpm db:bootstrap --web-login scm_web_login --api-login scm_api_login --worker-login scm_worker_login
```

Through the Supabase pooler these logins connect as `scm_web_login.<ref>`. The roles each service
gets: web `scm_app`; API `scm_app`, `scm_venue_writer`, `scm_ops_reader`, `scm_sms_reporter`,
`scm_notifier`, `scm_social_operator`; worker `scm_app`, `scm_venue_writer`, `scm_crawler`, `scm_match_system`,
`scm_notifier`, `scm_scheduler`, `scm_retention`.

## 3. Raw crawl documents (object storage)

Raw pages, JSON and images are stored by sha256, gzip, in a **private** bucket. The database keeps
metadata only.

1. Supabase Storage: create a private bucket `crawl`. Settings, Storage, **S3 connection**: enable
   it and create an access key pair.
2. Worker env:

   ```
   CRAWL_BLOB_STORE=s3
   CRAWL_S3_ENDPOINT=https://<ref>.storage.supabase.co/storage/v1/s3
   CRAWL_S3_REGION=<the project's region, e.g. ap-southeast-1>
   CRAWL_S3_BUCKET=crawl
   CRAWL_S3_ACCESS_KEY_ID=...
   CRAWL_S3_SECRET_ACCESS_KEY=...
   ```

   R2 and MinIO work the same way (R2: `https://<account>.r2.cloudflarestorage.com`, region
   `auto`; MinIO: `us-east-1`). The older `CRAWL_R2_*` names are still read.
3. Retention (`crawl_retention` job, daily 04:15 local time): `CRAWL_RETENTION_SNAPSHOT_DAYS`
   (180), `CRAWL_RETENTION_JOB_KEY_DAYS` (30), `CRAWL_RETENTION_BLOB_GRACE_HOURS` (24).

## 4. Environment per service

| Variable | web | API | worker |
| --- | --- | --- | --- |
| `DATABASE_URL` | transaction pooler (6543) or session | transaction pooler (6543) or session | session pooler (5432) or direct |
| `DATABASE_POOL_MODE` | only for unknown poolers | only for unknown poolers | only for unknown poolers |
| `DB_STARTUP_CHECK` | | `true` (default) | `true` (default) |
| `CRAWL_BLOB_STORE`, `CRAWL_S3_*`, `CRAWL_RETENTION_*` | | | yes |

Migrations run from CI or a release step with `DATABASE_MIGRATION_URL` (session or direct), before
the new API and worker start; their startup check refuses to run against a database that is
behind (`migrations_behind`) or ahead (`migrations_ahead`) of their code.

## 5. Moving to another Postgres (later)

Target: Postgres 16 or newer where `CREATE EXTENSION postgis` and `pg_trgm` are allowed, and a
login with `CREATEROLE` (or a superuser). Client tools: `pg_dump`/`pg_restore` of the newer
major version of the two servers (`PG_DUMP`, `PG_RESTORE` env vars point at specific binaries).

1. **Rehearse** on a copy first: steps 3 to 5 against a scratch target, then `db:check`.
2. **Freeze writes:** stop the worker (scheduler and queue), then the API; put the web app behind
   the host's maintenance page.
3. **Export** from Supabase over the session pooler or direct:

   ```sh
   EXPORT_DATABASE_URL='<Supabase session URL>' pnpm db:export --out ./scm-dump --with-queue
   ```

   One consistent snapshot of our tables (and the pg-boss queue), with a manifest of row counts,
   sequence values, the migration journal, extension versions and checksums.
4. **Import** into the empty target (the database must exist; roles and extensions need not):

   ```sh
   IMPORT_DATABASE_URL='<target URL>' pnpm db:import --from ./scm-dump
   DATABASE_URL='<target URL>' pnpm db:check
   ```

   The import bootstraps roles, runs this checkout's migrations (the dump's migration version must
   match), loads the data in one transaction with triggers off (no outbox side effects), and
   verifies every table's row count, sequence values and the migration journal. It refuses a
   target that already has data (`target_not_empty`).
5. **Raw documents:** keep the Supabase bucket, or copy it (`rclone sync` between the two S3
   endpoints). Object keys are content hashes, so a copy is valid as is; point `CRAWL_S3_*` at
   the new bucket.
6. **Switch** `DATABASE_URL` (and `DATABASE_MIGRATION_URL`) for each service, start the API and
   the worker (their startup checks must pass), then the web app.
7. **Rollback** until new writes happen on the target: point the services back at Supabase.
   After that, a reverse export/import is the way back.

CI rehearses steps 3 and 4 on every pull request: PostGIS 17 in a Supabase-like layout
(`extensions` schema, non-superuser owner, Data API roles) exported and imported into a database
with PostGIS in `public`, then compared table by table.
