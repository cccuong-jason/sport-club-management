# Deployment

Where each part runs (ADR 0034, ADR 0042). Three supported modes: Supabase + VPS + Vercel
(sections 1-10), or everything on one machine of the owner's behind a Cloudflare tunnel
(section 11, ADR 0049, the current production plan).

| Part | Runs on | Section |
| --- | --- | --- |
| Postgres + PostGIS | Supabase (Singapore); any Postgres 16+ with PostGIS later | 1-5 |
| API and worker | One VPS with Docker: Caddy (TLS) -> API, worker, images from GHCR | 6-8 |
| Web | Vercel (production and preview deploys) | 9 |
| Lab performance gate | GitHub Actions, Lighthouse CI on every PR | 10 |
| All of the above on the owner's machine | PostGIS, API, worker, web, Cloudflare tunnel, backups; pull-based deploy | 11 |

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
gets: web `scm_app`, `scm_host_stats`; API `scm_app`, `scm_host_stats`, `scm_venue_writer`, `scm_ops_reader`, `scm_sms_reporter`,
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
   | `api.env` | `api.env.example` | API: transaction-pooler `DATABASE_URL` (6543), Clerk secret, internal tokens, SMS, VAPID, FCM service account, Sentry |
   | `worker.env` | `worker.env.example` | Worker: session-pooler `DATABASE_URL` (5432), `INGEST_URL=http://api:4000`, the same `INTERNAL_SERVICE_TOKEN`, crawl storage (S3), sources |

   `chmod 600 api.env worker.env`. Every variable is described in its template; empty means
   the default or "off". Values shared between the two files: `INTERNAL_SERVICE_TOKEN`,
   `VAPID_*`, `FCM_SERVICE_ACCOUNT_JSON`, `SMS_*`/`ESMS_*`.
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
| Exa: planned queries and cost, no call (ADR 0058) | `docker compose run --rm worker crawl --source exa --dry-run` |
| Exa: paid run, Ho Chi Minh City and Ha Noi, within the caps | `docker compose run --rm worker crawl --source exa` |
| Grant roles to per-service logins | `docker compose run --rm worker db-bootstrap --web-login ... --api-login ... --worker-login ...` |
| Chromium works | `docker compose run --rm worker browser-check` |
| Try Overture without writing (ADR 0073) | `docker compose run --rm worker crawl --area provinces --sources osm_extract,overture --dry-run` |
| Games from other sites on, off, or how it stands (ADR 0074) | `docker compose run --rm worker external-games on` (`off`, `status`) |
| LLM judge now (section 11.6) | `docker compose run --rm worker judge --limit 50` (`--top 20`, `--golden`) |
| Restart the worker | `docker compose restart worker` (graceful: 60 s to finish jobs) |

- **Health:** `https://<API_DOMAIN>/health` (API up) and `https://<API_DOMAIN>/health/jobs`
  (scheduler: 503 when a job is late or failing). Point the uptime monitor at `/health/jobs`.
  The worker container's own health check reads the same endpoint.
