# Status

_Last updated: 2027-01-03_

## Where we are

**Phase 0 (foundation) is merged to `main`:** #8 (harness), #9 (data), #10 (features), each with a
merge commit. The product's working name is San Chuan (`san-chuan`, ADR 0012).

- **PR 1, harness:** monorepo (web, api, core, contract), `pnpm verify`, lint layer rules, tokens,
  CLAUDE.md/DESIGN.md/ADRs, React 19, Vitest, Sentry/PostHog no-op wiring.
- **PR 2, data:** Postgres + Drizzle schema with forced RLS on `club_id`, tenant-scoped
  repositories, 61 cross-club isolation tests + behaviour tests on PGlite, compose with Postgres.
- **PR 3, features:** every page and action now runs on core repositories; Mongoose is gone.
  - Fixed from the analysis report: cross-club reads (S1), PII to the client (S2: DTOs, no
    email/phone in lists, admins/self only for contact), IDOR (S3: every id checked against the
    active club, malformed ids are "not found"), default password hash (S4), unchecked uploads
    (S5: magic-byte sniffing, 2 MB cap, random keys, storage interface), committed personal photo
    (S6: removed from the tree; still in history), `'all'` notifications (S9: active members of
    the club only), funds writes without `clubId`, non-atomic `confirmPayment` /
    `markRecordAsPaid` (one transaction, row lock, DB constraint), `User.status` filters,
    `updateMemberDetails` across clubs, `markAll` on every user, last-admin removal (S13),
    `Math.random` invite codes (S14), unauthenticated club search (S15, now requires sign-in).
  - Money is integer VND everywhere, shown as `150.000 ₫`; no `$`.
  - Removed invented content: dashboard "+20.1%" KPIs, the "500+ / 2000+ / $50k+" bar, sample
    testimonials, the "real results 100% / 30%" showcase, `$` sample values in the hero mockup.
  - No emoji icons; dead leaderboard buttons gone (leaderboard redirects to the season table,
    which shows the real scoring rule); calendar is club-scoped with month navigation.
  - Uploads: `Storage` interface in core, R2 adapter (S3 API via signed fetch) and local disk
    adapter served at `/files/...`.
  - E2E: Playwright smoke for the main flows at 390px and 1440px against a seeded PGlite
    database with test-only sign-in (ADR 0007). Dashboard and landing pass axe (serious/critical)
    at both widths.
  - Bundle: landing 284 → 150 KB, dashboard 369 → 243 KB (see debt).
