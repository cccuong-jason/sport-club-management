# 0042. CI quality gates and a one-VPS deploy for the API and the worker

- Status: Accepted (owner direction of 11 Dec 2026, round 7 task V; details delegated to Claude)
- Date: 2026-12-11
- Builds on: [0007](0007-testing-strategy.md) (testing, Docker debt),
  [0011](0011-tokens-and-budgets.md) (budgets), [0018](0018-crawler-pipeline-and-queue.md)
  (worker), [0031](0031-scheduler-ops-and-result-free-fees.md) (`/health/jobs`),
  [0033](0033-social-sources-headless-browser.md) (Chromium), [0034](0034-storage-portability-and-crawl-scale.md)
  (Supabase, session connections, migrations before start), [0038](0038-dataset-sources-osm-extract-and-common-crawl.md)
  (`CRAWL_CACHE_DIR`)

## Context

The web app goes to Vercel; the API and the crawl worker had no home. The owner will provide
one VPS; Supabase stays the database (the worker needs a session connection on 5432). Three
things were missing:

1. **Performance was checked only by bundle size.** DESIGN.md section 7 sets lab budgets (mobile
   LCP 2.0 s, INP 200 ms, CLS 0.05) that nothing measured. The landing is over its JS budget
   today (150 KB against 120), so a hard gate would be red from day one.
2. **No images and no deploy.** The old Dockerfile had no worker target, missed two workspace
   manifests and was never built in CI (debt since ADR 0007).
3. **Preview deploys were undocumented.** Vercel previews fail until Root Directory is set, and
   nothing said which variables the web build needs.

## Decision

### Lighthouse CI as a ratchet (`.github/workflows/lighthouse.yml`)

- On every PR: build the web app with **public env vars only**, start it on a seeded PGlite
  database with the test-only sign-in (as e2e does), and run Lighthouse CI three times per page
  with Lighthouse's default mobile emulation (simulated slow 4G). Pages are data in
  `tooling/lighthouse/config.json`: the landing and the dashboard (signed in) today; venue pages
  join by adding an entry and seeding their data.
- Metrics per page, median of the runs: LCP, Total Blocking Time (the lab proxy for INP; a
  navigation has no interactions), CLS and transferred JavaScript. JS budgets are not
  repeated: a page's route picks the public (120 KB) or app (240 KB) ceiling from
  `apps/web/bundle-budgets.json`, or its recorded debt from `bundle-baseline.json`.
- **Ratchet:** within budget passes. Over budget passes as debt while it stays within the
  stored baseline (`tooling/lighthouse/baseline.json`) plus a noise tolerance (the larger of an
  absolute and a relative slack per metric), and fails past it. A page without a baseline is
  reported, never failed. Baselines only go down (`lighthouse baseline`); raising one needs
  `--reset` and a sentence in the PR.
- **Lighthouse CI is installed apart from the workspace**: `tooling/lighthouse/package.json`
  pins `@lhci/cli` 0.16.1 exactly (0.17.0 was two days old), with its own npm lockfile, installed
  with `npm ci --ignore-scripts` in that job only. Its tree is checked against a licence allowlist
  (`tooling/lighthouse/licences.json`): permissive licences plus MPL-2.0 (file-level, used
  unmodified); one reviewed exception, the Sentry CLI (FSL-1.1-Apache-2.0) that Lighthouse pulls
  in through `@sentry/node` and never runs here. An exception that matches nothing fails the
  check, so the list cannot outlive its reason.

### Images (`Dockerfile`, `.github/workflows/images.yml`)

