# Status

_Last updated: 2026-12-03_

## Where we are

**GĐ0 (foundation), PR 2 of 3: data.** Branch `revamp/p0-data` (stacked on `revamp/p0-harness`).

Done in PR 2:

- Drizzle schema for the current domain: users, clubs, club_members, seasons, events, rsvps,
  attendance, votes, fund_transactions, match_payments, payment_requests, payment_records,
  notifications. Every club-owned table has `club_id NOT NULL`, RLS enabled and forced, and a
  `club_id = app_club_id()` policy (`packages/core/drizzle/0001_rls.sql`). Children reference
  parents by `(id, club_id)`. Money is `bigint` VND with `> 0` checks; "paid" without a ledger
  entry is impossible by constraint. No `passwordHash`, no `citizenId`, no unused `teams` table.
- Repositories in `packages/core/src/repositories` (clubs, members, events/seasons/RSVP,
  attendance, votes, funds, match payments, notifications, users). All tenant access goes
  through `withClub`/`withUser` (`SET LOCAL ROLE scm_app` + transaction-local club/user).
  Money-moving writes are one transaction with the settled row locked.
- MVP ballots now use AES-256-GCM (authenticated); legacy CBC ballots remain readable.
- Integration tests on PGlite (no Docker on the build machine): 61 tenant-isolation cases (one
  per exported repository function, enforced by a meta-test, plus raw RLS checks and a
  byte-for-byte check that club B is untouched) and 16 behaviour tests (atomic confirmation
  under a double click, last-admin guard, one club per sport, vote rules, standings). A mutation
  check (RLS role skipped + one filter removed) makes 6 of them fail, as it should.
- docker-compose: `postgis/postgis:17-3.5-alpine` (Postgres 17, PostGIS 3.5) with scram password
  auth, required `POSTGRES_PASSWORD`, published on 127.0.0.1 only; PostGIS, pg_trgm, unaccent
  enabled at init; a one-off `migrate` service. Mongo removed.
- Mongo data check: see "Open questions".

Note: until PR 3 the web app still uses Mongoose, so `docker compose up` brings up Postgres and
the web container, but the web app's data screens need PR 3.

Done in PR 1:

- Monorepo: `apps/web` (Next 15, now React 19), `apps/api` (Hono skeleton: `/health`,
  `/openapi.json`, problem+json errors), `packages/core` (scoring, membership, events/seasons
  validation, RBAC, money helpers, vote crypto, with tests and a coverage gate),
  `packages/contract` (Zod 4 schemas + OpenAPI generation).
- `pnpm verify` (format, typecheck, lint with layer rules, unit tests, build, bundle-size check)
  in every workspace; CI runs it.
- Jest -> Vitest; ESLint 9 flat config replaces `next lint`.
- Tokens in one file (`apps/web/src/styles/tokens.css`), lint bans color literals in components;
  Anton + Be Vietnam Pro with the Vietnamese subset.
- Removed next-auth, bcryptjs, zustand, react-query, `passwordHash`, `citizenId`.
- Sentry + PostHog wired, no-op without keys.
- Playwright + axe skeleton (landing).
- Docs: CLAUDE.md, DESIGN.md, ADRs 0001-0011, this file, roadmap.

## Next

1. **PR 3 (`revamp/p0-features`)**: port every page/action from Mongoose to core and fix the bugs
   from the analysis report; VND formatting; remove fake KPIs/stats/testimonials and emoji icons;
   uploads via storage; Playwright smoke at 390px and 1440px.
2. Then GĐ1 (see `roadmap.md`).

## Known debt (tracked, shrinking)

| Item | Where | Removed by |
| ---- | ----- | ---------- |
| 18 routes over the first-load JS budget (landing 284 KB vs 120; dashboard 369 KB vs 180; root layout alone ~176 KB) | `apps/web/bundle-baseline.json` | PR 3 and follow-ups: Clerk provider off public pages, no framer-motion on landing, Recharts and the date picker lazy or replaced |
| Files still using `any` (Mongoose pages) | `LEGACY_ANY_FILES` in `eslint.config.mjs` | PR 3 |
| Mongoose models and `lib/db.ts` | `LEGACY_MONGOOSE_FILES` in `eslint.config.mjs` | PR 3 |
| Landing axe contrast failures | `e2e/landing.spec.ts` (`test.fail`) | PR 3 landing rewrite |
| Tailwind palette classes (`bg-zinc-*`, `text-blue-*`) instead of tokens | many components | Replaced as files are touched |
| Dashboard strings not in `messages/*.json` | `(main)/**` | PR 3 and follow-ups |

## Open questions (owner's call; cheapest reversible option picked meanwhile)

| Question | Picked for now | Why it is reversible |
| -------- | -------------- | -------------------- |
| Product name and brand (landing still says "GOALZ.", the name of the template the design was modelled on) | Neutral page titles ("Quản lý CLB bóng đá phủi"); package scope `@scm/*`; logo text unchanged until decided | Strings in `messages/*.json` and one header component |
| Hosting for web, API and Postgres | Not chosen. Docker images for web and api build from the root `Dockerfile`; Vercel config kept for web | Any container host or Vercel works; nothing provider-specific in code |
| Sentry and PostHog plans/accounts | Free tiers when keys are added; EU PostHog host | Env vars only; SDKs are no-ops without keys |
| File storage provider | Cloudflare R2 (S3 API), local disk in dev | Storage interface; any S3-compatible store is an adapter swap |
| Is there real data in MongoDB? | Checked on the build machine (PR 2): no MongoDB listening on 27017/27018, no Mongo/database env vars, and the only `MONGODB_URI` values are the committed local defaults (`mongo`, `127.0.0.1`). The compose volume `mongo_data` could not be inspected (no Docker access) and any hosted deployment's env (e.g. Vercel) is not visible from here. **No migration script written.** If a production Mongo exists, say so and a one-off script will map it onto the new schema. | A script reads Mongo and writes through the repositories; nothing else changes |
| Production database host | Not chosen; any Postgres 16+ with PostGIS works (Neon, Supabase, RDS, self-hosted). The login role must be granted `scm_app` | Connection string only |
