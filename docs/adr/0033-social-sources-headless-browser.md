# 0033. Social sources (Facebook, TikTok) through a headless browser

- Status: Accepted
- Date: 2026-12-05

## Context

In Vietnam, Facebook Pages and groups hold much of the real venue information: prices,
closures, new pitches, phone and Zalo numbers. Venue TikTok accounts post the same facts in their
captions. ADR 0020 left `facebook_page` and `tiktok` as stubs until a decision was recorded.

On 5 Dec 2026 the owner decided to read **public** content from these platforms with a headless
browser and one dedicated account that the owner provides. The owner accepts the platform-terms
risk. Scope: Vietnam only.

Reading these platforms automatically is against their terms of service. The risks are:

- the account is restricted or banned;
- the platform changes its markup and the parsers stop finding posts;
- in the worst case, a legal complaint from the platform.

There is a second risk. Posts in groups are written by private people, and Vietnam's Personal
Data Protection Law (2025) and Decree 13/2023 apply to their data. We need venue facts, not
people.

## Decision

### Hard limits (product decisions, not tuning)

- **No evasion.** We do not solve CAPTCHAs, rotate proxies or IPs, spoof the browser fingerprint
  or create extra or fake accounts. The browser runs as Playwright's stock Chromium with the
  owner's persistent profile, and nothing hides that it is automated.
- **Stop at the first sign.** A checkpoint, a CAPTCHA, a login wall or a rate-limit page
  (including HTTP 429) **halts that platform**. The browser does nothing more on it, the reason is
  recorded, and `GET /health/jobs` turns 503 (see below). It stays halted until the owner resumes
  it. Nothing resumes on its own.
- **Public only.** We read public Pages, public TikTok profiles and searches, and groups the
  account can already read. We never join a group, never click "join", never like, comment or
  send messages. A group that shows a join wall instead of a feed is skipped
  (`social_group_not_readable`) and retried a week later. That is not a halt.
- **Venue facts only.** What leaves the browser step is venue facts: name, address, pitch types,
  price rows, phone or Zalo, opening and closure news. See "Personal data" below.

### Shape

```
scheduler job social_crawl_tick (one worker, lease)          social_retention (daily, any worker)
        │                                                              │
        ▼                                                              ▼
  socialRunner.tick ──> due targets (config + social_target_visits)   delete social snapshots
        │                                                             older than N days
        ▼                                                             (rows + blobs)
  adapter.fetch(ref) ──> browser Http (guard: kill switch, halt, hours, daily budget,
        │                 human gap, scroll limit, stop detection)
        ▼
  parse page ──> PII filter ──> rule extractor per item ──> sanitised JSON snapshot
        │                                                    (+ raw HTML, short-lived)
        ▼
  adapter.map(snapshot) ──> VenueCandidate ──> ingest sink (POST /internal/ingest)
```

- **Browser fetcher** (`packages/crawler/src/browser/`):
  - It implements the crawler's existing `Http` interface: a URL in, an `HttpResponse` with the
    rendered HTML out. It sits on a small `BrowserDriver` port. The real driver is Playwright
    (`playwright-core` 1.65.2, the version the web e2e suite already uses, with its Chromium
    build), loaded lazily. Tests use `fakeBrowserDriver`.
  - One persistent context per platform: `<SOCIAL_BROWSER_PROFILE_DIR>/<platform>`, mode 0700.
    Chromium locks a profile to one process, so the social tick runs on exactly one worker
    (`SOCIAL_CRAWL=true`), like the inquiry agent (ADR 0032).
  - Every navigation goes through one guard, in this order:
    1. the env kill switch (`SOCIAL_KILL_SWITCH`);
    2. the platform's state in the database (`halted` or `paused` refuses);
    3. the active hours, 08:00-21:30 Asia/Ho_Chi_Minh;
    4. the daily navigation budget per account (an atomic counter per local day);
    5. a randomised human gap since the previous navigation, shared through `crawl_host_slots`
       under the key `browser:<platform>`.
  - After the page loads, it scrolls a limited number of times with a random pause between
    scrolls, and stops early when the page no longer grows. Navigations within one fetcher are
    serialised by an in-process mutex.
