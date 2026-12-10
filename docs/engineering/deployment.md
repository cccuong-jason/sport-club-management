# Deployment

Where each part runs (ADR 0034, ADR 0042):

| Part | Runs on | Section |
| --- | --- | --- |
| Postgres + PostGIS | Supabase (Singapore); any Postgres 16+ with PostGIS later | 1-5 |
| API and worker | One VPS with Docker: Caddy (TLS) -> API, worker, images from GHCR | 6-8 |
| Web | Vercel (production and preview deploys) | 9 |
| Lab performance gate | GitHub Actions, Lighthouse CI on every PR | 10 |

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

Migrations run once per deploy from the worker image (`deploy.sh`, section 6) with
`DATABASE_MIGRATION_URL` or the worker's session `DATABASE_URL`, before the new API and worker start; their startup check refuses to run against a database that is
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

## 6. API and worker on a VPS (ADR 0042)

Files: `deploy/compose.yml` (Caddy, API, worker, a `migrate` one-off), `deploy/Caddyfile`,
`deploy/deploy.sh`, and four env templates with names and comments only. Images:
`ghcr.io/cccuong-jason/sport-club-management-api` and `-worker`, tagged `sha-<commit>` (and
`main`) by CI on every push to main.

### One-time setup of the VPS

1. **Host:** Ubuntu 24.04 LTS or Debian 12, 2 vCPU / 4 GB RAM or more (the worker parses the
   350 MB OSM extract at about 240 MB RSS; Chromium needs room when social crawling is on),
   20 GB disk or more. Install Docker Engine and the compose plugin from Docker's apt
   repository. Open ports 22, 80 and 443 only (`ufw allow 22,80,443/tcp && ufw allow 443/udp`).
2. **Deploy user:** `adduser --disabled-password deploy && usermod -aG docker deploy`. Create
   an SSH key pair for CI on your own machine (`ssh-keygen -t ed25519 -f scm-deploy -C ci`),
   put `scm-deploy.pub` into `/home/deploy/.ssh/authorized_keys`. The `docker` group is
   root-equivalent: this key may only be used by the deploy job.
3. **Directory:** `sudo install -d -o deploy -g deploy -m 750 /opt/scm`.
4. **DNS:** an A (and AAAA) record for the API host, e.g. `api.<domain>`, pointing at the VPS.
   Caddy requests the certificate on first start; it fails until DNS resolves.
5. **Env files** in `/opt/scm`, as the deploy user, from the templates in `deploy/` (copy them
   over or paste them; never commit filled files):

   | File on the server | Template | Holds |
   | --- | --- | --- |
   | `.env` | `compose.env.example` | `API_DOMAIN`, `ACME_EMAIL` (and optionally `SCM_IMAGE_REGISTRY`) |
   | `api.env` | `api.env.example` | API: transaction-pooler `DATABASE_URL` (6543), Clerk secret, internal tokens, SMS, VAPID, Sentry |
   | `worker.env` | `worker.env.example` | Worker: session-pooler `DATABASE_URL` (5432), `INGEST_URL=http://api:4000`, the same `INTERNAL_SERVICE_TOKEN`, crawl storage (S3), sources |

   `chmod 600 api.env worker.env`. Every variable is described in its template; empty means
   the default or "off". Values shared between the two files: `INTERNAL_SERVICE_TOKEN`,
   `VAPID_*`, `SMS_*`/`ESMS_*`.
6. **Database:** sections 1-2 above (Supabase project, Data API off). Migrations run from the
   deploy itself; nothing else to run by hand.