- **Rename and owner decisions** (`chore/rename-and-decisions`): template/legacy names removed
  (the design template's logo text and mail address, a dead Twitter link); the name lives in `BRAND`
  (`packages/contract/src/brand.ts`) and localized copy in `messages/*.json`; app JS budget set to
  a 240 KB ceiling with a 180 KB goal.

- **No Vietnamese in code** (`chore/no-vietnamese-in-code`, ADR 0013): every user-facing string
  is in `messages/{vi,en}.json` (English locale complete); actions return codes, notifications
  store a key + params (migrations 0002/0003); brand display name is `Brand.name`; phases are
  "Phase 0..3". Enforced by `scm/no-vietnamese` and `scripts/check-no-vietnamese.mjs` in
  `pnpm verify`; a unit test keeps vi/en keys identical. The next-intl client runtime is one
  shared chunk, which lowered most signed-in pages by about 1.5 KB.

## Phase 1 and Phase 2 cores merged (2026-12-03)

Core, contract and API only; no UI yet. Squash-merged in this order, each rebased on the
previous one, with migrations regenerated so `0000`-`0010` apply in order on a fresh database:

| PR  | Merge commit | What                                                                      |
| --- | ------------ | ------------------------------------------------------------------------- |
| #12 | `341cc4d`    | No Vietnamese in code (ADR 0013); migrations 0002/0003                    |
| #14 | `da0a5d7`    | Venue truth (ADRs 0014-0017); migrations 0004-0006                        |
| #15 | `f149acc`    | Crawler pipeline and worker (ADRs 0018-0020); migrations 0007/0008        |
| #13 | `a762942`    | Matches, deposits, team reputation (ADRs 0021-0025); migrations 0009/0010 |

- **Venue truth** (#14): every fact is an observation with a source, a time and a decaying
  confidence; the public sees a computed fact plus its trust status. Shared ingest contract
  `venue-ingest.ts` (photos must be absolute http(s) URLs), public `GET /venues` and
  `GET /venues/{slug}`, internal `POST /internal/ingest` (service token) and the verify queue and
  resolution reviews (operator tokens). PostGIS geography; grants + RLS with the
  `scm_venue_writer` role. Name-matching stop lists are data in
  `packages/core/config/venue-name-matching.vi.json`. Fixture district:
  `pnpm --filter @scm/core venues:seed`; daily job: `pnpm --filter @scm/core venues:recompute`.
- **Crawler** (#15): `packages/crawler` (sources, normalizers, LLM extraction, pipeline) and
  `apps/worker` (pg-boss queue, run log, CLI, role `scm_crawler`). Sources: `osm`,
  `google_places` (needs a key), `web_page`; social and directory sources are stubs. Candidates go
  to `POST /internal/ingest` with `INTERNAL_SERVICE_TOKEN`, the same variable the API checks. Try it:
  `pnpm --filter @scm/worker crawl --area hcmc-district-7 --source osm --dry-run`.
- **Matches** (#13): match posts with share links, acceptance, deposits paid directly to the
  other club via VietQR, SePay reconciliation, check-in, two-sided results, fair play and team
  reputation (Glicko-2). `match_posts.venue_id` references `venues.id`; a check-in at a directory
  venue becomes a `player_checkin` location observation in venue truth (one source per match).
- **Match hold deposit under Civil Code Art. 328** (`feat/match-deposit-art328`, ADR 0026):
  `hostDeposit` removed; one guest deposit commits both sides (guest fault: forfeit; host fault:
  double refund; otherwise refund). Refunds are `settlement_obligations` the creditor confirms,
  with disputes (reason codes, frozen reputation effects, operator resolution), mutual and
  no-fault waivers, an append-only `match_events` log, and a separate `flagged` settlement signal
  in `TeamReputation`. pg-boss deadline sweeper in `apps/worker` (`MATCH_SWEEPER`): closes
  acceptance, expires unpaid deposits, auto-confirms results and marks obligations overdue.
  Migrations 0011-0013 (expand, RLS, contract). **Legal review pending before real money.**
  Open for the owner: the result-based `loser_pays` pitch-fee split (ADR 0026, follow-ups).
- **Remote venue verification** (`feat/core-venue-verification`, ADR 0028): works the verify queue
  without visits. Operators send versioned Zalo/SMS inquiries (or log calls); replies are read by
  rules, then the LLM extractor, and become `operator_inquiry` observations with evidence links;
  3-day reply SLA with backoff retries. Owners claim a venue with a one-time code sent to its
  listed contact (hashed, rate limited, conflicts to review); owner edits are `owner`
  observations. Player reports are low-weight observations with account-age and learned
  reliability weights, a burst detector and review holds. Contract + API + a worker tick every
  10 minutes; Zalo ZNS behind `VenueMessenger` (503 with a code without keys). Migrations
  0017-0018.
- **Domain events and notification delivery** (`feat/core-notifications`, ADR 0029): a
  transactional outbox (`domain_events`, `publishEvent` in the producer's transaction; one line
  each in match accept, deposit paid, match closed and venue status change), a dispatcher with
  idempotent consumers (role `scm_notifier`), per-user preferences per category and channel, quiet
  hours in Asia/Ho_Chi_Minh (deferral; time-critical reminders bypass them), digests, and
  deliveries with leases, retries with backoff, permanent-failure codes and per-channel rate
  limits. Channels: in-app, web push (VAPID), Zalo ZNS and email (Postmark), fakes in tests; a
  channel without keys fails with `channel_not_configured`. Reminders (deposit due in 2 h, kick-off
  in 3 h, confirm the result) are rows plus delayed pg-boss jobs in `apps/worker`
  (`NOTIFICATIONS`), cancelled or no-ops when the state changed. API: inbox, read, read-all,
  preferences, push subscriptions, VAPID key, venue follows. Migrations 0019-0020.
- **Player channels without Zalo** (`feat/channels-webpush-sms`, ADR 0030, owner decision
  2026-12-04): web push is primary, the inbox always on, email optional. SMS (eSMS.vn brandname,
  plain GSM-7 templates in `packages/core/config/sms-templates.vi.json`) only for critical keys
  (match cancelled, deposit due soon, match starting soon): at once without push, otherwise a
  fallback 10-15 min later that a read or a push receipt cancels. Per-user and platform SMS caps
  per local day; quiet hours hold every channel except time-critical messages. Delivery reports
  webhook (token, idempotent). Owner-claim codes go by SMS to the venue's mobile number. Web
  push: 410 cleanup, payload cap, urgency/TTL per criticality, Topic de-duplication, receipts,
  test-push API. The player Zalo adapter is deleted (Zalo still serves venue inquiries).
  Migrations 0021-0022 (role `scm_sms_reporter`).

## Scheduler, ops and result-free fees (2026-12-04, ADR 0031)

- **No fee share depends on the result:** `loser_pays` is gone (400 `validation_failed`); the
  rules are `split_even`, `host_pays`, `guest_pays` and `custom` (fixed shares in the post that add
  up to the pitch fee). Migration 0023 turns every `loser_pays` row into `split_even`, the enum
  into text + CHECK. Shares are now on the public post.
- **One scheduler** in `apps/worker`: venue recompute (daily, then a discovery refresh), discovery
  refresh, match sweep, verification tick, notification dispatch/deliver/sweep, retention, rate-limit
  cleanup. Each job is a pg-boss queue with one cron entry (Asia/Ho_Chi_Minh) and runs under a
  lease in `scheduled_jobs` (single flight across workers, abandoned runs recorded), with a run log
  in `job_runs`. Flags: `SCHEDULER`, `JOBS_DISABLED`, `JOB_CRONS` (older flags still work).
  `GET /internal/jobs` (operator) and `GET /health/jobs` (503 when a job is late or failing).
- **Unpaid obligations:** `settlement.obligation_overdue` notifies both clubs' admins; reputation
  shows `unpaidObligationsCount` and the oldest overdue age; opponent suggestions lower the score
  with the reason `unpaid_obligation`.
- **Shared rate limiter** in Postgres (sliding window, hashed keys) for the discovery routes.
- **Retention** of delivered outbox events, delivery attempts, finished deliveries and job runs,
  with an optional archive (disk or R2). Migrations 0023-0024.

## Storage portability and crawl data at scale (2026-12-05, ADR 0034)

- **Supabase now, any Postgres + PostGIS later:** one idempotent bootstrap (`pnpm db:bootstrap`,
  also inside `pnpm db:migrate`) creates PostGIS and pg_trgm in `extensions` when missing, the
  `scm_*` roles, grants them to the service logins (Postgres 16+ `SET` membership, which a
  non-superuser owner like Supabase's `postgres` lacks after `CREATE ROLE`), sets each login's
  `search_path` and revokes the Data API roles. `pnpm db:check` and the API/worker startup checks
  report missing extensions, roles and migrations by code. The worker refuses a transaction pooler;
  web and API may use one (no session state, checked by a test; no prepared statements there).
- **Moving later:** `pnpm db:export` / `pnpm db:import` (our schemas only, one snapshot, manifest
  with counts, sequences, migration journal, extension versions; import bootstraps and migrates
  first, restores with triggers off and verifies). Runbook: `docs/engineering/deployment.md`.
- **CI:** new job `integration (PostGIS, Supabase layout)` on `postgis/postgis:17-3.5` with
  PostGIS in `extensions` and a non-superuser owner: migrations twice, `db:check`, the whole core
  integration suite, export/import into PostGIS-in-`public` and a table-by-table comparison, and
  the 100k-row crawl benchmark. It found and fixed four bugs PGlite hid (Date parameters in raw
  SQL, the postgres.js constraint name in the settlement retry).
- **Raw crawl documents** are content-addressed (sha256, gzip, checked on read) in a private
  S3-compatible bucket (Supabase Storage S3, R2, MinIO) or on disk; the database keeps metadata
  only. Snapshot rows are written in one statement per page before the bytes.
- **Crawl data at scale:** hash, BRIN and partial GIN indexes for the retention queries; a daily
  `crawl_retention` job expires old snapshot rows (keeping the latest per reference and listed
  images), collects their bytes after a 24 h grace with row locks, and expires job keys.
  Observations stay append-only. Benchmark at 100k rows in ADR 0034. Migrations 0029-0030.

## CI quality gates and a one-VPS deploy (2026-12-11, ADR 0042)

- **Lighthouse CI on every PR** against the production build, built with public env vars only:
  landing and dashboard (signed in), three mobile runs each, LCP / TBT (INP proxy) / CLS /
  transferred JS against DESIGN.md section 7 and the bundle budgets. A ratchet: over budget
  fails only when worse than the stored baseline plus tolerance. Pages are data in
  `tooling/lighthouse/config.json`; venue pages join there. `@lhci/cli` 0.16.1 is pinned in its
  own npm lockfile with a licence allowlist (one reviewed exception, see `docs/third-party.md`).
- **Images:** `api` (bundle only) and `worker` (production deps, tsx, Chromium headless shell),
  Debian slim pinned by digest, non-root. The worker image also runs migrations.
- **VPS deploy:** `deploy/compose.yml` with Caddy (TLS), the API, the worker and a `migrate`
  one-off; health checks on `/health` and `/health/jobs`, rotated logs, a persistent
  `CRAWL_CACHE_DIR` volume. `deploy/deploy.sh` migrates once, starts the API (healthy) and the
  worker, rolls back to the previous tag by itself on failure; `--rollback` by hand.
- **CI on main:** both images built and smoke-tested on every PR (PostGIS 17, TLS, health,
  dry-run and real crawl, rollback), pushed to GHCR on main, deployed over SSH when the deploy
  secrets exist (skipped otherwise).
- **Env templates** (`deploy/*.env.example`, names and comments only) are checked against the
  code in `pnpm verify`. Vercel settings and variables: `docs/engineering/deployment.md`
  section 9.

## Self-host on the owner's machine (2026-12-11, ADR 0049)

- **Production plan:** everything on the owner's laptop (no VPS, no Supabase yet) behind NAT:
  PostGIS 17, API, worker, web, a Cloudflare tunnel (no inbound port) and nightly backups, as an
  overlay on `deploy/compose.yml` (`deploy/selfhost/compose.yml`). The VPS and Supabase modes
  stay supported.
- **Limits:** every service capped, at most 4 CPUs and 12 GB together (worker 1.25 / 4.5 GB the
  largest, db 0.75 / 4 GB with 1 GB shared buffers).
- **Database:** the non-superuser `scm` login (CREATEROLE, BYPASSRLS) owns the database and runs
  the migrations, PostGIS and pg_trgm in `extensions`: the layout CI already tests.
- **Web image** built with `NEXT_PUBLIC_*` from GitHub repository variables, pushed to GHCR.
- **Pull-based deploy:** a `systemd --user` timer (`selfhost/pull-deploy.sh`, every 5 min) deploys
  the newest main commit whose Images run succeeded, with the deploy files of that commit; no
  self-hosted runner (public repo), no token, ETag + back-off, no retry of a failed commit.
- **Backups:** nightly `pg_dump -Fc`, 7 daily + 4 weekly, optional copy to a private R2 bucket;
  restore into a new database, tested in CI.
- **Installer:** `deploy/selfhost/install.sh` (no sudo): `~/scm-prod`, env files 0600 with
  generated secrets, the two timers. Runbook: `docs/engineering/deployment.md` section 11.
- **Ingress without a domain (ADR 0050):** `INGRESS=workers-vpc` (default): two edge Workers
  (`apps/edge`, `scm-web` / `scm-api` on workers.dev) reach web and api through Workers VPC
  services on the tunnel, which has no public host name. `cloudflared-hostname` once a domain
  exists. The installer sets every app URL from the two public origins; compose project
  `scm-prod`, no fixed container names, no host port. Deployed by the owner
  (`pnpm --filter @scm/edge run deploy`), never by CI.

## In progress

- **The owner's review of the running landing** (`cccuong-jason/landing11`, ADR 0090 to 0092, 0094 and 0095, stacked on landing10): new words and a sentence under each
  title that did not explain itself; the search bar asks four questions with pictures and a calendar; the three numbers moved into the first
  screen (ADR 0085); no section ends in a straight line; strengths as things, depth in layers, smooth answers, a way back to the top. The logo stands
  upright on the whole web app (ADR 0094), and so does the jersey of the app's icons. The five jobs are carried by the scroll, and the search takes any province or ward
  of the country, also by the names of before July 2025 (ADR 0095).
- **Tabs and choices move like rubber** (`cccuong-jason/rubber-tabs`, ADR 0093, stacked on landing10): one green thumb for every tab
  bar and choice of one answer in the app and the ops portal, which stretches, can be dragged and is loaded after the page. Waits for the owner's look.
- **The landing stands upright** (`cccuong-jason/landing10`, ADR 0087, stacked on landing9): Saira 800 upright in place of 900 italic,
  straight edges and rounded corners on the landing and the empty states. The approved movements and the tilted wall stay. Waits for the
  owner's look.
- **Three numbers on the landing** (`cccuong-jason/landing9`, ADR 0085, migration 0084, stacked on landing8 with the empty states merged
  in). `GET /v1/stats` counts finished games, venues on the map and provinces; the band shows games from 50 on, provinces below.
- **The landing as a changing room and a lit city** (`cccuong-jason/landing5`, ADR 0081). The approved prototype as the real
  page: three questions in a bar, the number of games and their lit courts, a panel per sport, and motion loaded after the page.
  Saira and the flat colours are tokens for the app pages that follow. Do not merge before the owner looked.
- **The rest of the landing** (`cccuong-jason/landing6`, ADR 0081, stacked on landing5). One evening told by the scroll: a team
  that becomes complete, strengths on the player card, four doors with the app's own screens, sports on their courts, questions, a
  last call and a foot with links. New sections go between the features and the
  sports, and between the sports and the questions (`story` and `end` in `app/[locale]/page.tsx`).
- **Venue photographs and the wall of screens** (`cccuong-jason/landing7`, ADR 0081, stacked on landing6), between the sports and the
  questions.
- **The comparison** (`cccuong-jason/landing8`, ADR 0084, stacked on landing7): five jobs go over to the app, then eight sports are
  played. Do not merge before the owner looked.
- **Empty states** (`cccuong-jason/empty-states`, ADR 0083, stacked on landing7). One component in two sizes for every page
  without content, an offline page kept by the service worker, and "create a game here" from an area of the map. Do not merge before the
  owner looked. Open: a switch for push notifications in the web app, for the button of the empty notifications.
- **One inbox for a person, and a reminder before a game** (`cccuong-jason/my-notifications`, ADR 0086, migrations 0082-0083).
  API, core and worker only. `/v1/me/notifications` with read, read-all and receipt, for people with and without a club;
  each row has `clubId` and `gameId`. The host and confirmed players are reminded 2 hours before a game, or at 20:00 the
  evening before when that falls at night, and again when the game moves to a new time. Next: the web bell on it and a switch for web push.
- **Push to the mobile app** (`cccuong-jason/mobile-push`, ADR 0082, migrations 0080-0081). API, core and worker only.
  - Channel `mobile_push` beside `web_push`; `POST /v1/me/devices`, `DELETE /v1/me/devices/{deviceId}` and
    `POST /v1/me/devices/test`; FCM HTTP v1 for Android, iOS devices are stored only.
  - Off until the owner sets `FCM_SERVICE_ACCOUNT_JSON`. The Vietnamese push texts need the owner's reading.
  - The missing route for a player without a club comes with ADR 0086.

- **Overture Places as a venue source** (`cccuong-jason/overture-places`, ADR 0073, migrations 0075-0076; the owner judges a
  sample first). A monthly import of names, phones and websites for seven sports, off and on
  probation: nothing of it is published. It only fills what no other source states, and it is one
  origin, never a second witness next to a Facebook page. Next: the owner's verdict on the sample.

- **Crawler for every sport, Exa discovery, Opus 5.6 extraction** (`cccuong-jason/crawl-multisport`,
  ADR 0058, migrations 0061-0062).
  - Per-sport venue facts (courts, surface, roof, hours, prices) as observations of the field
    `sport`; venue search filters by sport; the ops overview shows coverage per sport and province.
  - Source `exa` (paid): 200 requests a run and 2 USD a day by default, a dry run that prints
    queries and cost without calling, default scope Ho Chi Minh City and Ha Noi (owner). On
    probation until measured on a golden-set sample. No paid call has been made yet.
  - Extraction model, effort and prompt by configuration (`prompt-v2`; default model unchanged).
  - New directories: zidosport.com and pickleballplus.vn on; eight others off with the reason.
  - Next: the first dry run and the first paid run (`docs/engineering/deployment.md`, section 6),
    then label a sample of Exa pages.

- **Host reliability, schedule and district reads for card v5 and Home v5**
  (`cccuong-jason/reliability-schedule`, ADR 0057, migration 0058). Core, contract and API only;
  the UI wires them on PR #51.
  - `hostReliability` (`new`, `never_cancelled`, `rate`) on every match-post and game read,
    counted from history as the read-only role `scm_host_stats`; separate from fair play.
  - `GET /v1/me/schedule`: the caller's club matches and games, 7 days by default.
  - `district` on match, game, pin, schedule and venue list reads; null when unknown.

- **Attendance on club matches and the organiser's note** (`cccuong-jason/match-attendance`,
  ADR 0056, migrations 0059-0060). Core, contract, API and web server actions only; Home v5 wires
  the screens.
  - Each member of the two clubs is pending, going or absent, set by the player or their captain
    until kick-off, with an append-only log. The roster is the club's active members, live.
  - `MatchView` gains `attendance` (counts for both sides, the viewer's answer), `organiserNote`
    and `viewerTodo`; `GET .../attendance` lists the caller's own side by person.
  - Counts of the other side come through the read-only role `scm_match_counts`.
  - Notifications follow the answer (`cccuong-jason/absent-mute`, ADR 0056 addendum, migration
    0063): absent members get no match or attendance reminders, but
    still hear of a cancellation, the result and captain duties; pending members are asked 24 h
    before, and in the same message as "starts in 3 hours". No squad selection (owner decision).

- **Games individual players join, step 1** (`cccuong-jason/games-individual`, ADR 0053 accepted
  21 Dec 2026, migrations 0056-0057). Core, contract, API and worker only; the web flows stack on
  PR #51.
  - `games`, `game_places`, `game_events`; instant join by default, request mode, capacity under
    a row lock, one live place per player, waitlist per slot with move-up offers (2 h to
    confirm, 30 min within 6 h of kick-off), leave cut-off with late leaves on the player's
    reliability record, organiser actions (accept, remove, lock, cancel, mark paid, no-show).
  - Games without a club; RLS by organiser, participation, public visibility and share token;
    role `scm_game_system` for the sweep and the organiser webhook.
  - Per-person payment by VietQR to the organiser's own account (`GP` references), optional
    SePay matching on the organiser's own webhook; reminders 24 h before kick-off.
  - Seven `game.*` notifications addressed to people (club-less notifications).
  - `game_sweep` job (every minute): lapsed offers, payment reminders, played games.
  - One open feed for match posts and games (`/v1/discovery/feed`) and game pins for the map
    (`/v1/discovery/game-pins`, same pin shape as ADR 0055). One public game without signing in, for the mobile app:
    `/v1/discovery/games/{gameId}` (`cccuong-jason/public-game-api`).
  - Web (`cccuong-jason/games-individual-web`, stacked on PR #51's card v5): create-game form
    (positions for a fill-in, join mode, cut-off, price with the organiser's bank account; Home's
    empty day opens it on that date); game page with join, leave (late-leave warning), confirm a
    move-up, waitlist place, VietQR drawn on the server; organiser tools (requests, paid marks,
    remove, no-show, lock, join mode, cancel, share link, activity). Card titles and agenda rows
    open the game page. Quick join on the card: a free game joins at once (optimistic), a price
    or a position asks first in the confirm sheet with the leave rule; the toast offers undo
    while leaving is free (a held place before its cut-off, a waitlist place or a request
    always); a refusal shows under the button. A joined card stays in the Games feed in its
    place until kick-off (owner, 23 Dec 2026: `loadGamesFeed` adds the public games the viewer
    holds a place in), green "You're in" with "View game" to the page where leaving is. Joined
    games are also on Home's seven days and My games. The e2e seed has a game in
    every state.
  - Next: step 2, fixed sides (singles, doubles) for racket sports.

- **The invisible player** (`cccuong-jason/v16-shirt`, ADR 0061, stacked on the v13 integration PR; owner
  reviews). A kit with nobody in it is the logo, the icons, every hero (flat courts instead of
  photographs), the join moment and the empty, loading, not-found and error states. Teammates are rated on `/games/rate/[matchId]`.
  Then, after the owner used it (ADR 0062, amended ADR 0059): a shorter game card with its shirts on the
  button and the level as a mark; Home as the player's own page, without the map and the bands; our own
  sheet before the browser asks for the location, or an area picked by hand. No migration, no API change.
- **The page drawn twice** (`cccuong-jason/hydration-fix`): React error 418 on about 1 signed-in load in 40 came from
  the copy of React inside Next 15.5, not from our pages. `patches/next@15.5.29.patch` carries React's own later fix
  and `apps/web/tests/hydration-replay.test.ts` guards it. Drop the patch with a Next whose React has the fix.
- **The landing finds your game** (`cccuong-jason/landing-v2`, ADR 0063, stacked on the invisible player's PR; owner
  reviews). Sport, days, area and level answered on a drawn city (Ho Chi Minh City, Hanoi) with real open
  games, near misses with what differs, and the choices kept through sign-up. `/games` reads `area` and
  `level`; the open-game list and pins take `bandMin`/`bandMax`. No migration. Then, after the owner
  used it (`cccuong-jason/landing-layout`): the first screen in three zones with a third fewer words. Next: areas
  for more cities.
- **The art pack** (`cccuong-jason/art-pack`, ADR 0065, stacked on `cccuong-jason/landing-layout`; owner reviews). Our own
  cast, scenes, things and one icon set replace the empty kit wherever it did not mean a free place, and both icon
  libraries. A player may choose their figure (`player_preferences.figure`, migration 0066, additive; owner-only).
  With the Next patch below, React error 418 went from 24 to 0 of 160 cold loads. `e2e/narrow.spec.ts` keeps the
  main pages from scrolling sideways at 320 and 360 px (not yet: one game, event, member or vote, invite, leaderboard).
- **The voice** (`cccuong-jason/copy-voice`, stacked on the art pack; owner reviews, and may still change sentences). The
  texts a player meets first are simple and calm: labels are noun phrases, headings plain statements, no slang, and one lead
  line under four headings. A game one can still join is a
  "game" in the Vietnamese sense of an open call, a scheduled or played one a "match". The landing's layout holds longer sentences.
- **Areas and directions, server side** (`cccuong-jason/map-areas-routes`, ADR 0067). Every area of the map has
  OpenStreetMap's real outline (`map_areas`, migrations 0067-0068, additive; the worker's `area_outlines_refresh` fills
  it), searches take an `area` code, and an optional router on our own machine gives the way to a pitch. The
  owner turns the router on (deployment.md, 11.8).
- **Areas and directions, the screens** (`cccuong-jason/map-areas-routes-ui`; owner reviews). On Games a
  ward or city is picked by its shape, dims the rest of the map and lists only what is inside; its code is in the
  address. "Directions" draws the way over the map. Next: the owner's look, and the router on the server.
- **Ball force** (`cccuong-jason/ball-force`, ADR 0066, stacked on the voice; owner reviews). The landing asks with one
  picker card (sport, level, day) and sheets, and its first screen on a phone is three blocks. The ball tells the level
  there and in `/welcome`; no person does. The day is picked in a month calendar, today and thirty days on, and a far day
  holds through sign-up to Games. Next: the owner's look at it on a real phone.
- **Sign-in in Vietnamese** (`cccuong-jason/sign-in-vi`; owner reviews). Clerk's sign-in and sign-up forms, with their
  errors and the email code step, follow the page's language: our `Clerk` messages over Clerk's own pack
  (`docs/third-party.md`), sent only to those two pages. Next: the app's name in the Clerk dashboard (owner), and a look with real keys.
- **The sign-in banner** (`cccuong-jason/sign-in-scenes`, ADR 0068, stacked on sign-in in Vietnamese; owner reviews). One ball
  goes through all eight sports beside the form; the ball itself changes the scene. It rests while somebody types and has a
  button that stops it. Next: the owner's look at it on a real phone.
- **The sign-in banner on a phone** (`cccuong-jason/phone-scenes`, ADR 0068; owner reviews). Eight scenes of its own for the
  low strip: whole people on ground that is seen, and a strip as tall as Clerk's form leaves it.
- **A forgotten password** (`cccuong-jason/account-features`, ADR 0069; owner reviews). A link on the sign-in page and a page
  of its own: email, code, new password, signed in. Clerk stays the identity provider. The account page (email, password,
  Google, devices, deletion) follows in its own PR.
- **The account page** (`cccuong-jason/account-page`, on the one before, ADR 0069; owner reviews). Email, password, Google, devices and
  deleting the account, with a fresh proof where Clerk demands one. `users.email` follows Clerk's primary verified address. An address of
  another account has a screen instead of an error. What a deleted person paid stays in the team fund without them. Migrations 0069 to 0072. Tried with Clerk's own code against a faked API, not live.
- **Profile pages** (`cccuong-jason/profile-pages`, on the one before, ADR 0070; owner reviews). The card, information, account and
  deletion pages in the colour of the sport, a position for each of eight sports from one source (migrations 0073 and 0074,
  additive), matches counted for each sport, and a page for the public card. Skills and level stay football's; ADR 0071 proposes them for
  each sport and waits for the owner's yes on the skills.
- **The drawn card, its picture and its editor** (`cccuong-jason/card-ui`, ADR 0076 part 2, on `card-core` and `info-font`). The shirt-shaped
  card with two sides, six designs and a colour of one's own on `/profile` and the public card, the editor on `/profile/card` with a
  picture cut out on the device, the strengths page after a game, and a picture to share. The owner looks first; do not merge.
- **Strengths, designs and the look of a card** (`cccuong-jason/card-core`, ADR 0076). Core and API only: up to two strengths for up to
  three people after a game or a match, numbers from different people and in daily batches, designs earned by playing, a colour, and a
  picture that is written anew, reported and really deleted. Migrations 0078 and 0079, additive. The 1 to 5 ratings stay until the web
  has moved; wards for one design are counted by `loadPlayedWards` (ADR 0077).
- **Few words** (`cccuong-jason/pages-4`, ADR 0080) replaces the stack below: the parts for games, Home as next game, what waits,
  week and games for the player; My schedule as the month itself; Find a game as the map with a dock of sports and one list. The streak, the last result, the card in short and the
  list of teams left Home. Do not merge before the owner looked.
- **The new layout** (`cccuong-jason/new-layout`, parts in `cccuong-jason/new-layout-base`, ADR 0078). Holds the open web work
  of #94, #96, #101 and #102, which do not go live alone. Panels on a darker ground, one main action in a dock, five places
  instead of menus and tabs. First pages on it: one game and the schedule; then
  (`cccuong-jason/layout-start`) Home, opening a game, the first questions, the way to a team, not found and errors;
  (`cccuong-jason/layout-map`) games, my map, the meeting point and the venues; (`cccuong-jason/layout-team`) the team and
  club pages; and (`cccuong-jason/layout-card`) the card, its editor, strengths, information and account. Not to be merged to
  `main` before the owner has seen it.
  Second round after the owner's look: a day as a calendar sheet, a lead sentence on every page, pale sun, one filled
  field style (shared parts, the schedule, one game, the four finding pages, the team and club pages, the card and account pages done).
  Third round, the owner's choice of drawings (ADR 0079): nine shared parts in `components/play` for level, status, choice,
  field, game card, row, month, steps and time. Done in the gallery, on the schedule, one game, the games map, the venues,
  the calendar, the team and club pages, and the card and account pages, where a player now chooses who sees the card; Home, the
  first questions and opening a game in five steps are on `cccuong-jason/layout-start`.
- **My map and a fair meeting point, server side** (`cccuong-jason/my-map-core`, ADR 0077). Wards really played in, for the player
  alone (`GET /v1/me/wards`), and the venue that is fair to two to four people with minutes from our router
  (`POST /v1/map/meeting-points`). Migration 0077, grants only. The screens (`cccuong-jason/my-map-ui`,
  stacked on it; owner reviews) are `/games/mine/map` and `/venues/meet`, on a plain map of our own outlines without tiles.
- **Facts stand upright** (`cccuong-jason/info-font`, ADR 0075; owner reviews). Labels, values, table cells and notes about data use
  Info Condensed, a face of their own, always upright. A page or a card slants one text at most: its biggest number or its title.
- **Open games from other sites** (`cccuong-jason/partner-games`, ADR 0074, proposed). A dry-run command reads the public list of open games on
  vmito.com: sport, time, venue, area, level, price and free places, never a title or a person. The source is off, nothing is stored and no
  screen shows it. The public page holds the 12 soonest games only. Next is the owner's call: ask the site for permission or a feed first.
- **Session tokens from the native app** (`cccuong-jason/native-session-tokens`, ADR 0072). The API takes a bearer token without an
  `azp` claim; one that names an origin off the list is still refused. Not tried with a token of a real app.
- **The first questions** (`cccuong-jason/onboarding`, ADR 0064, stacked on the landing's PR; owner reviews). `/welcome`
  dresses the invisible player answer by answer, then shows real games that suit; `/onboarding` is only about teams.
  Answers are saved per account (`player_preferences`, migrations 0064-0065, additive); position and area stay on
  the device. Next: the art pack's drawings; a look at Clerk's own forms in our theme with real keys.
- **Games page and game page in the v11/v13 look** (`cccuong-jason/v11-games`, ADR 0060; stacked on
  `cccuong-jason/web-v9`). No migration, no API change. Ball piles on the map, a stack of sports as
  the overview, then one card per game under a rail of kick-offs, with the map flying to the
  chosen venue and back; the game page gets the sport hero, the line-up and a still venue map.
- **Visual system v13** (`cccuong-jason/web-v9`, ADR 0059, stacked on the Games map PR; owner reviews).
  Web only, no migration. Rendered balls and courts per sport, soft corners, Nunito headings; one
  `GameCard` per game with a shirt per place, shared by Home, Games, the landing page and the create
  form; Home with the next match in its sport's picture, a curved week and a live map. The Games
  pages (ADR 0060), teams, profile and landing follow in their own PRs on top of it.

- **Map-first Games page** (`cccuong-jason/games-map`, ADR 0055 building on the ADR 0054 plan;
  stacked on the games web PR, which is stacked on the player-first shell PR). No migration.
  - `/games` is a map: MapLibre GL 6.23.0 on OpenFreeMap tiles with a token-built light and dark
    style, loaded lazily (first-load JS 238.5 of 240 KB). Split view on desktop, bottom sheet on
    phones; one pin per place with sport colour, count, level-fit ring and a closing-soon pulse;
    clusters wherever markers would overlap; a scoreboard popup; search by city, ward or venue; sport chips and a
    14-day strip; the URL holds the view.
  - Core and API: `searchOpenMatchPins` (`GET /v1/discovery/match-pins`, public and per club),
    `searchMapPlaces` (`GET /v1/discovery/places`), map boxes on the open-match query and a
    `placement=unplaced` filter for games with no position.
  - Location stays on the client: geolocation only on request, the map and URL centre on a
    2-decimal (about 1 km) point, and the PostHog and Sentry SDKs drop `box`, `lat` and `lng`
    from every event.
  - Games individual players join (ADR 0053) are on the same map: game pins merged with match
    pins per place (one pin, combined count, a ticket mark), game tickets in the list next to match
    cards, a popup link to the game; "Create game" opens `/games/new`. Stacked on the games web
    PR (`cccuong-jason/games-individual-web`).
  - Clusters never overlap (a drawn-box rule at every zoom); a cluster is a night pill with sport
    discs and fans out when its places share one block. The map follows the calm rules (no
    outlines; the popup uses the match card's parts and, like the cards, shows no money).
  - Owner feedback (MAPFIX): ticket titles take two lines in the side list; the phone's peeking
    sheet shows one compact card (nearest or soonest place); the fan chip clears the attribution;
    the list header is one line with a filters sheet (day, notes, legend).
  - MAPV5 (owner, 23 Dec 2026): team posts on the map only for captains, who get "All / Per
    person / Team" in the list (All by default; `for=me`, `for=team`); a joined game stays until
    kick-off even once locked (as #55's feed); the map chrome in visual system v5 (sharp, flat, Barlow, status-only
    colour; neutral basemap); the viewer's own games stay in place ("You're in", #55); #51's
    games list tests run on the map. /games first load 239.7 KB of 240.
  - Open: whether the side list should use a compact row instead of the full match card.

- **Sports and game formats on match posts** (`cccuong-jason/match-post-formats`, ADR 0052,
  migrations 0054-0055). Core, contract and API only; the web match card builds on it (ADR 0051).
  - `sports` table (eight seeded sports with their formats and pitch sizes); `match_posts` gains
    `sport`, `format` (`team_match` only: a post stays club against club), `gender_mix` and
    `amenities`; `pitch_type` is nullable. Existing posts are football team matches.
  - Derived `postState` (open, locked, cancelled) and `postedAt` on the public post; the feed
    filters by sport and format.
  - Planned next for the web: map-first Games (ADR 0054, proposed).

- **Player-first shell, first slice** (`cccuong-jason/player-first-shell`, ADR 0051, owner
  decision 2026-12-20; in review, the owner checks the UI taste before merging). No migration.
  - The signed-in web app is player-first and multi-sport: Home, Games (open games, my games),
    Profile (player card + stats, card creation with the ADR 0039 consent), Teams (my teams;
    the club pages moved under it, URLs unchanged) and Venues (search near the browser's
    position). A two-row top bar replaces the sidebar; the section menus fold into a sheet
    below 1024px.
  - No club needed outside Teams: `requireClub()` redirects to `/teams`; `/onboarding` (join or
    create a team) is optional and inside the shell; signed-in landing is `/home`.
  - New palette: `stadium` chrome, lime kept for actions, `family-*` card gradients by sport
    family, `band-1..5` level chips; radius 6px; flat chrome.
  - Every signed-in page is about 11 KB lighter (mobile sheet loaded on first open, no Radix
    scroll area); 13 routes left the bundle baseline.
  - E2E seed: a second club, a played match with confirmed rosters and three opponent ratings,
    an upcoming confirmed match and one the host called off, 25 open team matches from twelve
    host clubs (eight sports, Ho Chi Minh City and Hanoi, crawled and free-text venues, with and
    without deposit, every level range, gender mixes, amenities, sparse rows), a badminton club
    and a player without a club.
  - Data gaps found (not invented on screen; designed empty states instead): the player card
    is football-shaped (positions GK..FWD); no web flow to post, open or accept a game, and no
    match detail page; the notification inbox is per club (empty without one); no player
    location or "near me" for open games (posts are listed soonest first); no per-player match
    history read model; no structured district on venues or posts (the card shows the post's
    free-text address); no public team page (a match card links to its venue only).
  - Match cards (component-first pass): Material Symbols (filled, Apache-2.0, generated at build
    time) for cards and badges, lucide for chrome; own glyphs (people in poses, futsal ball,
    paddle) and top-down courts per sport in true proportions; a `sport-<id>` colour pair per
    sport. One `MatchCard` shell, four variants (scoreboard, sides, ticket, lineup) and badges
    by meaning, shown only when core data backs them. Games and Home show real team matches
    (scoreboards) with a sport filter with counts; My games rows carry the sport glyph and the
    post state. Every variant, sport, state and badge is in the env-gated gallery
    (`/gallery/match-cards`, `COMPONENT_GALLERY=true`) from typed fixtures.
  - Floodlight art direction (owner, 21 Dec 2026; DESIGN.md section 9, ADR 0051 addendum): the
    cards are a night stadium in both themes (sport surface in perspective with its court lines,
    beams, lamps, vignette, grain), with an LED clock (Share Tech Mono, digits only), Oswald
    labels, metal crests and prices, glow chips, stickers for starts soon, last places and new,
    and a ticket stub for a per-player price. Fixed heights (264px, 216px on a phone), at most
    three badges with the rest behind "+N" (native popover), no repeated lines. Home agenda rows
    lead with a sport tile and wrap their titles. An e2e helper measures text contrast on the
    drawn surface (`e2e/night-contrast.ts`).
  - Decluttered card (owner, 21 Dec 2026; ADR 0051 second addendum): sport chip only on top,
    the day in the LED caption, one status at most (no "+N"), fit as a lime level band, trust
    as a mark after the venue name. Deposits are hidden from every screen behind
    `SHOW_DEPOSIT` (`lib/features.ts`); the data and core are unchanged. The card sizes itself
    by its own width (compact in a narrow column too).
  - Calm player pages (owner, 22 Dec 2026; DESIGN.md section 5.1, ADR 0051 third addendum): no
    dividers or outlines (filled `surface` tiles apart by space), a one-row top bar (brand,
    sections, Find a game, bell, avatar with the team switcher), Home with one focal point (the
    next agreed match as the only large night card, compact open-game cards in a rail, neutral
    side tiles), one-line meta rows, compact money in cards and rows, first-name greeting.
  - Card v3, first part (owner, 22 Dec 2026; ADR 0051 addendum): no money on match cards,
    head-to-head crests in three centred columns, one straight status pill ("1h20 left to
    accept" with a pulsing dot, "2 players missing"; "new" dropped), a five-bar level meter. The
    venue footer (distance, amenities), fair-play stars and the calendar Home wait for card v4.
  - Visual system v5, card v5 and Home v5 (owner, 22 Dec 2026; DESIGN.md, ADR 0051 last
    addendum): replaces Floodlight. Flat and sharp, colour only for status, Barlow Condensed;
    cards with one action (join a game, accept a match for a team); Home as seven days, the next
    match and the games to join. Host reliability, districts and the viewer's schedule come from
    ADR 0057, attendance and the organiser's note from ADR 0056. Cards have their sport's playing surface
    behind the content; a team's head count has no denominator (owner, 23 Dec 2026).
  - Card data gaps: the "fits your team" badge needs a settled level, and with the interval
    width core uses (k = 2) even a settled team spans almost every band, so core's
    declared-band fit says yes to nearly every post (the card claims a fit only once the viewer's
    level is settled; no seeded team is); "deposit paid" and the opponent's name need the
    player's own match views on a card (My games is still an agenda list); "long-standing host"
    needs 20 settled matches (no seeded team has them); no venue in the seed is `verified` or
    `owner_claimed` (crawl-only data reaches `multi_source`); places, waitlist and per-person
    price wait for ADR 0053.

- **Backend debt: result disputes, phone verification, API sign-up** (`feat/backend-debt-disputes-otp-signup`,
  ADR 0041, migrations 0043-0044). Core, API, and the web formatter and service worker only.
  - Disputed results: operators list, read (claims, check-in evidence, event log) and decide a
    result or a void with a reason code; one appeal within 72 h; the decision is final after
    the window (or at once after an appeal) and only then moves the deposit and ratings. A void
    is a new terminal status `voided` (deposit refunded, no reputation effect).
  - Phone verification by SMS code (hashed, 10 min, 5 tries, 60 s cooldown, shared budgets per
    number, address and user); `users.phone_verified_at`. Accepting a deposit match needs a
    verified number (flag on by default).
  - `GET /v1/me` and sign-up on the first API call (verified email, idempotent under
    concurrency); `deleteUserAccount` clears `owner_claimed`; dates in notifications are
    formatted; `/sw.js` posts push receipts.
- **SEO venue page data** (`feat/seo-venue-pages-data`, ADR 0043, migrations 0045-0046). Core,
  contract, API, worker and web route handlers; no page components yet.
  - Slugs for every venue (generated-label venues too) with an append-only history: renamed
    and merged venues answer 301 with the canonical slug; a slug never changes owner.
  - Page payloads (`GET /pages/venues/{slug}`, `GET /pages/areas/{province}[/{ward}]`): facts
    with trust status, source attribution (ODbL for OSM), nearby venues, breadcrumbs,
    alternative names, robots, canonical, hreflang, JSON-LD (only trusted facts; prices only
    when verified). Public cache headers, ETag and 304.
  - Indexing policy as data (`SEO_PAGE_RULES`): noindex for possibly closed, generated-label
    single source, thin venues and areas with fewer than 3 indexable venues.
  - Sitemaps (`/sitemap.xml`, `/sitemaps/*.xml`, split by province) and `robots.txt` as Next
    route handlers; sitemaps stay off until `SEO_PAGES_PUBLIC=true`.
  - Page changes and merges write outbox events; the `seo_revalidate` job sends their cache tags
    and paths to the web's secret-protected `POST /api/revalidate` (on-demand ISR).
  - Real run (OSM extract, dry run): 2,052 venues, 396 indexable, 1,656 noindex (generated label,
    one source); 21 of 34 province pages indexable; 30 venue sitemap files.
  - URL segments and thresholds stay as starting values (owner, 2026-12-11).

- **Official ward list, jsonb fix, one pin rule** (`feat/seo-wards-gazetteer`, ADR 0046; no
  migration). Crawler, core and worker.
  - `packages/crawler/config/wards.json`: the 3,321 units since July 2025 (GSO codes, up to
    Resolution 388/NQ-UBTVQH16; official documents, IP Law Art. 15), rebuilt by
    `scripts/build-wards.mjs`. SEO ward pages need a ward in the list and take its official
    name; names that fold alike in one province get a GSO-code slug.
  - jsonb columns decode once: a venue named "7" no longer breaks its recompute.
  - The coverage report places pins with the extract's `provinceOf`, like SEO pages.
  - `SEO_PAGE_RULES` registered in the config store as `seo_pages` (versioned, visible; no live
    consumer yet).
  - Real run: still 7 ward pages (all found in the list); OSM rarely writes current-form wards.
    Former-to-current mapping and ward outlines are open questions.

- **Live config, venue numbers, verification screens** (`feat/ops-portal-live-config`, ADR 0044
  amendment, no migration).
  - Player card rules, phone verification (tunables, budgets, the deposit rule) and the crawl
    verification config (judge and accuracy, ADR 0045) are read live from the config store.
    `REQUIRE_VERIFIED_PHONE` and `LLM_JUDGE_*`, when set, still win.
  - The snapshot viewer leaves a number visible only when a live venue lists it publicly in venue
    truth; every other number is masked. The judge's quotes get the same mask.
  - Portal screens `Verification` (verdicts per field, a venue's verdicts and judge answers, the
    judge's budget and runs) and `Source accuracy` (weekly precision with trend, approve or
    reject prior proposals, audited; the priors in force).
  - Prior decisions and the accuracy job compare against the store's venue truth priors, not
    the code defaults.

- **Ward mapping and OSM ward outlines** (`feat/seo-ward-mapping`, ADR 0047, migration 0051).
  Crawler, core, contract and worker.
  - `packages/crawler/config/ward-mapping.json`: 10,565 former wards, communes and towns and the
    current unit each became, parsed from the 34 resolutions 1654-1687/NQ-UBTVQH15 (resolution
    number per row; official documents, IP Law Art. 15) by `scripts/build-ward-mapping.mjs`.
    Every province reconciles with the official list; 580 split former units are on a review
    list and never place a venue.
  - Ward outlines from the cached OSM extract (`admin_level=6`, 3,304 of 3,321 units), built
    into `CRAWL_CACHE_DIR` on first use, never committed. A precise pin inside an outline (at
    least its accuracy, and 20 m, from the edge) places the ward.
  - Ward order: current-form address, then outline, then mapping. `venue_pages.ward_basis`
    records which; a classifier version re-places every venue once when outlines or mapping
    change. Ward pages placed by outlines carry the OSM notice (`AreaPage.boundaries`).
  - Real run: 1,751 of 2,052 venues with a ward (was 7), 569 ward pages (was 7; 28
    indexable): 1,744 by outline, 7 by address. Only 34 OSM venues have an address; the
    mapping serves directory and web page sources.

- **Ops portal and config store** (`feat/ops-crawl-portal`, ADR 0044, migrations 0047-0048).
  Internal staff screens at `/[locale]/ops` (404 for everyone else) and their API under
  `/internal/ops/*`.
  - **Staff roles** viewer < operator < admin, granted only by CLI
    (`pnpm --filter @scm/core staff grant --email <e> --role <r>`). Every write is audited with
    before and after (`ops_audit_log`, append-only).
  - **Config store** (`packages/core/src/config-store`): versioned override documents per module,
    validated by each module's Zod schema; effective = code defaults + latest version; diff,
    history, rollback (to any version or to the defaults). Readers cache for 30 s, so jobs pick
    up a change without a restart; environment variables keep the last word. Registered: venue
    truth, closure, discovery, crawl politeness (per-host and per-source rates), crawl
    retention, entity resolution, player card, result disputes, phone verification, crawl
    verification and scheduler crons.
  - **Screens:** overview (runs, failures, blocked sources, queue depth, coverage), sources
    (switch, rates, licence), runs (request a dry or live run, cancel, history, per-step counts,
    text-only snapshot viewer with PII masking), frontier and cells (re-queue, mark done),
    reviews (venue matches, flagged closures), config (edit with errors in place, diff,
    publish, rollback), secrets (set / not set per service), audit log.
  - The worker claims portal run requests every minute (`crawl_run_requests`).

- **Crawl-only verification** (`feat/crawl-verification-llm-judge`, ADR 0045, migrations
  0049-0050). Core, worker and API only.
  - Zalo is out of scope: `VENUE_INQUIRIES` (default off) keeps the verification tick and the
    API from contacting venues; the parked Zalo code is unchanged.
  - Deterministic corroboration per venue and field (existence, status, name, location, phone,
    pitch sizes, price per slot, opening hours): `corroborated`, `single_source`,
    `conflicting` or `stale`, with evidence, written on every recompute. Nothing is called
    "confirmed".
  - An LLM judge behind a provider interface (Anthropic, default `claude-haiku-5-5`, or any
    OpenAI-compatible endpoint) reads stored snapshots (personal data filtered) for conflicting,
    stale and single-source facts. Answers need exact quotes; accepted ones become low-weight
    `llm_assessment` observations that never witness, never count as activity and never close
    a venue. Cache, daily token and cost budget (hard stop), run log. Without a key it logs
    `not_configured`.
  - Weekly per-source precision (leave-one-out) per kind and host, with bounded prior proposals
    that apply only after an operator approves them.
  - Operator API under `/internal/crawl/verification/*`.
  - Golden set of 100 Hanoi venues from a real crawl: listings and OSM values all right,
    Common Crawl web pages all wrong, corroboration barely occurs yet (661 of 662 venues on
    one source family; the match review queue is what joins them).

- **Source independence, probation, OSM to directory matching** (`feat/verification-independence-recall`,
  ADR 0048, migrations 0052-0053). Core, crawler and worker only.
  - Sites one company runs are one source: registrable domain, brand, configured groups, a
    shared site number (`source_site_links`, rebuilt daily, number hashed) and mirrored pages.
  - Registry sources have a trust; Common Crawl is on probation: its observations are stored
    with their origin but neither corroborate nor publish (`venues.publishable`: no search row,
    SEO page or sitemap entry). The golden-set eval fails if a source below 85% is not on
    probation. Tighter Common Crawl URL filter (113 kept pages of the Hanoi scan down to 6).
  - Matcher `er-v2`: pitch count, positive coarse distance for strong names, tolerant pitch
    sizes, and the `no_geography` veto. Synthetic set (835 pairs): 222 auto-merges at precision
    1.000 (er-v1: 198). Hand-labelled Hanoi sample (26 OSM to directory pairs): 5 auto-merges, all
    right, none of the 6 different pairs merged; 5 venues gain a second independent source (er-v1:
    0), 12 more pairs wait in review.

- **Unnamed venues and closure hints** (`feat/unnamed-venues-closure-hints`, ADR 0040,
  migrations 0041-0042). Core and API only.
  - Unnamed OSM pitches are published with a generated label ("Football pitch near <street,
    landmark or ward>", a message key with a place param). Any real name wins. Labels are
    never name evidence, and coverage counts them apart.
  - Closure hints, `not_seen` (half weight) and contradictions (check-ins, confirmed matches,
    opening posts, verified "open") decide `possibly_closed`. It takes two independent
    witnesses inside 60 days. The decision log is append-only and rebuildable; operators read
    it at `GET /internal/venues/{venueId}/closure-decisions`.
  - A single crawled "closed" no longer flips a venue.

- **Player card** (`feat/player-card`, ADR 0039, migrations 0039-0040). Core and API only; no
  pages yet (the visual style comes first).
  - **Rosters:** after a played match each captain lists who played, missed or cancelled late.
    The other captain confirms or disputes it; an undisputed roster confirms itself after
    48 h. Only confirmed participants count anywhere.
  - **Layer 1, verified reputation** (always public on a public card): confirmed matches,
    show-up rate, no-shows, late cancellations, upheld fair-play reports, member since, streaks,
    badges from `packages/core/config/player-badges.json`.
  - **Layer 2, level from results:** Weng-Lin Bradley-Terry team ratings (MIT reference,
    own code, property-tested; TrueSkill avoided). Only results both sides confirmed count, and
    no money is tied to it. The band is public only at the 60th percentile or above of active
    players in the province (at least 10) with sigma <= 5.
  - **Layer 3, peer ratings:** up to 3 opponents and 3 teammates per match, six attributes
    scored 1-5, open for 72 h.
    - Weights: opponents 1.0, teammates 0.4; new raters count half.
    - Abuse resistance: rater credibility from agreement with consensus, penalties for
      reciprocal pairs and rating rings, Bayesian shrinkage.
    - Publishing: only the top 3 established strengths (8 weighted ratings from 3 teams), with
      "from N ratings by M teams".
  - **Rating prompt:** sent through the notification pipeline (`player.rating_invite`, inbox
    and web push, quiet hours respected).
  - **Public card:** a JSON card with Open Graph fields by share slug; the image renderer is an
    interface for now.
  - **Data rights:** consent (versioned terms), export and delete. A deleted player's given
    ratings survive only as anonymous per-player totals.
  - **Role and job:** new role `scm_player_stats`, with column grants only on other domains.
    New job `player_stats_refresh` every 5 minutes.

- **Geocoding and entity resolution** (`feat/geocoding-entity-resolution`, ADR 0037,
  migrations 0035-0036):
  - **Geocoding:** addresses are geocoded with Nominatim. It is behind an interface,
    `NOMINATIM_URL` selects the instance, and it runs under the public instance's usage policy:
    15 s spacing through the shared host limiter, every answer cached for good in
    `geocode_cache`, OSM attribution kept.
  - **Address normalisation:** abbreviated markers, the 2025 merger, house-number ranges and
    alleys, a query ladder from the venue name down to the former district.
  - **Geocodes are observations** with their method, level, radius and confidence. Ward-level
    and coarser pins never become `venues.location`, and never pass the crawler's area gate as
    if exact. Job `venue_geocode` is off unless `GEOCODER=nominatim`.
  - **Entity resolution:**
    - a blocked (geohash, phone, name token), transparent log-odds matcher with
      auto-merge/review/distinct bands and vetoes;
    - a nightly `venue_dedupe` job;
    - reversible merges (append-only merge/split log, `venues.merged_into_id` projection
      rebuilt from it);
    - an operator review queue (`/internal/venue-matches`, merge, keep separate, split) whose
      decisions are labels.
  - **Evaluation:** 735 labelled pairs. Auto-merge precision 1.00 at recall 0.68 (the old
    rules: 0.87). CI fails below 0.98.
  - **Try it:**
    `GEOCODER=nominatim pnpm --filter @scm/worker crawl --area hcmc-district-7 --sources thegioithethao,toplist --dry-run --geocode 20 --dedupe`.
- **Geocoded pins lie where the address says** (`geocode-place`, ADR 0098, migrations 0085-0086):
  - **Why:** one of the first three exact pins in production was 6 km off; the geocoder is off.
  - **Rules:** an exact pin needs the road, the number and the place to agree: inside a present ward
    on the land of the ward in the address, or within 100 m. A road or a name alone is never exact.
  - **Judged again** from the cache, without requests: `worker geocode-rejudge`. A wrong pin stops
    counting; no observation is deleted.
  - **Measured offline** on 630 addresses: 130 exact pins, 96.9 % within 500 m. A live sample of 40
    gave 10 exact pins; 8 of the 9 that could be compared are within 500 m.
- **Dataset sources: OSM extract and Common Crawl** (`feat/crawler-osm-extract-commoncrawl`,
  ADR 0038, migrations 0037-0038): sources that work from a host that Overpass, DuckDuckGo and
  the Common Crawl index server refuse. `osm_extract` reads Geofabrik's Vietnam extract (md5
  checked, downloaded only when it changed, streamed with `@osmix/pbf`, parsed once per extract),
  clusters pitches into venues and runs once per province from the weekly `osm_extract_refresh`
  job. Objects that leave the extract become `not_seen` events (`crawl_item_events`, projection
  `crawl_source_items`), never deletions; ODbL attribution is stored with every area document.
  `commoncrawl` scans Common Crawl's index files on `data.commoncrawl.org` (resumable, 1 request/s,
  polite 503 retries) for `.vn` venue URLs and directory hosts, reads captures by byte range, and
  offers pages that yielded a venue to the frontier for a live re-fetch. Both need
  `CRAWL_CACHE_DIR`. Try it:
  `CRAWL_CACHE_DIR=.data/cache pnpm --filter @scm/worker crawl --area provinces --source osm_extract --dry-run`

- **Crawler: Vietnam scope, registry, frontier, keyless sources** (`feat/crawler-vietnam-sources`,
  ADR 0035, migrations 0031-0032): the crawl scope is Vietnam (Natural Earth outline, islands,
  Hoang Sa and Truong Sa) with gates that record `outside_vietnam` and `outside_area` (a run keeps to its area); the 34 provincial-level
  units after Resolution 202/2025/QH15 are areas, and the address parser maps former provinces
  to merged ones. Sources are rows in `crawl_sources` (copied from
  `packages/crawler/config/sources.json`, the operator's `enabled` switch survives). Per-unit
  state in `crawl_cells` (leases, cursors, due times, backoff) and a URL frontier in
  `crawl_frontier` (canonical de-duplication, priority, per-host fairness, retries, conditional
  requests) make a nationwide crawl resumable and incremental. Keyless discovery: SearXNG
  (`SEARXNG_URL`) and DuckDuckGo HTML (challenges are recorded as `search_challenged`, never
  solved), Vietnamese query templates per locality. Directory adapters with recorded fixtures:
  thegioithethao.vn, toplist.vn, datsan247.com (sanbong.vn and others that block AI crawlers are
  excluded). Rule-based extraction `rules-v2` (VND prices, pitch types, phones, addresses,
  hours). Try it:
  `pnpm --filter @scm/worker crawl --area hcmc-district-7 --sources osm,thegioithethao,toplist --dry-run`
  (prints fetched, candidates, merged and dropped by reason per source).

- **Crawl coverage, change detection, social registry** (`feat/crawler-coverage-changes`,
  ADR 0036, migrations 0033-0034): a coverage projection per province and source (venues,
  share with price, phone, Zalo, pin and its precision, hours, photos, verified; unique venues
  per source and an overlap matrix), refreshed by the daily `crawl_coverage_refresh` job and
  read from pre-aggregated rows: `GET /internal/crawl/coverage`,
  `pnpm --filter @scm/worker coverage [--province id] [--refresh]`, and `crawl --dry-run
--coverage`. Re-crawls compare each reference with its last reading and append typed events
  (`price_changed`, `hours_changed`, `phone_changed`, `zalo_changed`, `closure_hint`,
  `opening_hint`; `GET /internal/crawl/changes`); pages and units that change are re-read
  sooner with a higher priority, unchanged ones back off, within per-source bounds. Each
  Facebook group, Page and TikTok profile is now its own independent witness in venue truth.
  Social targets live in `crawl_social_targets` (the file is the seed) with an operator switch
  (`/internal/social/targets`).

- **Venue inquiry agent over a personal Zalo account** (`feat/zalo-inquiry-agent`, ADR 0032,
  migrations 0025-0026): replaces ZNS for venue verification (owner decision 2026-12-04). A pure
  conversation state machine asks five things (operating, pitch types, prices, hours, booking
  contact) with catalog-only Vietnamese copy; the LLM (Haiku 5.5, `conversation-v1` prompt) only
  reads replies. Answers become `operator_inquiry` observations with the venue messages as
  evidence. Account safety: 08:00-20:30 local, 15 new contacts/day and 4/hour, 2-week warm-up,
  human-like delays and typing, at most 2 unanswered messages, pause on block/rate limit/lost
  session, kill switch in the database and env. `draft_only` (default) or `auto`; operator API to
  list conversations, approve/edit/discard drafts, write, take over, resume, close, pause all.
  Opt-out is permanent and enforced on every send path. zca-js 2.3.0 in `apps/worker`
  (`docs/third-party.md`). No owner UI yet.

- **Social sources through a headless browser** (`feat/crawler-social-sources`, ADR 0033,
  migrations 0027-0028): Facebook Pages (posts, about) and public groups the one dedicated account
  can already read, and TikTok venue profiles and searches (captions and on-screen text from page
  data, no video). A Playwright Chromium fetcher behind the crawler's `Http` interface, with a
  persistent profile logged in once by the owner (`pnpm --filter @scm/worker fb:login`). Human
  pace: 40/30 page loads a day, 4 per 20-minute tick, random gaps and scroll pauses, 08:00-21:30
  local. Hard stop on any checkpoint, CAPTCHA, login wall or rate-limit page: the platform halts,
  `social_crawl_tick` fails with `social_source_halted` (so `/health/jobs` alerts) until the owner
  resumes (`/internal/social/sources`). Only venue facts are kept: no poster names, profile links,
  avatars or comments; phones only when tied to the venue. Snapshots expire after 30 days
  (`social_retention`). Off by default (`SOCIAL_CRAWL`), kill switch `SOCIAL_KILL_SWITCH`. Rule
  extractor only unless `SOCIAL_LLM_EXTRACTION=true`.

- **Discovery** (`feat/core-discovery`, ADR 0027, migrations 0014-0016): the read side. Venue search on a projection
  (`venue_search`, `venue_search_prices`) with radius or map box, pitch type, open at a local time
  (overnight hours handled), price of that slot, minimum trust, accent-insensitive name search
  (`pg_trgm`) and a documented relevance score; open-match discovery with Glicko-2 level
  compatibility and blocks both ways; opponent suggestions with reason codes; club discovery
  profiles and blocks. Rate limits and cache headers on the public routes. Contract + API only,
  no UI. Refresh the read model after ingest or recompute:
  `pnpm --filter @scm/core discovery:refresh` (add `--all` to rebuild).
  The refresh, the shared rate limits and the unpaid-obligations signal landed with ADR 0031.

## Decided (owner, 2026-12-03)

| Topic                         | Decision                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Product name                  | San Chuan (`san-chuan`); display name and tagline are `Brand.name` / `Brand.tagline` in the messages files (ADR 0013). Working name pending a domain and trademark check (ADR 0012). Package scope stays `@scm/*`.                                                                                                                                                                                             |
| First-load JS budgets         | Public pages 120 KB gz. Signed-in app pages: 240 KB gz ceiling for now (Clerk provider cost), goal 180 KB once the shell is slimmed (DESIGN.md §7, `bundle-budgets.json`).                                                                                                                                                                                                                                     |
| MongoDB data                  | No production data was found, so **no migration script**. Mongo is gone from the code.                                                                                                                                                                                                                                                                                                                         |
| Venue status windows          | `verified` lasts 90 days after the last strong observation; `possibly_closed` after 365 days with no activity (ADR 0014).                                                                                                                                                                                                                                                                                      |
| Venue photos                  | Shown publicly by their original public URL; no re-hosting for now (ADR 0015).                                                                                                                                                                                                                                                                                                                                 |
| Venue phone and Zalo          | Shown publicly on the venue detail, not in lists (ADR 0015).                                                                                                                                                                                                                                                                                                                                                   |
| Venue operator access         | Bearer tokens are temporary; operator access moves to Clerk roles when the operator UI exists (ADR 0015).                                                                                                                                                                                                                                                                                                      |
| Match deposits                | The guest pays its deposit to the host by direct transfer; the platform holds no money (ADR 0022). One deposit binds both sides under Civil Code Art. 328: guest fault forfeits it, host fault owes a double refund, never based on the result (ADR 0026; supersedes the earlier "`hostDeposit` stays" entry: one deposit already binds both sides). **Legal review required before real money** (not waived). |
| Pitch fee split (2026-12-04)  | No share may depend on the result: `loser_pays` removed, existing rows converted to an equal split; custom fixed shares agreed before the match are allowed (ADR 0031).                                                                                                                                                                                                                                        |
| Match deadlines               | Accepting closes 3 h before kick-off; deposit due within 24 h of acceptance; a cancel within 24 h before kick-off is late; a result auto-confirms 48 h after the match (ADR 0024).                                                                                                                                                                                                                             |
| Venue inquiries               | No ZNS / OA. An automated agent chats with venues from the owner's personal Zalo account; the owner accepts the terms-of-service risk. No voice bots; Zalo only for venue verification (2026-12-04, ADR 0032).                                                                                                                                                                                                 |
| Hosting (2026-12-11)          | Web on Vercel; API and worker on one VPS the owner provides (Docker compose, Caddy TLS, images from GHCR); Postgres on Supabase (ADR 0034, ADR 0042).                                                                                                                                                                                                                                                          |
| Hosting, revised (2026-12-11) | No VPS or Supabase yet: the whole stack runs on the owner's laptop behind a Cloudflare tunnel, R2 for objects, pull-based deploy (ADR 0049); no domain yet, so edge Workers on workers.dev reach it through Workers VPC (ADR 0050). The VPS and Supabase modes stay supported as the exit path.                                                                                                                |

## Owner actions

These are outside the code and need the owner's accounts or authority:

1. **Vercel:** rename the project (it still carries the old team name), set Root Directory to
   `apps/web`, Node 22.x, and the variables in `deploy/vercel.env.example` (Preview: Clerk test
   keys, a separate database or none, its own `VOTE_ENC_KEY`). Preview deploys fail until Root
   Directory is set. Exact list: `docs/engineering/deployment.md` section 9.
2. **Git history:** the removed personal photo is still in pre-revamp history. Removing it needs a
   history rewrite and a force push; the owner decides separately.
3. **Database at deploy** (ADR 0034, `docs/engineering/deployment.md`): create the Supabase
   project (Singapore), turn the Data API off, then run `pnpm db:migrate` over the session pooler
   (5432) and `pnpm db:check`. The bootstrap grants every role to the connecting login; for one
   login per service run `pnpm db:bootstrap --web-login ... --api-login ... --worker-login ...`.
   The worker uses the session pooler or the direct host, web and API may use the transaction
   pooler (6543).
4. **Overpass:** set `OVERPASS_URL` to an instance the project may use (overpass-api.de answered
   HTTP 406 to the dev host).
5. **Notification channels** (ADR 0029, 0030): VAPID keys (`npx web-push generate-vapid-keys`)
   for web push, in the worker and the API (test push); a Postmark server with templates
   `scm-<messageKey>` if email is wanted. The worker's login role must also be allowed to
   `SET ROLE scm_notifier`. Zalo ZNS keys now only serve venue inquiries (ADR 0028).
6. **SMS** (ADR 0030): an eSMS.vn account (`ESMS_API_KEY`, `ESMS_SECRET_KEY`, start with
   `ESMS_SANDBOX=true`); a customer-care brandname registered with the carriers (5-7 working
   days, `ESMS_BRANDNAME`); the four templates in `sms-templates.vi.json` registered word for
   word; `SMS_WEBHOOK_TOKEN` (32+ characters) and `SMS_CALLBACK_BASE_URL` (the API's https
   URL); the API's login role granted `scm_sms_reporter`; `SMS_PER_USER_PER_DAY` and
   `SMS_DAILY_BUDGET` (defaults 4 and 300, about 156,000 VND a day at 520 VND per SMS).
7. **Crawl storage** (ADR 0034): a private Supabase Storage bucket `crawl` with S3 access keys
   (`CRAWL_BLOB_STORE=s3`, `CRAWL_S3_*`, region of the project) on the worker.
8. **Inquiry agent** (ADR 0032): `pnpm --filter @scm/worker zalo:login` on a trusted machine,
   then `ZALO_PERSONAL_CREDENTIALS_FILE` and `INQUIRY_AGENT=true` on exactly one worker (whose
   role may `SET ROLE scm_venue_writer`); set the warm-up start if the account is new to this;
   read drafts in `draft_only` before switching to `auto`.
9. **Social sources** (ADR 0033): a dedicated Facebook account (not a personal one) logged in
   with `pnpm --filter @scm/worker fb:login` on a trusted machine; copy the profile directory to
   the worker host (mode 0700) and set `SOCIAL_BROWSER_PROFILE_DIR`; install Chromium
   (`pnpm --filter @scm/crawler exec playwright-core install chromium`); fill
   `SOCIAL_TARGETS_FILE` with Pages, readable groups and TikTok profiles or searches per area;
   `SOCIAL_CRAWL=true` on exactly one worker; the API's login role granted
   `scm_social_operator`. When `/health/jobs` alerts, read `GET /internal/social/sources`, clear
   the checkpoint by hand in a real browser with that profile, then resume.

10. **Geocoding** (ADR 0037, 0098): run `worker geocode-rejudge` once after the deploy of ADR 0098
    and before `GEOCODER` goes on again. Keep `GEOCODER=nominatim` on one worker at the default pace
    for the public instance; for the whole country, run a self-hosted Nominatim or Photon (OSM
    Vietnam extract) and set `NOMINATIM_URL` (and `GEOCODE_INTERVAL_MS`, e.g. `0`). Show "©
    OpenStreetMap contributors" next to any map pin that came from OSM data. Review the venue
    match queue (`GET /internal/venue-matches`) now and then: each decision is a label.

11. **Player card** (ADR 0039): grant `scm_player_stats` to the API and worker logins
    (`pnpm db:bootstrap` does it with the default login); have the consent text
    (`PlayerCard.consent.*` in `messages/vi.json`) reviewed against Decree 13 before launch; decide
    the open thresholds in ADR 0039 (`PLAYER_CARD_RULES`).

12. **Backend debt** (ADR 0041): set `PHONE_VERIFICATION_SECRET` (32+ characters) on the API;
    register `PhoneVerification.codeMessage.v1` from `sms-templates.vi.json` with the carriers
    (word for word); grant `scm_phone_verifier` and `scm_match_system` to the API login
    (`pnpm db:bootstrap`); give operators `INTERNAL_OPERATOR_TOKENS` for the dispute queue; keep
    "verified email required" on in Clerk (API sign-up relies on it).
13. **VPS deploy** (ADR 0042, `docs/engineering/deployment.md` section 6): a VPS with Docker
    (2 vCPU / 4 GB or more), a `deploy` user in the `docker` group, DNS for the API host,
    `/opt/scm/{.env,api.env,worker.env}` filled from the templates in `deploy/`, and the GitHub
    secrets `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY`, `DEPLOY_SSH_KNOWN_HOSTS`. Until then
    main builds and pushes images and skips the deploy.
14. **Lighthouse baselines:** the first baseline comes from this PR's CI run; lower it from a
    later green run's artifact (`pnpm --filter @scm/ci lighthouse baseline`).
15. **SEO pages** (ADR 0043): set `SEO_REVALIDATE_SECRET` (32+ random characters, the same
    value on web and worker) and `SEO_REVALIDATE_URL` (`https://<site>/api/revalidate`) on the
    worker; check `NEXT_PUBLIC_APP_URL` is the public origin. When the venue and area pages ship,
    set `SEO_PAGES_PUBLIC=true` on the web and submit `/sitemap.xml` in Google Search Console.

16. **Ops portal** (ADR 0044): after `pnpm db:migrate` and `pnpm db:bootstrap` (the web login
    gains `scm_ops_portal`, `scm_ops_reader`, `scm_venue_writer`, `scm_social_operator`; the API
    login gains `scm_ops_portal`), sign in once, then grant yourself
    `pnpm --filter @scm/core staff grant --email <you> --role admin`. Set `CRAWL_BLOB_STORE` on
    the web and API too if you want the snapshot viewer there.
17. **LLM judge** (ADR 0045): an `ANTHROPIC_API_KEY` (or `LLM_PROVIDER=openai_compatible` with
    `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`) on the worker; review the daily budget
    (`LLM_JUDGE_DAILY_TOKENS`, `LLM_JUDGE_DAILY_COST_MICROS`, default 400,000 tokens and $0.50).
    Approve or reject prior proposals at `/internal/crawl/verification/prior-proposals`.
    With an OpenRouter free model (`...:free`, about 20 requests a minute and 50 a day) set
    `LLM_MIN_CALL_INTERVAL_MS=3500`; a free model costs 0, so the token budget is the stop. A run
    that meets the daily cap stops with `rate_limited` and the next one goes on. Before buying
    credits, prove the model: `judge --golden --limit 20` (golden set, dry run, accuracy per
    field), then `judge --top 20` (best-documented venues of Ha Noi and Ho Chi Minh City), then
    `judge --limit 50` (deployment.md 11.6).

18. **Self-host** (ADRs 0049 and 0050, `docs/engineering/deployment.md` section 11): the
    one-time sudo block (11.1, done), a Cloudflare tunnel without public host names, two VPC
    services and the edge Workers (11.2), R2 buckets and tokens (11.3),
    `deploy/selfhost/install.sh --workers-subdomain <sub>`, then fill `tunnel.env`, the Clerk
    keys (development instance until there is a domain) and the GitHub repository variables
    `NEXT_PUBLIC_*` (11.4), and `selfhost/pull-deploy.sh --force` (11.5).
19. **Push to the mobile app** (ADR 0082): a Firebase project with the Android app in it, and a service account with the
    role "Firebase Cloud Messaging API Admin"; its JSON on one line as `FCM_SERVICE_ACCOUNT_JSON` in `worker.env` and
    `api.env`, before the app registers devices. Later an APNs account for iOS. Read the texts in
    `packages/core/config/push-messages.vi.json`.

## Next

1. Match-card gallery and team-match cards on Games and Home (ADR 0051, PR #51), on the sports
   and formats of ADR 0052, in the Floodlight art direction; the owner reviews the look.
2. Map-first Games page (ADR 0054, proposed): MapLibre GL JS with OpenFreeMap tiles, split view
   on desktop and a bottom sheet on mobile, pins per venue. Needs a bounding-box open-game
   search and a per-venue pin aggregation in discovery; the player's position stays on the
   client (rounded), with an area picker as the fallback.
3. Games individual players join: review the web PR (stacked on PR #51); then fixed sides
   (ADR 0053 step 2).
4. Owner actions above (self-host setup, Clerk, Overpass endpoint).
5. Point an uptime monitor at `https://api.<site>/health/jobs` once the self-hosted stack runs.
6. Venue and area pages in the web app on the ADR 0043 payloads.
7. App shell weight (see debt).

8. Owner actions above (self-host setup, Clerk, Overpass endpoint).
9. Point an uptime monitor at `https://api.<site>/health/jobs` once the self-hosted stack runs.
10. Venue and area pages in the web app on the ADR 0043 payloads.
11. App shell weight (see debt).
12. Player-first slice 2 (ADR 0051): post and accept a game from the web, a match page, sport
    on match posts, card visibility (share/hide) and data rights on the profile.

## Known debt (tracked, shrinking)

| Item                                                                                                                                                                                                                                                                   | Where                                            | Plan                                                                                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| First-load JS over budget: 2 signed-in pages (events 242 KB, a vote 245 KB) vs the 240 KB ceiling (goal 180; most app pages are 232 KB since ADR 0051). The signed-in floor is React+Next (~102 KB) + Clerk's provider (~70 KB total) + the shell (dropdowns/popover). | `apps/web/bundle-baseline.json` (ratchet)        | Shell: native `<details>` menus instead of Radix dropdown/popover/tooltip, which should bring every app page under 240 and toward 180. |
| Removed photo is still in git history                                                                                                                                                                                                                                  | `public/uploads/…jpg` (pre-revamp commits)       | Owner action 2                                                                                                                         |
| No Testcontainers suite (images and the compose stack now run in CI, ADR 0042)                                                                                                                                                                                         | `apps/*/test`                                    | Only if a test needs a service PGlite cannot stand in for                                                                              |
| Zalo reply webhook trusts the service token, not the provider signature                                                                                                                                                                                                | `POST /internal/venue-inquiries/replies`         | Signature check in the webhook adapter (ADR 0028)                                                                                      |
| A send that succeeds before a failed commit can be repeated                                                                                                                                                                                                            | `sendInquiry`                                    | Outbox, or de-duplicate by ZNS `tracking_id` (ADR 0028); claim codes and SMS notifications de-duplicate by eSMS `RequestId` (ADR 0030) |
| Existing venue tables use pg enums and UUIDv4 (ADR 0028 uses text + CHECK and UUIDv7)                                                                                                                                                                                  | `venue-schema.ts`                                | Separate migration                                                                                                                     |
| Retention deletes rows in batches; no partitions yet                                                                                                                                                                                                                   | ADR 0031                                         | Monthly partitions past ~10M rows or when a run outlasts its 10-minute lease                                                           |
| The `loser_pays` conversion wrote no `match_events` row (no real matches existed)                                                                                                                                                                                      | migration 0023                                   | Add an audit row if real matches exist before it runs anywhere                                                                         |
| No page registers the service worker or offers phone verification yet                                                                                                                                                                                                  | `apps/web`                                       | Comes with the owner's visual style (ADR 0041)                                                                                         |
| No account deletion flow calls `deleteUserAccount` (the daily truth job repairs `owner_claimed` meanwhile)                                                                                                                                                             | `venue-verification/repository/user-deletion.ts` | Clerk `user.deleted` webhook when account deletion ships                                                                               |
| Only the discovery and phone verification routes use the shared rate limiter                                                                                                                                                                                           | `apps/api`                                       | Use `sharedLimiter` for any new public route                                                                                           |
| Snapshot expiry runs about 2,000 rows/s (50k rows: 24.7 s on PGlite, 26.4 s on PostGIS 17 in CI)                                                                                                                                                                       | `expireSnapshots`                                | Fine daily; if a run outgrows its 30-minute lease, a `(source, source_ref, last_seen_at)` index for the newer-version check            |
| Raw documents written before ADR 0034 (`crawl/<source>/<hash>.<ext>` keys) are no longer read                                                                                                                                                                          | crawl bucket                                     | None existed in production; delete the old prefix if a dev bucket has one                                                              |

## Open questions (owner's call; cheapest reversible option picked meanwhile)

| Question                                                           | Picked for now                                                                                                                    | Why it is reversible                                                                   |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Sentry and PostHog plans/accounts                                  | Free tiers when keys are added; EU PostHog host                                                                                   | Env vars only; SDKs are no-ops without keys                                            |
| File storage provider                                              | Cloudflare R2 (S3 API), local disk in dev                                                                                         | Storage interface; any S3-compatible store is an adapter swap                          |
| Venue truth priors, half-lives and tolerances                      | Starting values in `DEFAULT_VENUE_TRUTH_CONFIG` (ADR 0014)                                                                        | Config only; recompute applies new values                                              |
| Retention periods                                                  | Events 395 days, delivery attempts and finished deliveries 90, job runs 30; no archive (ADR 0031)                                 | `RETENTION_*` env vars                                                                 |
| Unpaid-obligation penalty in suggestions                           | 0.2 base, +0.1 per extra obligation, +0.05 per week overdue, capped at 0.6 (ADR 0031)                                             | `DEFAULT_DISCOVERY_CONFIG.opponent.unpaidPenalty`                                      |
| Settlement due window and sweep cadence                            | 72 h to refund, sweep every minute (ADR 0026)                                                                                     | `MATCH_RULES.obligationDueHours`, `MATCH_SWEEP_CRON`                                   |
| A venue without a mobile number on Google Places cannot be claimed | Claim codes go only to a number from `CLAIM_CONTACT_SOURCES` (ADR 0030, addendum)                                                 | Owner: a claim path with an operator's document check, or trust for single directories |
| Inquiry SLA, retries, claim and report limits                      | Starting values in `DEFAULT_VENUE_VERIFICATION_CONFIG` (ADR 0028): 3-day reply SLA, 3 attempts, 15-minute codes, 10 reports a day | Config only                                                                            |
| SMS fallback delays and caps                                       | 10-15 min after push; 4 SMS per user and 300 per platform per local day (ADR 0030)                                                | Policy table and env only                                                              |
| SMS provider                                                       | eSMS.vn customer-care brandname (ADR 0030; SpeedSMS compared)                                                                     | `SmsProvider` interface; one adapter per provider                                      |
| Meaning of the inquiry status `closed_confirmed`                   | "Closed with answers recorded"; a venue closure is a `status` observation (ADR 0028)                                              | Rename is a CHECK and enum change                                                      |
| Production database host                                           | Supabase (Postgres 17 + PostGIS in `extensions`), Singapore region (ADR 0034)                                                     | Export/import runbook to any Postgres 16+ with PostGIS; CI rehearses it on every PR    |
| Crawl retention                                                    | Snapshot rows 180 days (latest per reference kept), bytes 24 h after the last reference goes, job keys 30 days (ADR 0034)         | `CRAWL_RETENTION_*` env vars                                                           |
| Result dispute appeal window and reason codes                      | 72 h, one appeal per dispute; reason lists in `RESULT_DECISION_REASONS` (ADR 0041)                                                | `ResultDisputeConfig`; reason lists are a contract + CHECK change                      |
| Phone verification limits                                          | 10-minute codes, 5 tries, 60 s cooldown, 5 codes per verification, 8 per user a day, 5 per number a day (ADR 0041)                | `PhoneVerificationConfig`                                                              |
| Verified phone for deposits                                        | Required to accept a deposit match (ADR 0041)                                                                                     | `REQUIRE_VERIFIED_PHONE=false` on the API                                              |
| Compacting repeated crawl observations                             | Not done: observations stay append-only (ADR 0015); they grow with every recrawl that sees the same value                         | Needs an owner decision to carve out of the append-only rule (ADR 0034)                |
