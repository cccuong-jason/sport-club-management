# Status

_Last updated: 2026-12-03_

## Where we are

**GĐ0 (foundation) is code-complete in three stacked PRs:** `revamp/p0-harness` (#8) →
`revamp/p0-data` (#9) → `revamp/p0-features`. None merged yet.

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
    database with test-only sign-in (ADR 0007). Dashboard passes axe.
  - Bundle: landing 284 → 150 KB, dashboard 369 → 243 KB (see debt).

## Next

1. Owner review of #8 → #9 → PR 3, in that order. Vercel project needs Root Directory
   `apps/web` (the preview deploy fails until then).
2. Landing rewrite as server components with CSS reveals (finishes the motion rule, clears the
   landing axe debt, and should bring the landing under 120 KB).
3. App shell weight (see debt), then GĐ1 (see `roadmap.md`).

## Known debt (tracked, shrinking)

| Item | Where | Plan |
| ---- | ----- | ---- |
| First-load JS over budget: landing 150 KB vs 120; every signed-in page ~241-259 KB vs 180. The signed-in floor is React+Next (~102 KB) + Clerk's provider (~37 KB chunk + its deps, ~70 KB total) + the shell (sidebar/dropdowns/popover ~60 KB). | `apps/web/bundle-baseline.json` (ratchet) | Landing: server components, no client i18n runtime. Shell: native `<details>` menus instead of Radix dropdown/popover/tooltip. **The 180 KB app budget is probably not reachable with Clerk's React provider on every page; owner decision below.** |
| Landing still uses the static `motion` shim (no animation) and has axe contrast failures | `components/landing/motion.tsx`, `e2e/landing.spec.ts` (`test.fail`) | Landing rewrite |
| Tailwind palette classes (`bg-zinc-*`) on the landing | `components/landing/*` | Landing rewrite |
| Dashboard strings are Vietnamese in code, not in `messages/*.json` (English locale shows Vietnamese) | `(main)/**` | i18n pass |
| Removed photo is still in git history | `public/uploads/…jpg` (pre-revamp commits) | History rewrite needs the owner (force push) |
| No Docker-backed run of compose, images or a Testcontainers suite | | First CI run with Docker |
| GitHub Actions did not start runs for PRs #8/#9 (no check suite at all; Actions enabled, workflow valid) | repo settings | Owner to check Actions settings / billing |

## Open questions (owner's call; cheapest reversible option picked meanwhile)

| Question | Picked for now | Why it is reversible |
| -------- | -------------- | -------------------- |
| Product name and brand (landing still says "GOALZ.", the name of the template the design was modelled on; the Vercel project is called `egoist-fc`) | Neutral page titles ("Quản lý CLB bóng đá phủi"); package scope `@scm/*`; logo text unchanged until decided | Strings in `messages/*.json` and one header component |
| Hosting for web, API and Postgres | Not chosen. Docker images for web and api build from the root `Dockerfile`; Vercel config kept for web | Any container host or Vercel works; nothing provider-specific in code |
| Sentry and PostHog plans/accounts | Free tiers when keys are added; EU PostHog host | Env vars only; SDKs are no-ops without keys |
| File storage provider | Cloudflare R2 (S3 API), local disk in dev | Storage interface; any S3-compatible store is an adapter swap |
| Is there real data in MongoDB? | Checked on the build machine (PR 2): no MongoDB listening on 27017/27018, no Mongo/database env vars, and the only `MONGODB_URI` values are the committed local defaults (`mongo`, `127.0.0.1`). The compose volume `mongo_data` could not be inspected (no Docker access) and any hosted deployment's env (e.g. Vercel) is not visible from here. **No migration script written.** If a production Mongo exists, say so and a one-off script will map it onto the new schema. | A script reads Mongo and writes through the repositories; nothing else changes |
| First-load JS budget for signed-in pages (180 KB) vs Clerk's provider (~70 KB) | Kept the budget; recorded the gap in the baseline | Raise the app budget to ~240 KB, or keep 180 and plan a lighter auth client |
| Production database host | Not chosen; any Postgres 16+ with PostGIS works (Neon, Supabase, RDS, self-hosted). The login role must be granted `scm_app` | Connection string only |