7. **GitHub:** repository Settings, Secrets and variables, Actions (or the `production`
   environment, which the deploy job uses; add required reviewers there if wanted):

   | Secret | Value |
   | --- | --- |
   | `DEPLOY_HOST` | VPS host name or IP |
   | `DEPLOY_USER` | `deploy` |
   | `DEPLOY_SSH_KEY` | the private key `scm-deploy` (whole file) |
   | `DEPLOY_SSH_KNOWN_HOSTS` | output of `ssh-keyscan -t ed25519 <host>`, checked against the host's fingerprint |
   | `DEPLOY_PORT` | optional, default 22 |
   | `DEPLOY_PATH` | optional, default `/opt/scm` |

   Without the first four the deploy job skips cleanly and main still builds and pushes images.
   The GHCR packages may stay private: the deploy job logs the VPS in with its own short-lived
   token for each pull and logs out again.

### Every deploy (automatic on main)

`images.yml` builds both images, runs the compose smoke test (section 7), pushes them, then the
`deploy` job copies `compose.yml`, `Caddyfile` and `deploy.sh` to the VPS and runs
`./deploy.sh sha-<commit>`, which:

1. checks the files and `docker compose config`;
2. pulls the API, worker and migrate images for the tag;
3. **runs the migrations once** (`docker compose --profile ops run --rm migrate`: role and
   extension bootstrap, then Drizzle migrations; idempotent) while the old containers still serve,
   which is safe because migrations are additive;
4. starts the new API and waits until it is healthy, then the worker until it logs
   `worker_started`, then Caddy;
5. records the tag in `.deploy/history`. If step 4 fails it starts the previous tag again
   (startup check off, see below) and exits 1, so the job is red.

By hand on the VPS: `cd /opt/scm && ./deploy.sh sha-<commit>` (after a `docker login ghcr.io`
if the packages are private), `./deploy.sh --status`.

### Rollback

**Rollback is the previous image tag:** `./deploy.sh --rollback` starts the tag before the
current one, without migrating. If a migration ran in between, the older code still works (the
schema only grew) but its startup check would refuse with `migrations_ahead`, so the rollback
runs with `DB_STARTUP_CHECK=false`. The next forward deploy turns the check back on. To go back
further: `./deploy.sh sha-<older commit>` (this one migrates, which is a no-op for an older tag).
A migration that removes or rewrites data needs its own plan before it ships; none does today.

### Operations

| Task | Command (in `/opt/scm`) |
| --- | --- |
| Status and tags | `./deploy.sh --status` |
| Logs (rotated at 5 x 20 MB per container) | `docker compose logs -f --tail 100 api worker` |
| Database check | `docker compose run --rm worker db-check` |
| One crawl by hand | `docker compose run --rm worker crawl --area <id> --source osm_extract` |
| Dry-run crawl (in-memory database) | `docker compose run --rm worker crawl --area <id> --source osm --dry-run` |
| Grant roles to per-service logins | `docker compose run --rm worker db-bootstrap --web-login ... --api-login ... --worker-login ...` |
| Chromium works | `docker compose run --rm worker browser-check` |
| Restart the worker | `docker compose restart worker` (graceful: 60 s to finish jobs) |

- **Health:** `https://<API_DOMAIN>/health` (API up) and `https://<API_DOMAIN>/health/jobs`
  (scheduler: 503 when a job is late or failing). Point the uptime monitor at `/health/jobs`.
  The worker container's own health check reads the same endpoint.