- Bases pinned by version and digest: `node:22.23.5-bookworm-slim` (Debian, because
  Playwright's Chromium needs glibc) and `caddy:2.11.8-alpine`; pnpm pinned to `packageManager`.
  A `fetch` stage keyed only by the lockfile keeps rebuilds cheap.
- **api:** the tsup bundle only (no `node_modules`), user `node`, `HEALTHCHECK` on `/health`.
- **worker:** production dependencies of `@scm/worker...` only, the monorepo layout kept (the
  worker reads `config/` through the repo root), TypeScript run by `tsx`, user `node`, the
  Chromium **headless shell** for social sources (only image with a browser). One entrypoint:
  `worker` (default), `crawl`, `coverage`, `migrate`, `db-check`, `db-bootstrap`,
  `browser-check`. Migrations run from this image, so there is no third image to keep in step.
- `@electric-sql/pglite` and `pglite-postgis` moved from core's dev to runtime dependencies:
  `@scm/core/pglite` imports them at runtime (dry-run crawls, demos), and a production-only
  install of the worker could not load them before.
- **web** stays a target for the local compose file only; production web is Vercel.

### One VPS (`deploy/`)

- `compose.yml`: Caddy (TLS from Let's Encrypt, HTTP redirects, HSTS) in front of the API; the
  worker; a `migrate` one-off under the `ops` profile. Only Caddy publishes ports. Every
  service: `json-file` logs rotated at 5 x 20 MB, `no-new-privileges`, all capabilities
  dropped (Caddy gets `NET_BIND_SERVICE`), the API read-only with a tmpfs. Named volumes:
  `crawl_cache` (`CRAWL_CACHE_DIR`, the 350 MB OSM extract and Common Crawl scans),
  `worker_data`, Caddy's certificates.
- Health: the API container checks `/health`; the worker serves no HTTP, so its check is the
  API's `/health/jobs` (the scheduler's state in the database). Caddy and the worker start only
  after the API is healthy. `/health` and `/health/jobs` are public for the uptime monitor.
- `deploy.sh <tag>`: pull, **run the migrations once** (`docker compose run --rm migrate`)
  while the old containers still serve (migrations are additive), start the API and wait for
  healthy, then the worker until it logs `worker_started`. On failure it rolls back to the
  previous tag by itself and exits non-zero. `deploy.sh --rollback` starts the previous tag
  again without migrating. **Rollback is the previous image tag.** Across a migration the older
  code works with the newer schema, but its startup check refuses `migrations_ahead`, so a
  rollback runs with `DB_STARTUP_CHECK=false` (and only then).
- Env: four templates with names and comments only, no values (`compose.env.example`,
  `api.env.example`, `worker.env.example`, `vercel.env.example`). `pnpm verify` fails when code
  reads a variable no template documents, when a template lists one nothing reads, or when a
  template line carries a value (`tooling/ci`, `env-docs`). Real env files live on the server
  (mode 0600) and in Vercel; the repo ignores `deploy/*.env`.

### CI on main (`images.yml`)

- Every PR and every push to main: build both images, run the stack with
  `.github/ci/compose.smoke.yml` (PostGIS 17 in place of Supabase, a fixture server in place of
  Overpass) and `.github/ci/compose-smoke.sh`, which goes through `deploy.sh` itself: two
  deploys (migrations run twice), HTTPS through Caddy with its local CA, the HTTP redirect,
  `/health/jobs` with the worker's jobs registered, `db-check`, non-root users, Chromium only in
  the worker, log rotation, a dry-run crawl against the fixtures, a real crawl through the API's
  ingest into PostGIS, and a rollback and forward again.
- On main only: push `sha-<commit>` and `main` tags to GHCR, then the `deploy` job (GitHub
  environment `production`, one at a time) copies `compose.yml`, `Caddyfile` and `deploy.sh`
  over SSH with a pinned host key and runs `deploy.sh sha-<commit>`. The registry login uses the
  job's short-lived token, so the VPS stores no registry credential. Without the four deploy
  secrets the job prints a notice and skips its steps.

### Preview deploys

What the owner sets in Vercel is in `docs/engineering/deployment.md` and
`deploy/vercel.env.example`. CI builds the web app with only the `NEXT_PUBLIC_*` names of that
template and a whitelist of process variables (`tooling/ci`, `public-env-build`; it refuses to
run when a `.env*` file would be loaded), which proves a preview builds without server secrets.

## Consequences

- Lighthouse numbers are lab numbers on a shared CI runner. The tolerance absorbs run-to-run
  noise; it can hide a regression smaller than itself. Field data (PostHog/Sentry web vitals)
  remains the real measure once keys exist.
- The first baseline is recorded from this PR's CI run; later PRs can only lower it.
- `tooling/ci` is a new workspace package (`@scm/ci`) that reads the repository as files and
  never imports app code (lint rule).
- The deploy needs the owner: a VPS with Docker, DNS for the API host, the GitHub secrets
  (`DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY`, `DEPLOY_SSH_KNOWN_HOSTS`, optional
  `DEPLOY_PORT`, `DEPLOY_PATH`) and the env files on the server. Until then main builds and
  pushes images and skips the deploy.
- Rollback across a migration depends on migrations staying additive (forward-only, ADR 0006);
  a destructive migration would need its own plan.

## Data model

No new tables or migrations.