- **Volumes:** `scm_crawl_cache` (`CRAWL_CACHE_DIR`: the OSM extract, Common Crawl scans and Overture's venues,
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

The same job builds the `web` image (with the `NEXT_PUBLIC_*` repository variables, section 11)
and runs `.github/ci/selfhost-smoke.sh`: the real `install.sh` into a temporary directory (twice;
env files 0600, no secret printed), two deploys through the self-host overlay with PostGIS
initialised by `db-init.sh` (the `scm` login is checked: not superuser, owns every table,
extensions in `extensions`), the API and web app over the compose network as the tunnel reaches
them, no host port and the limits on every container, a real crawl, `backup.sh`, a restore into a
scratch database with equal counts, and a rollback of api, worker and web. The tunnel is not
started in CI. Every script under `deploy/` and `.github/ci/` passes shellcheck; the decision
logic of `pull-deploy.sh`, the backup rotation, the installer and `deploy.sh`'s exit codes are
unit-tested with fakes (`tooling/ci/test/selfhost-scripts.test.ts`).

## 8. Environment templates

`deploy/compose.env.example`, `api.env.example`, `worker.env.example` and `vercel.env.example`
list every variable with a comment and **no values**. `pnpm verify` runs a check
(`tooling/ci`, `pnpm --filter @scm/ci env-docs`) that fails when code reads a variable no
template documents, when a template lists one nothing reads, or when a template line has a value.
A new variable therefore lands in the right template in the same PR. Variables only tests read
are listed in `tooling/ci/src/env-docs-config.ts` with a reason. The compose template also covers
the self-host overlay's interpolations and the `.env` settings the deploy scripts read
(`$(dotenv_get NAME)`). The self-host mode adds `deploy/selfhost/{db,tunnel,backup}.env.example`
(checked against the scripts that read them in `deploy-files.test.ts`); its `web.env` is made
from `vercel.env.example`.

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

## 11. Self-host on your own machine (ADR 0049)

Everything runs on one Linux machine behind NAT (today the owner's laptop): PostGIS, the API,
the worker, the web app, a Cloudflare tunnel (the only way in: no inbound port, no public IP)
and nightly backups. The machine **pulls** each release; GitHub never reaches it and no
self-hosted runner exists (the repository is public).

Two ingress modes, both through the tunnel (`INGRESS` in `~/scm-prod/.env`, ADR 0050):

| Mode | Needs | Public URLs | How requests arrive |
| --- | --- | --- | --- |
| `workers-vpc` (default) | a Cloudflare account, no domain | `https://scm-web.<sub>.workers.dev`, `https://scm-api.<sub>.workers.dev` | two edge Workers (`apps/edge`) forward to `web:3000` / `api:4000` through Workers VPC services; the tunnel has no public hostname |
| `cloudflared-hostname` | a domain on Cloudflare | `https://<site>`, `https://api.<site>` | public hostnames of the tunnel, straight to the services |

| Piece | Where |
| --- | --- |
| Compose | `deploy/compose.yml` + overlay `deploy/selfhost/compose.yml` (`COMPOSE_FILE` in `.env`), project `scm-prod` (`COMPOSE_PROJECT_NAME`), no fixed container names, no host port |
| Services | `db` (PostGIS 17), `api`, `worker`, `web`, `cloudflared`; one-offs `migrate`, `backup`, `backup-upload` |
| Limits | at most 4 CPUs and 12 GB together, worker the largest (table in the overlay header and ADR 0049) |
| Deploy directory | `~/scm-prod` (outside any git checkout), made by `deploy/selfhost/install.sh` |
| Timers (`systemd --user`) | `scm-deploy` every 5 min (`selfhost/pull-deploy.sh`), `scm-backup` nightly 03:30 Vietnam time |
| Images | `ghcr.io/cccuong-jason/sport-club-management-{api,worker,web}:sha-<commit>` |

Requirements: Ubuntu 24.04 (or any systemd Linux), Docker Engine with the compose plugin v2.24
or newer, `curl`, `jq`, `flock` (all present on Ubuntu 24.04), outbound UDP 7844 (the tunnel's
QUIC; Workers VPC needs it), and a Cloudflare account (free plan). The domain only for
`cloudflared-hostname`. Other stacks on the same Docker host are fine: the project name is
`scm-prod`, containers get compose's generated names, and nothing binds a host port.

### 11.1 One-time sudo block (the owner, once)

Exactly these, as the owner (user `team`); nothing else needs root:

```sh
# Docker without sudo for this user (the docker group is root-equivalent: keep the user private)
sudo usermod -aG docker team
# Keep the user's systemd manager (and its timers) running without a login session, also at boot
sudo loginctl enable-linger team
# Closing the lid must not suspend the machine, on battery or on power
sudo mkdir -p /etc/systemd/logind.conf.d
printf '[Login]\nHandleLidSwitch=ignore\nHandleLidSwitchExternalPower=ignore\n' |
  sudo tee /etc/systemd/logind.conf.d/scm-no-lid-suspend.conf
# Never sleep, suspend or hibernate
sudo systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target suspend-then-hibernate.target
```

Then log out and in again (or reboot) so the `docker` group applies; the lid setting takes effect
at the next reboot. Check: `docker info` works without sudo, `loginctl show-user team -p Linger`
says `yes`.

### 11.2 Cloudflare: tunnel and ingress

**Tunnel (both modes).** Dashboard: Zero Trust, Networks, Tunnels, Create a tunnel, type
Cloudflared, name `scm-home`. On "Install connector" copy only the token (the long string after
`--token`); do not run the install command shown there (the stack runs the connector, image
`cloudflare/cloudflared` 2026.11.2, newer than the 2025.7.0 Workers VPC needs). Note the tunnel
id. Put the token into `~/scm-prod/tunnel.env` (`TUNNEL_TOKEN=`, after 11.4 created the file).

**Mode `workers-vpc` (default, no domain).** Skip the "public hostnames" step of the tunnel: it
has none, so nothing reaches the services except the two Workers bound to them.

1. Two VPC services on the tunnel (dashboard: Workers VPC, VPC Services, Create; or wrangler).
   cloudflared resolves the host names with its container's resolver, Docker's DNS, so the
   compose service names work:

   ```sh
   npx wrangler@4.173.1 login                      # once, on a machine with a browser
   npx wrangler@4.173.1 vpc service create scm-web --type http --tunnel-id <tunnel id> --hostname web --http-port 3000
   npx wrangler@4.173.1 vpc service create scm-api --type http --tunnel-id <tunnel id> --hostname api --http-port 4000
   ```

   Each prints a service id. If requests later fail with a DNS error, recreate them with
   `--resolver-ips 127.0.0.11` (Docker's resolver inside the cloudflared container).
2. Deploy the edge Workers from a checkout (`pnpm install` first). The script fills the ids into
   `apps/edge/wrangler.jsonc` and runs `wrangler deploy --env web` and `--env api`; never run by
   CI. `--dry-run` bundles and checks without uploading:

   ```sh
   EDGE_WEB_VPC_SERVICE_ID=<id> EDGE_API_VPC_SERVICE_ID=<id> pnpm --filter @scm/edge run deploy
   ```

   They come up as `scm-web.<sub>.workers.dev` and `scm-api.<sub>.workers.dev`, where `<sub>`
   is the account's workers.dev subdomain (Workers & Pages, the right-hand panel). Redeploy only
   when `apps/edge` changes.
3. Tell the installer the subdomain (11.4): `deploy/selfhost/install.sh --workers-subdomain <sub>`.

The Workers forward every request to the service as it came (method, path, query, cookies,
body streamed both ways), keep the public host as the Host header, set `X-Forwarded-Host`,
`X-Forwarded-Proto: https` and `X-Forwarded-For` / `X-Real-IP` from Cloudflare's
`CF-Connecting-IP` (client-sent forwarding headers are dropped), strip hop-by-hop headers, refuse
WebSocket upgrades (501) and bodies over 6 MiB (site) or 1 MiB (API) with 413, mark responses
to requests with credentials `private, no-store`, and answer 502 when the tunnel is down. Free
plan limits: 100,000 requests a day per account across both Workers (every page load is several
requests, static files included: no edge cache on workers.dev) and 10 ms CPU per request (the
proxy uses a fraction of it). Past the daily limit requests fail until midnight UTC: move to
your own domain (11.10) before traffic gets near it.

**Mode `cloudflared-hostname` (your own domain).** The domain must use Cloudflare's name
servers. In the tunnel, Public hostnames:

| Public hostname | Service |
| --- | --- |
| `<site>` | `HTTP` `web:3000` |
| `api.<site>` | `HTTP` `api:4000` |

Cloudflare creates the proxied DNS records itself. Under SSL/TLS, Edge Certificates, turn on
"Always Use HTTPS". Then `deploy/selfhost/install.sh --ingress cloudflared-hostname --web-url
https://<site>` (the API defaults to `https://api.<site>`; `--api-url` to change it).

**API instead of the dashboard** (an API token with Account, Cloudflare Tunnel, Edit; for the
hostname mode also Zone, DNS, Edit):

```sh
A=<account id>
read -rsp 'Cloudflare API token: ' T; echo     # typed, not kept in the shell history
H=(-H "Authorization: Bearer $T" -H 'Content-Type: application/json')
ID=$(curl -s "${H[@]}" -X POST "https://api.cloudflare.com/client/v4/accounts/$A/cfd_tunnel" \
  --data '{"name":"scm-home","config_src":"cloudflare"}' | jq -r .result.id)
echo "tunnel id: $ID"
# The connector token, straight into tunnel.env (after 11.4 created it; sed keeps its mode 0600)
tok=$(curl -s "${H[@]}" "https://api.cloudflare.com/client/v4/accounts/$A/cfd_tunnel/$ID/token" | jq -r .result)
sed -i "s|^TUNNEL_TOKEN=.*|TUNNEL_TOKEN=$tok|" ~/scm-prod/tunnel.env; unset tok
# cloudflared-hostname only: ingress rules and DNS records (Z = the zone id)
curl -s "${H[@]}" -X PUT "https://api.cloudflare.com/client/v4/accounts/$A/cfd_tunnel/$ID/configurations" \
  --data '{"config":{"ingress":[{"hostname":"<site>","service":"http://web:3000"},{"hostname":"api.<site>","service":"http://api:4000"},{"service":"http_status:404"}]}}'
for name in '<site>' 'api.<site>'; do
  curl -s "${H[@]}" -X POST "https://api.cloudflare.com/client/v4/zones/$Z/dns_records" \
    --data "{\"type\":\"CNAME\",\"name\":\"$name\",\"content\":\"$ID.cfargotunnel.com\",\"proxied\":true}"
done
unset T
```

`/health` and `/health/jobs` on the API origin stay public for an uptime monitor.

### 11.3 R2: buckets and tokens (optional, recommended)

Cloudflare dashboard, R2: note the account id; the S3 endpoint is
`https://<account id>.r2.cloudflarestorage.com`, region `auto`. Create three buckets and one
API token per bucket (R2, Manage R2 API Tokens, Object Read & Write, "Apply to specific buckets
only"):

| Bucket | Holds | Env file and names | Public? |
| --- | --- | --- | --- |
| `scm-crawl` | raw crawl documents (ADR 0034) | `worker.env`: `CRAWL_BLOB_STORE=s3`, `CRAWL_S3_ENDPOINT`, `CRAWL_S3_BUCKET`, `CRAWL_S3_ACCESS_KEY_ID`, `CRAWL_S3_SECRET_ACCESS_KEY`, `CRAWL_S3_REGION=auto` | no |
| `scm-uploads` | club logos and photos | `web.env`: `R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_PUBLIC_URL` (a custom domain on the bucket, e.g. `https://files.<site>`) | read via its custom domain |
| `scm-backups` | nightly database dumps | `backup.env`: `BACKUP_S3_BUCKET`, `BACKUP_S3_ENDPOINT`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY` | no |

Left empty, each falls back to local disk: the `worker_data`, `web_uploads` and `backups`
volumes. Then a lost disk loses that data too.

### 11.4 Install

From a checkout of the repository (any directory; the deploy directory is separate):

```sh
git pull
deploy/selfhost/install.sh                              # first run: workers-vpc, URLs not known yet
deploy/selfhost/install.sh --workers-subdomain <sub>    # once the edge Workers exist (11.2)
# own domain instead: deploy/selfhost/install.sh --ingress cloudflared-hostname --web-url https://<site>
```

Idempotent and safe to re-run after a pull (also `--dir <path>`, `--no-systemd`).

It copies the files listed in `deploy/selfhost/files.txt` into `~/scm-prod`, creates `.env`,
`db.env`, `api.env`, `worker.env`, `web.env`, `tunnel.env` and `backup.env` (mode 0600) from the
templates, generates the database passwords, `INTERNAL_SERVICE_TOKEN`, `INTERNAL_OPERATOR_TOKENS`
(`owner:<token>`), `SMS_WEBHOOK_TOKEN`, `VENUE_CLAIM_CODE_SECRET`, `PHONE_VERIFICATION_SECRET`,
`SEO_REVALIDATE_SECRET` and `VOTE_ENC_KEY`, sets `DATABASE_URL` (`postgres://scm:...@db:5432/scm`),
`INGEST_URL` and `SEO_REVALIDATE_URL` to the internal addresses, installs and starts the two
timers, checks whether the images can be pulled anonymously, and prints what is left. It never
prints a secret and never overwrites a value that is set, except the ones it owns: from the two
public origins (`PUBLIC_WEB_URL`, `PUBLIC_API_URL` in `.env`) it sets `NEXT_PUBLIC_APP_URL`
(`api.env`, `web.env`), the first entry of `CLERK_AUTHORIZED_PARTIES` (`api.env`; further
origins you add stay) and `SMS_CALLBACK_BASE_URL` (`api.env`, `worker.env`), and in `.env`
`INGRESS`, `COMPOSE_FILE` (files you appended stay), `SCM_SERVICES` and `COMPOSE_PROJECT_NAME`.
Change the URLs by running it again with new options, not in the service files.

Fill in with an editor (`nano ~/scm-prod/api.env`):

| File | Name | Needed |
| --- | --- | --- |
| `tunnel.env` | `TUNNEL_TOKEN` | yes |
| `api.env`, `web.env` | `CLERK_SECRET_KEY` (`sk_test_` of a development instance on workers.dev; `sk_live_` with your own domain) | yes, for sign-in |
| `worker.env` | `CRAWLER_CONTACT_URL`, `OVERPASS_URL` | recommended |
| `worker.env` | `ANTHROPIC_API_KEY` (or the `LLM_*` set, ADR 0045) | optional |
| `worker.env`, `web.env`, `backup.env` | R2 (11.3) | optional |
| `api.env`, `worker.env` | `VAPID_*`, `FCM_SERVICE_ACCOUNT_JSON`, `ESMS_*`, `SMS_*`, `SENTRY_DSN` | optional |

**GitHub repository variables** (Settings, Secrets and variables, Actions, Variables; public
values only): `NEXT_PUBLIC_APP_URL` (the site origin the installer printed),
`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`,
`NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in`, `NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up`, optionally
`NEXT_PUBLIC_SENTRY_DSN`, `NEXT_PUBLIC_POSTHOG_KEY`, `NEXT_PUBLIC_POSTHOG_HOST`. Next inlines them
into the web image at build time, so after setting or changing one, re-run the latest Images
workflow run on main (Actions, Images, Re-run all jobs). Without them the web app builds in
fallback mode (sign-in shows a setup notice).

**Clerk:** a production instance needs a domain you own (DNS records on it), so on workers.dev
use a development instance (`pk_test_` / `sk_test_`; fine for a small closed group, with Clerk's
development limits) and switch to production with the domain (11.10). Add the site origin as
the home URL and allowed origin.

**GHCR access:** the install output lists any image that cannot be pulled anonymously. The API
and worker packages are public today; a web package pushed for the first time may be private.
Either make it public on GitHub (the package's settings, an owner decision) or log Docker in
with a read-only token: GitHub, Settings, Developer settings, Personal access tokens (classic),
scope `read:packages` only, then `docker login ghcr.io -u <github user>` and paste the token
(stored in `~/.docker/config.json`).

### 11.5 First deploy

The timer deploys by itself once the files are complete (it backs off up to an hour while they
are not). To deploy now:

```sh
~/scm-prod/selfhost/pull-deploy.sh --force      # the newest main commit whose Images run passed
```

It downloads the deploy files at that commit and runs `./deploy.sh sha-<commit>`: pull, the
database's first start (`selfhost/db-init.sh` creates the `scm` login, its database and the
`extensions` schema), migrations once, then api, worker, web and the tunnel, with the health
gate and automatic rollback of section 6. Check `<PUBLIC_API_URL>/health` and `<PUBLIC_WEB_URL>`
(both in `~/scm-prod/.env`).

**Staff grant** (ops portal, ADR 0044): sign in on the site once, then

```sh
cd ~/scm-prod && export SCM_IMAGE_TAG=$(tail -n 1 .deploy/history)
docker compose run --rm worker staff grant --email <you> --role admin
```

### 11.6 Operations

Run in `~/scm-prod`. Ad-hoc `docker compose` commands need the deployed tag:
`export SCM_IMAGE_TAG=$(tail -n 1 .deploy/history)`.

| Task | Command |
| --- | --- |
| Status and tags | `./deploy.sh --status` |
| Deploy log, backup log | `journalctl --user -u scm-deploy -n 50`, `journalctl --user -u scm-backup -n 50` |
| Timers | `systemctl --user list-timers 'scm-*'` |
| What would deploy now | `selfhost/pull-deploy.sh --dry-run` |
| Pause or resume auto-deploy | `systemctl --user stop scm-deploy.timer` / `systemctl --user start scm-deploy.timer` |
| Container logs (5 x 20 MB each) | `docker compose logs -f --tail 100 api worker web cloudflared` |
| SQL shell | `docker compose exec db psql -U postgres -d scm` |
| Database check, one crawl, Chromium | `docker compose run --rm worker db-check` (and `crawl ...`, `browser-check`, section 6) |
| LLM judge now, golden set, top venues (below) | `docker compose run --rm worker judge --golden --limit 20` (and `--top 20`, `--limit 50`) |
| Resource use | `docker stats --no-stream` |
| Disk use of volumes | `docker system df -v` |

**LLM judge by hand** (ADR 0045): the daily job runs at 04:30. Before paying for credits, prove
the free model on the golden set and on the best-documented venues, then judge the rest:

```sh
cd ~/scm-prod && export SCM_IMAGE_TAG=$(tail -n 1 .deploy/history)
# 1. The golden set: judge the hand-labelled venues found in the database, record nothing,
#    print per field supported+correct / supported+wrong / contradictions / abstentions.
docker compose run --rm worker judge --golden --limit 20
# 2. The venues with the most evidence (most source families and snapshots, named first),
#    in Ha Noi and Ho Chi Minh City unless --area says otherwise.
docker compose run --rm worker judge --top 20
# 3. The most urgent venues (the job's order), optionally per area.
docker compose run --rm worker judge --limit 50 --area ha-noi,ho-chi-minh-city
```

Every mode is the job's own code: the same budgets, pacing and config, and the job's lease, so
it exits 3 (`lease_held`) while the scheduled run is in progress, and the job skips while this
one runs. Runs are logged with trigger `cli` (`golden` for the evaluation). `--area` takes
province or city ids, comma separated (`judge --list-areas`). Answers are cached: running the
golden evaluation again replays them without calls (and the real judge reuses them for the same
question), so it can be resumed the next day after a rate-limit stop. The evaluation writes no
verdict and no observation; it charges the daily budget like any run. It prints its report as
JSON on stdout and a table on stderr. A `--top` or `--limit` run prints the run's counters as
JSON. Exit 0 when the run finished or stopped on a budget or a rate limit (`stopReason`), 1
when it failed or no model is configured, 2 on a usage error.

With an OpenRouter free model (`LLM_MODEL=...:free`) set `LLM_MIN_CALL_INTERVAL_MS=3500` in
`worker.env`: about 20 requests a minute. The free tier caps a day at 50 requests (1000 after
buying 10 USD of credits), and the scheduled run uses the same key: keep `--limit`/`--top` at
20 or so, and pause the 04:30 run while evaluating if needed. Over the cap the run stops with
`rate_limited` and the next one goes on. Free models cost 0, so `LLM_JUDGE_DAILY_TOKENS` is the
daily stop. Runs show in the ops portal (Verification) and `/health/jobs`.

**Rollback:** `./deploy.sh --rollback` (previous tag, no migrations, section 6). The timer does
not undo it: a commit that was rolled back (by hand or by a failed health check) is not deployed
again until a newer commit lands or `selfhost/pull-deploy.sh --force`. A deploy that was
interrupted (power loss) is retried. When `deploy.sh` fails, `pull-deploy.sh` also puts back the
deploy files it had replaced (and removes the ones it added). After a rollback (exit 1) it then
starts the previous tag again with those files (`docker compose up`, no migrations, startup check
off), so the running containers match the files on disk.
`selfhost/pull-deploy.sh --force` deploys the newest good commit even when it already runs: it
downloads its deploy files again and runs `deploy.sh`, the way back from damaged deploy files.

**Pull-deploy rules:** only a push to main whose Images workflow succeeded (both compose smoke
tests passed and the images were pushed). While the Images run of the newest push is queued or in
progress, a re-run included, it waits instead of taking an older commit. It never deploys a commit
older than the deployed one (last line of `.deploy/history`): GitHub's compare API
(`compare/<deployed>...<candidate>`) must answer `ahead`; `behind` and `identical` are skipped,
`diverged` (a force-push on main) or a deployed commit GitHub does not know is deployed only with
`--force`. A skip is logged once per pair of commits (always with `--dry-run`); to go back to an
older commit, use `./deploy.sh --rollback` or `./deploy.sh sha-<commit>`. Conditional requests to
GitHub's public API and a cached comparison, no token; back-off from 5 minutes to 1 hour on API,
download or pull errors and on missing configuration; state in `.deploy/pull-*`.

**Extra mounts** (social sources' browser profile, ADR 0033): put the override in a file such as
`local.yml` and append it to `COMPOSE_FILE` in `.env` (`compose.yml:selfhost/compose.yml:local.yml`);
a `compose.override.yml` is not read when `COMPOSE_FILE` is set.

### 11.7 Backups and restore

`scm-backup` runs `selfhost/backup.sh` nightly at 03:30 (a missed night runs at the next boot):
`pg_dump -Fc` as the superuser, checked with `pg_restore --list`, kept as 7 daily and 4 weekly
dumps in the `backups` volume, then copied to the R2 backup bucket when `backup.env` names one
(remote dumps older than 8 days for daily and 36 days for weekly are pruned, only after a copy
that succeeded). By hand:

```sh
cd ~/scm-prod
selfhost/backup.sh                    # dump now (and copy)
selfhost/backup.sh list               # daily/scm-<UTC stamp>.dump, weekly/...
selfhost/backup.sh restore daily/scm-20261211T203000Z.dump scm_restored   # into a NEW database
selfhost/backup.sh verify scm_restored   # counts; compare with: selfhost/backup.sh verify scm
```

A restore never touches the live database. To switch to the restored one (downtime of a minute):

```sh
export SCM_IMAGE_TAG=$(tail -n 1 .deploy/history)
docker compose stop cloudflared web worker api
docker compose exec db psql -U postgres -d postgres \
  -c 'ALTER DATABASE scm RENAME TO scm_before_restore' -c 'ALTER DATABASE scm_restored RENAME TO scm'
./deploy.sh "$SCM_IMAGE_TAG"          # migrations (a no-op or the missing ones), health gate
```

Drop `scm_before_restore` once the site looks right. **From R2 after losing the machine:**
install on the new machine (11.4, keep the old `db.env` if you have it), download a dump from the
backup bucket (dashboard or `rclone`), then restore it through a bind mount named like a dump:

```sh
docker compose run --rm -v "$PWD/scm.dump:/backups/daily/scm-20261211T203000Z.dump:ro" \
  backup restore daily/scm-20261211T203000Z.dump scm_restored
```

and switch as above. CI restores a fresh dump into a scratch database and compares the counts on
every pull request (`.github/ci/selfhost-smoke.sh`).

### 11.8 Directions: turn the router on (optional, ADR 0067)

Without it everything works; "Directions" says the way is not available and "Open Google Maps" stays. With it, the way
to a pitch comes from this machine. It needs about 0.4 GB of disk for the graph and 0.8 GB for the image, 512 MB of
memory at most while it runs, and up to 6 GB of memory and 1.5 CPUs for a few minutes while it builds, on top of the
stack's 12 GB: check `free -h` first.

The road graph comes from the OSM extract the worker downloaded (`osm_extract_refresh`). In `~/scm-prod`:

```bash
export SCM_IMAGE_TAG=$(tail -n 1 .deploy/history)
docker compose exec worker sh -c 'ls -l /var/lib/scm/crawl-cache/*/extract.json'   # the extract is there
free -h                                                                            # 6 GB available
selfhost/router.sh on       # builds, starts it, sets ROUTER_URL in api.env and web.env, restarts both
selfhost/router.sh status   # healthy, and "test route: 4.x km"
```

`selfhost/router.sh build` makes a new graph after the worker has a newer extract (every few months is enough), and
`selfhost/router.sh off` turns it off. While it is on, `.env` names it in `SCM_SERVICES` and `COMPOSE_FILE`, so deploys keep it.
The outlines of areas need no step: the worker's `area_outlines_refresh` fills them within an hour of the first deploy.

### 11.9 Reboot, power loss and laptop caveats

- **Reboot:** Docker starts at boot and brings back every container (`restart: unless-stopped`);
  lingering starts the user manager and both timers without a login. The site is back within a
  minute or two of boot.
- **Power loss:** Postgres recovers from its WAL. A deploy cut off halfway is retried by the
  next timer run (the history only records finished deploys; migrations are idempotent). Only
  the data since the last off-site dump is at risk if the disk itself is lost.
- **Lid and sleep:** the sudo block stops lid-close suspend and masks every sleep target. The
  screen may still turn off; that is fine.
- **Wi-Fi:** the tunnel reconnects by itself after a drop; meanwhile the edge Workers answer
  502 (or Cloudflare shows an error page in the hostname mode). A cable is better when possible.
  A network that blocks outbound UDP 7844 breaks the tunnel's QUIC, which Workers VPC requires.
- **Battery:** keep it on power. If the BIOS offers a charge limit (Dell: "Primarily AC use"),
  use it: a battery held at 100 % ages fast.
- **Shared machine:** the limits cap the stack at 4 CPUs and 12 GB. `docker stats` shows use.
- **Residential IP:** the crawler's requests leave from this home IP (ADR 0049, consequences).
- **Kernel refuses no-new-privileges:** on some hosts (Ubuntu 24.04, kernel 7.0, Docker 29.8)
  every exec under `no-new-privileges` fails and the containers loop on `exec ...: operation not
  permitted`. `install.sh` probes this once and sets `SCM_NO_NEW_PRIVILEGES=false` in `.env`;
  all capabilities stay dropped. Set it by hand on a host where the probe did not run.

### 11.9 Moving to a VPS or Supabase later

- **Database:** publish the db on the host for the duration of the move (a `local.yml` with
  `services.db.ports: ['127.0.0.1:55432:5432']` appended to `COMPOSE_FILE`; not 5432, which
  another Postgres on this host may hold), install the PostgreSQL 17 client tools, then
  `pnpm db:export` from this database and `pnpm db:import` into the target (section 5;
  `EXPORT_DATABASE_URL=postgres://scm:<SCM_DB_APP_PASSWORD>@127.0.0.1:55432/scm`).
  A nightly dump restored with `pg_restore` works for another self-managed PostGIS too.
- **Supabase:** sections 1-2, then point `DATABASE_URL` in `api.env`, `worker.env` and `web.env`
  at it (transaction pooler for api and web, session pooler for the worker).
- **VPS:** section 6 with the same images; or copy `~/scm-prod` (and the volumes) to the VPS and
  run the self-host overlay there unchanged.
- **Raw crawl documents** in R2 stay where they are; keys are content hashes (ADR 0034).

### 11.10 Moving to your own domain later

From `workers-vpc` to `cloudflared-hostname`, without downtime:

1. Add the domain to Cloudflare (its name servers), then add the two public hostnames to the
   existing tunnel (11.2, hostname mode). Both modes work at the same time: the Workers keep
   serving the workers.dev URLs.
2. `deploy/selfhost/install.sh --ingress cloudflared-hostname --web-url https://<site>`; set the
   GitHub repository variable `NEXT_PUBLIC_APP_URL` to the new origin and re-run the Images
   workflow; the timer deploys the rebuilt web image (or `selfhost/pull-deploy.sh --force`).
3. Clerk: a production instance on the domain (`pk_live_` in the repository variables,
   `sk_live_` in `api.env` and `web.env`); development users do not carry over.
4. Once the domain serves, delete the two Workers (`npx wrangler@4.173.1 delete --name scm-web`,
   and `scm-api`) and the two VPC services, or keep them a while for clients that still use
   the old URLs. Mobile clients configured with the workers.dev API origin need the new one.

Back the other way works the same: `--ingress workers-vpc --workers-subdomain <sub>`.