- **Stop detection** (`social/stop.ts`, pure) reads the status, the final URL and the HTML. URL
  markers include `/checkpoint`, `/login` and `two_step_verification`. HTML markers include
  CAPTCHA widgets, a login form with a password field, and folded "temporarily blocked" texts.
  The markers are data in `config/social.vi.json`. A stop throws `SocialStopError(reason)`. The
  runner records the halt and ends the platform's tick.
- **Adapters** (`social/facebook.ts`, `social/tiktok.ts`) implement `SourceAdapter`:
  - Facebook covers Pages (the timeline and `/about`) and groups (the feed, chronological).
  - TikTok covers venue profiles and searches. It reads only page data: captions, the profile
    bio and on-screen text stickers when the page data has them. Videos are never downloaded.
  - Extraction runs at fetch time, item by item, with the crawler's `Extractor` interface: the
    rule extractor by default (`SOCIAL_LLM_EXTRACTION=false`), so post text stays on our machine.
    The snapshot stores the sanitised items and their readings, and `map()` turns the readings
    into candidates.
  - In the queue pipeline (every crawl worker), both adapters are built without a browser and
    report `source_not_configured`. Only the social tick builds them with one.
- **Targets** (`social/targets.ts`) are a validated config file (`SOCIAL_TARGETS_FILE`, default
  `packages/crawler/config/social-targets.json`, shipped empty). Each target has an id, a
  platform, a kind (`fb_page`, `fb_group`, `tiktok_profile`, `tiktok_search`), a ref (page
  slug, numeric group id, handle or search query), a known area id and an optional revisit
  interval. Worker K's source registry is not on main yet. When it lands, the targets can move
  there behind the same loader.
- **Runner** (`social/runner.ts`): one tick handles each enabled platform in turn:
  1. checks the guard;
  2. picks the targets that are due, oldest visit first;
  3. visits at most `SOCIAL_MAX_NAVIGATIONS_PER_TICK` pages;
  4. records each visit as a crawl run (`crawl_runs`, trigger `schedule`), so the run log and
     its counters work as for other sources;
  5. stores the snapshot under that run and sends the candidates to the ingest sink. A sink
     error is counted, and the next visit re-extracts.

  A visit that fails without a stop (not found, timeout, nothing parsed) backs the target off
  (`social_target_visits`) without halting the platform.

### Personal data (Law on Personal Data Protection 2025, Decree 13/2023)

- **Never extracted:**
  - post authors' names, profile links and avatars;
  - comments (nested articles are skipped);
  - reactions and viewer lists;
  - TikTok items whose author is not a venue account (venue cues in the nickname, handle or
    bio). Those are dropped before the snapshot is written.
- **Scrubbed from post text before it is stored:** mention links to profiles, profile URLs and
  `@handles`.