- **Volumes:** `scm_crawl_cache` (`CRAWL_CACHE_DIR`: the OSM extract and Common Crawl scans,
  about 1 GB, safe to delete: it is downloaded again), `scm_worker_data` (fs blob store and
  retention archive when those are used; production uses S3), `scm_caddy_data` (certificates:
  keep it, Let's Encrypt rate-limits re-issues).
- **Social sources** (ADR 0033), when switched on: copy the browser profile directory to the
  VPS (mode 0700, owned by uid 1000, the image's `node` user), mount it into the worker with a
  `compose.override.yml` next to `compose.yml` (`services.worker.volumes: ["./social:/social"]`)
  and set `SOCIAL_BROWSER_PROFILE_DIR=/social/profiles`, `SOCIAL_TARGETS_FILE=/social/targets.json`
  in `worker.env`. Chromium (headless shell) is in the worker image already.
- **Upgrading Node or Caddy:** change the tag and digest together (`Dockerfile`
  `ARG NODE_IMAGE`, `deploy/compose.yml`), let CI build and smoke-test it.

## 7. CI: images and the compose smoke test

`images.yml`, on every PR and push to main, builds both images and runs
`.github/ci/compose-smoke.sh` against `deploy/compose.yml` plus `.github/ci/compose.smoke.yml`
(PostGIS 17 instead of Supabase, a fixture server instead of Overpass). It goes through
`deploy.sh` itself: two deploys (migrations twice), HTTPS through Caddy's local CA, the HTTP
redirect, `/health/jobs` with the worker's jobs registered, `db-check`, non-root users, Chromium
only in the worker image, log rotation, a dry-run crawl on the fixtures, a real crawl from the
worker through the API's ingest into PostGIS, then a rollback and a deploy forward. Image sizes
and the counts go to the job summary.

## 8. Environment templates

`deploy/compose.env.example`, `api.env.example`, `worker.env.example` and `vercel.env.example`
list every variable with a comment and **no values**. `pnpm verify` runs a check
(`tooling/ci`, `pnpm --filter @scm/ci env-docs`) that fails when code reads a variable no
template documents, when a template lists one nothing reads, or when a template line has a value.
A new variable therefore lands in the right template in the same PR. Variables only tests read
are listed in `tooling/ci/src/env-docs-config.ts` with a reason.

## 9. Web on Vercel (production and previews)

Project settings (owner, once):

| Setting | Value |
| --- | --- |
| Project name | rename from the old team name (ADR 0012) |
| Framework preset | Next.js |
| Root Directory | `apps/web` (previews fail until this is set) |
| Include files outside the Root Directory | enabled (the workspace packages live there) |
| Install Command | default (Vercel detects pnpm from the root `pnpm-lock.yaml`) |
| Build Command | default, `apps/web/vercel.json` sets `npm run build` (`next build`) |
| Node.js version | 22.x |
| Ignored build step | none |

Environment variables: `deploy/vercel.env.example` lists every one with its scope. For
**Preview**: the Clerk development instance keys (`pk_test_`/`sk_test_`), a separate preview
database or Supabase branch (never production data) or none at all (signed-in pages then fail,
public pages work), and a different `VOTE_ENC_KEY`. `NEXT_PUBLIC_*` values are inlined into the
browser bundle at build time and must be public.

CI proves the build needs nothing secret: the Lighthouse job builds the web app with only the
`NEXT_PUBLIC_*` names of `vercel.env.example` plus process plumbing
(`pnpm --filter @scm/ci public-env-build`), refusing to run when a `.env*` file would be loaded.

## 10. Lighthouse CI

`lighthouse.yml`, on every PR: that public-env build, served by `next start` on a seeded PGlite
database with the test-only sign-in, measured by Lighthouse CI (`@lhci/cli` 0.16.1, exact pin,
own lockfile in `tooling/lighthouse`, licence allowlist checked before it runs), three mobile
runs per page. The job summary shows LCP, TBT (lab proxy for INP), CLS and transferred JS per
page against the DESIGN.md budgets and the stored baseline; results are a workflow artifact.

- **Add a page:** an entry in `tooling/lighthouse/config.json` (`id`, `path`, Next `route`,
  `auth` null or `e2e_admin`/`e2e_member`), and its data in `apps/web/e2e/seed.ts`. Its JS budget
  follows its route in `apps/web/bundle-budgets.json` (add public routes to `publicRoutes`).
- **The ratchet:** over budget fails only past the baseline plus tolerance. A page without a
  baseline is reported, not failed. To record or lower baselines, download the `lighthouse`
  artifact of a green run into `.lighthouseci/` and run
  `pnpm --filter @scm/ci lighthouse baseline` (values only go down; `--reset` raises them and
  needs a reason in the PR). The report's proposed baseline is also in the artifact
  (`proposed-baseline.json`).
