# 0049. Self-host the whole stack on the owner's own machine

- Status: Accepted (owner decision of 11 Dec 2026; details delegated to Claude); ingress
  amended by [0050](0050-ingress-without-a-domain-workers-vpc.md) (no domain: edge Workers
  through Workers VPC; the public host names below are the `cloudflared-hostname` mode)
- Date: 2026-12-11
- Builds on: [0034](0034-storage-portability-and-crawl-scale.md) (portable Postgres, S3 blobs,
  export/import), [0042](0042-ci-quality-gates-and-vps-deploy.md) (images, compose, deploy.sh,
  rollback by tag), [0044](0044-ops-portal-and-config-store.md) (ops portal, staff CLI)

## Context

The owner has no VPS and no Supabase project yet. Production will run on the owner's laptop
(8 cores, 30 GB RAM, ~668 GB free disk, Ubuntu 24.04, x86_64), which also hosts other people's
agent workspaces. It sits on Wi-Fi behind NAT with no public IP. The owner uses Cloudflare (free
plan) and wants R2 for object storage. The repository is public. The VPS mode (ADR 0042) and the
Supabase layout (ADR 0034) stay supported; this is a third mode.

## Decision

### One compose overlay, not a second stack

`deploy/selfhost/compose.yml` is layered on `deploy/compose.yml`
(`COMPOSE_FILE=compose.yml:selfhost/compose.yml` in the deploy directory's `.env`). The API,
worker and `migrate` definitions stay in one place; the overlay adds `db`, `web`, `cloudflared`,
`backup` and `backup-upload`, gives every service CPU and memory limits, and moves Caddy into a
`vps` profile that is never activated. `deploy.sh` learned `SCM_SERVICES` (default
`api worker caddy`; self-host `db api worker web cloudflared`), checks the files and settings of
exactly those services, waits for the web app's health too, takes a lock, and distinguishes
"nothing changed" exits (2 configuration, 3 pull, 4 locked) from a failed deploy (1).

### Database on the machine, shaped like the tested layout

PostGIS 17 (`postgis/postgis:17-3.5`, pinned by digest, the image CI already tests) on a named
volume, never published on the host (`docker compose exec db psql` for operators). A first-start
script creates the login `scm` with `CREATEROLE BYPASSRLS` and no superuser, its database, and
PostGIS + pg_trgm in the `extensions` schema with `USAGE ... WITH GRANT OPTION`: the same shape as
CI's Supabase-like layout, so `pnpm db:migrate`'s bootstrap and the services behave exactly as
tested (they switch to the RLS-restricted `scm_*` roles per transaction). The superuser is used
only by backups. Tuned for a ~4 GB budget: `shared_buffers` 1 GB, `effective_cache_size`
2.5 GB, `work_mem` 16 MB, SSD costs, at most two parallel workers.

### The web app runs here too

The `web` image (already a Dockerfile target) is built, smoke-tested and pushed to GHCR with
the others. `NEXT_PUBLIC_*` values are inlined by Next at build time, so they are **build
arguments fed from GitHub repository variables** (`vars.*`), not runtime config: they are public
by definition, runtime injection would need app changes and a client-side config fetch on every
page, and a value change is a re-run of the Images workflow. The step passes `vars` only, never
`secrets` (a test enforces it). Server-side values, including `NEXT_PUBLIC_APP_URL` (read at
runtime by the SEO helpers), come from `web.env`. Uploads go to R2 when `R2_*` is set, else to a
`web_uploads` volume.

### A Cloudflare tunnel instead of open ports

`cloudflared` (pinned by digest) runs `tunnel run` with `TUNNEL_TOKEN` from `tunnel.env` (0600).
The tunnel is remotely managed: its public host names (site to `http://web:3000`, API to
`http://api:4000`) are set in Cloudflare. The machine opens **no inbound port** (the overlay has
no `ports:` at all; a test fails on any binding other than 127.0.0.1), needs no public IP, and
TLS ends at Cloudflare. Caddy is not used in this mode.

### Pull-based deploy, no self-hosted runner

A self-hosted GitHub runner on a public repository can be made to run code from a fork's pull
request on the owner's machine, and an inbound SSH deploy needs an open port. Instead a
`systemd --user` timer runs `selfhost/pull-deploy.sh` every 5 minutes. It asks GitHub's public
API (no token) for the newest **push to main whose Images run succeeded** (so its three images
are in GHCR, and they passed both compose smoke tests), downloads the deploy files listed in
`deploy/selfhost/files.txt` **at that commit** (so compose and script changes arrive with the
images they belong to), and runs `./deploy.sh sha-<commit>`: migrate once, health gate,
history, automatic rollback, as on the VPS. It holds a lock, logs to the journal, uses ETags
(304s do not count against the anonymous rate limit), backs off exponentially on API errors
(5 min to 1 h, or until the rate limit resets), never retries a commit whose deploy failed
(until a newer commit or `--force`), and retries pulls and configuration errors after a back-off.
The trust boundary is unchanged: only commits merged to main run, as with the images themselves.
The SSH deploy job stays and still skips itself without its secrets.

### Limits (total at most 4 CPUs and 12 GB, one-off services included)

| Service | CPUs | Memory | Why |
| --- | --- | --- | --- |
| worker | 1.25 | 4608 MB | Chromium for social sources, OSM extract parsing, LLM batches: the most |
| db | 0.75 | 4096 MB | 1 GB shared buffers, per-connection work memory, page cache |
| web | 0.5 | 1024 MB | Next.js server |
| api | 0.5 | 768 MB | one bundle |
| cloudflared | 0.25 | 256 MB | connector |
| migrate | 0.25 | 512 MB | one-off per deploy |
| backup | 0.25 | 512 MB | one-off, nightly |
| backup-upload | 0.25 | 256 MB | one-off, nightly |

The header of the overlay repeats this table; a test keeps the two equal and the totals in bounds.

### Backups

A nightly `systemd --user` timer (03:30 Asia/Ho_Chi_Minh, `Persistent=true` so a missed night
runs at boot) runs `pg_dump -Fc` from the same PostGIS image (matching major version) into a
`backups` volume, checks the dump with `pg_restore --list` before keeping it, keeps the 7 newest
daily dumps and the 4 newest weekly ones (a weekly copy whenever the last is a week old, so an
off day does not skip a week). When `backup.env` names a bucket, rclone (pinned) **copies** the
dumps to a private R2 bucket and prunes remote dumps by age only after a successful copy: an
emptied local volume never deletes remote copies. A restore goes into a **new** database and
prints counts to compare with the live one; switching over is a documented manual step. CI
restores a fresh dump into a scratch database and compares the counts on every PR.

### Installer without sudo

`deploy/selfhost/install.sh` lays out `~/scm-prod` (refused inside a git checkout, mode 0700),
copies the manifest's files, creates the env files from the templates with mode 0600, generates
the secrets the app needs (database passwords, service and webhook tokens, operator token, claim
and phone verification HMAC keys, vote encryption key, revalidate secret) and the internal URLs,
never overwrites a value that is set, adds names a newer template introduced, installs the user
timers and prints what is left. It never prints a secret. The owner's one-time sudo block is
limited to: `usermod -aG docker`, `loginctl enable-linger`, logind ignoring the lid switch, and
masking the sleep targets.

### Object storage

Raw crawl documents use the existing S3 content store with R2 (`CRAWL_S3_ENDPOINT=https://<account>.r2.cloudflarestorage.com`,
region `auto`); without those variables the worker keeps them on the `worker_data` volume.
Uploads (`R2_*`) and backups (`BACKUP_S3_*`) follow the same rule: local disk unless configured.

## Consequences

- **One machine is a single point of failure.** Power loss, a crash, a dead disk or a lost
  laptop take the site down; the disk holds the only live copy of the data. Off-site R2 copies of
  the dumps bound the loss to one day once `backup.env` is filled; without them it is unbounded.
- **Power and lid:** containers restart with Docker (`unless-stopped`) and the timers resume via
  lingering; a deploy interrupted by power loss leaves the previous containers or the new ones
  running, and the next tick reconciles. Sleep and lid close must be off (the sudo block).
  Battery and Wi-Fi drops mean downtime; Cloudflare shows its error page meanwhile.
- **Residential IP for crawling:** crawler traffic leaves from the owner's home IP. Robots rules,
  the Nominatim pace and Overpass limits apply as before; a ban hits the household's IP. Social
  sources stay off unless the owner switches them on deliberately.
- **Shared machine:** the limits cap the stack at 4 CPUs and 12 GB; other workloads keep the rest.
  The `docker` group is root-equivalent for the `team` user.
- **Cloudflare dependency:** DNS, TLS and the tunnel are Cloudflare's. The free plan's limits
  (100 MB request bodies, no SLA) are fine for this traffic.
- **Lag:** a merge reaches production within about 5 minutes of the Images run finishing.
- **Images:** the API and worker packages on GHCR are public today (anonymous pulls work); a
  newly pushed web package may start private. The installer checks anonymous pulls and the
  runbook gives a read-only token path; nothing is made public silently.

### Exit path

- **To a VPS:** `pnpm db:export` from this database (or `selfhost/backup.sh` + `pg_restore`),
  import on the target, then the ADR 0042 setup; the overlay can run unchanged on a VPS too.
- **To Supabase:** `pnpm db:export` here, `pnpm db:import` there (ADR 0034, section 5 of the
  runbook), point `DATABASE_URL` of api, worker and web at it. The local `db` then only idles
  (the overlay's `depends_on` still starts it) until a follow-up drops it from the overlay.
- Raw crawl documents already live in R2 when configured; their keys are content hashes, so any
  S3 bucket copy stays valid.

## Data model

No new tables or migrations.