- **Phone numbers:** a number is kept only when the text ties it to a venue as its contact:
  - In venue-owned content (the venue's Page, about tab or TikTok account), the line must have a
    contact cue or hold only the number.
  - In a group post, the line, or the line before a bare number, must have a contact cue *and* a
    venue cue or the venue's name.
  - Lines that read as people looking for a team or an opponent are excluded.
- **Website:** only for venue-owned targets (the Page or the venue profile URL), never for a group
  post.
- **Source refs** are canonical URLs we build from ids: `https://www.facebook.com/groups/<gid>/posts/<pid>`
  and `https://www.tiktok.com/@<venue>/video/<id>`. They never contain a poster's profile.
- **Raw snapshots.** The raw HTML is kept as evidence, next to the sanitised JSON, for
  `SOCIAL_SNAPSHOT_RETENTION_DAYS` (default 30). Then the scheduler job `social_retention`
  deletes the rows and the blobs. Observations keep their `evidenceKey`, which then points at a
  deleted snapshot. That is expected: the venue facts are the record, and the snapshots are not.

### Alerting and owner controls

- **Health.** While a platform is `halted`, every `social_crawl_tick` run ends `failed` with
  `social_source_halted`, after it has done the work for the other platform. ADR 0031 then shows
  the job as `failing`, and `GET /health/jobs` answers 503. An owner pause or the env kill switch
  is intentional and does not alert.
- **API** (operator token):
  - `GET /internal/social/sources` returns each platform's status, reason and since when, and
    today's navigations.
  - `POST /internal/social/sources/{platform}/pause` is the kill switch in the database.
  - `POST /internal/social/sources/{platform}/resume` clears a halt or a pause. Before
    resuming after a checkpoint, the owner deals with it in a real browser on the trusted
    machine.
- **Login.** `pnpm --filter @scm/worker fb:login [--profile <dir>]` opens a headed Chromium on
  the platform's login page with the persistent profile. The owner logs in by hand, including any
  2FA, and presses Enter. The command reports only whether a session cookie is now present; no
  cookie, name or e-mail is ever printed. The profile directory is the secret: mode 0700,
  copied to the worker host, never committed.

### Pacing defaults (configurable)

| Rule | Facebook | TikTok |
| --- | --- | --- |
| Navigations per local day (one account) | 40 | 30 |
| Navigations per tick | 4 | 4 |
| Gap between navigations (random, uniform) | 45-150 s | 30-120 s |
| Scrolls per page | 4 | 3 |
| Pause between scrolls (random) | 1.5-4 s | 1.5-4 s |
| Active hours (Asia/Ho_Chi_Minh) | 08:00-21:30 | 08:00-21:30 |
| Revisit: Page / group / profile / search | 72 h / 24 h | 168 h / 168 h |
| Tick | every 20 minutes | |

Env overrides, bounded so the budgets stay small: `SOCIAL_MAX_NAVIGATIONS_PER_TICK` (default 4,
at most 10), `SOCIAL_FACEBOOK_DAILY_NAVIGATIONS` (40, at most 100),
`SOCIAL_TIKTOK_DAILY_NAVIGATIONS` (30, at most 100), `SOCIAL_SNAPSHOT_RETENTION_DAYS` (30, at
most 90). `SOCIAL_PLATFORMS` (default `facebook,tiktok`) picks the platforms one worker crawls;
`SOCIAL_CHROMIUM_PATH` points at another Chromium build.

### Job outcomes

| Job | Outcome | Health |
| --- | --- | --- |
| `social_crawl_tick` | Counters: visits, pages, candidates, emitted, failed visits, halted, paused, outside hours, budget spent, kill switch, idle. | `succeeded` |
| `social_crawl_tick` | A platform is halted (now or before): `social_source_halted`, with the same counters. | `failed`: `/health/jobs` alerts |
| `social_crawl_tick` | The targets file does not load: `social_targets_invalid` or `social_targets_unreadable`. | `failed` |
| `social_retention` | Snapshots and old usage rows deleted. A blob that cannot be deleted keeps its row for the next run: `social_retention_incomplete`. | `succeeded` / `failed` |

## Data model

All tables are **global, not club-owned** (no `club_id`, not in `CLUB_OWNED_TABLES`). They hold
no personal data. Keys are text ids of fixed vocabularies (platform, target id). The event log
uses UUIDv7. Enumerations are `text` + CHECK built from the contract's Zod enums. Instants are
`timestamptz` (UTC), and the local day is a `date` in Asia/Ho_Chi_Minh.

| Table | Kind | Purpose | Key constraints |
| --- | --- | --- | --- |
| `social_sources` | state (projection of the event log) | Per platform: `active`, `halted` or `paused`, the reason and since when | PK `platform`. CHECK: platform and status in the enums; `active` has no reason; `halted` has a halt reason; `paused` has `owner_paused` (wrapped in `coalesce(..., false)`, since a null reason makes `in (...)` null, which a CHECK lets through). Seeded with both platforms `active` by the migration. |
| `social_source_events` | append-only | Every halt, pause and resume, with the actor (`system` or `operator`) and the crawl run that hit the stop | PK UUIDv7. CHECK on kind, reason and actor (null-safe as above; `halted` only by `system`, `paused` only by `operator`). FK `run_id -> crawl_runs` (set null). Index `(platform, occurred_at)` for the owner's history. SELECT and INSERT only. |
| `social_account_usage` | counter | Navigations and scrolls per platform per local day (the daily budget) | PK `(platform, local_day)`. CHECK counters >= 0. One atomic `insert ... on conflict do update ... where navigations < limit returning` takes a navigation. |
| `social_target_visits` | state | Last visit, outcome, consecutive failures and next due time per target | PK `target_id` (CHECK `^[a-z0-9][a-z0-9-]{0,63}$`). CHECK on platform, failures >= 0. No extra index: there are tens of targets, read in full per platform. |

- **Changes to existing objects.**
  - `JobName` gains `social_crawl_tick` and `social_retention`, so the migration replaces
    `scheduled_jobs_job_ck` and `job_runs_job_ck`.
  - `crawl_snapshots` gets no new index. Social snapshots are a few hundred rows (daily budget x
    retention), and the retention query filters on `source`, which the existing
    `(source, source_ref)` index covers.
  - `BlobStore` gains an optional `delete`, which the storage adapter already has.
- **Roles.**
  - `scm_crawler` (worker): full DML on `social_sources`, `social_account_usage` and
    `social_target_visits`, and SELECT and INSERT on `social_source_events`. It already has
    DELETE on `crawl_snapshots`.
  - `scm_social_operator` (new, API): SELECT and UPDATE on `social_sources`, INSERT and SELECT on
    `social_source_events`, and SELECT on `social_account_usage`.
  - `scm_app` has nothing. RLS is enabled and forced, with one explicit policy per role.
- **Migrations.** One migration holds the tables, CHECKs and job-name CHECKs, and one holds the
  grants, RLS and seed rows. Both are additive and forward-only. The drift test covers the new
  schema file.
- **Concurrency.**
  - The tick runs under the scheduler lease (one at a time across workers).
  - A navigation is taken from the daily budget atomically.
  - A halt is one locked update plus an event, and it is idempotent: a second halt while halted
    records nothing.
  - A resume after a newer halt is ordered by the row lock.

## Consequences

- Venue facts from the platforms where Vietnamese venues actually post, at a pace a person could
  keep. Every page visit is a crawl run with counters.
- The account can still be restricted. The limits lower the risk; they cannot remove it. A ban
  costs the owner that account. It does not affect the product's data, because we stop at once
  and keep what was already ingested.
- The parsers follow markup the platforms change often. When a page parses to nothing, the visit
  counts `social_parse_empty` and backs off. A run of those means the parser needs an update.
- Group posts all share one venue-truth source family (`facebook_page:facebook.com/groups`),
  because `sourceFamily` keys on the first path segment. Independent posters in different groups
  therefore count as one witness, which is conservative. Splitting groups by id is a small change
  in venue truth (follow-up).

**How to turn it off:**

- `SOCIAL_KILL_SWITCH=true`: the env switch, checked before every navigation.
- `POST /internal/social/sources/{platform}/pause`: per platform, in the database.
- `SOCIAL_CRAWL=false` (the default): no browser and no tick.
- `JOBS_DISABLED=social_crawl_tick`.
- Retention keeps running in every case, so old snapshots still expire.

**Owner actions:**

- Create one dedicated Facebook account. Do not use a personal one. Run
  `pnpm --filter @scm/worker fb:login` on a trusted machine and copy the profile directory to
  the worker host as a secret (mode 0700).
- Install Chromium for Playwright on the worker host (`pnpm --filter @scm/crawler exec playwright-core install chromium`).
- Fill `SOCIAL_TARGETS_FILE` with real Pages, groups (already readable by the account), TikTok
  profiles and searches per area.
- Set `SOCIAL_CRAWL=true` and `SOCIAL_BROWSER_PROFILE_DIR` on exactly one worker, plus
  `INGEST_URL` and `INTERNAL_SERVICE_TOKEN`.
- Allow the API login role to `SET ROLE scm_social_operator`.
- When `/health/jobs` alerts, read `GET /internal/social/sources`. Clear the checkpoint by hand in
  a real browser with that profile, then resume.

**Open questions:**

- Should the LLM extractor ever read social posts? It reads better than the rules, but it sends
  private people's post text to a processor abroad. Off by default, and it needs a DPIA-style
  note before it is turned on.
- TikTok search results are mostly loaded by API calls after the first paint, so page data may hold
  few items. We read only what the page data has and never call TikTok's private APIs.
- The legal basis for processing public posts (legitimate interest vs. consent under Decree 13)
  needs the same legal review as ADR 0026.
