# Status

_Last updated: 2026-12-03_

## Where we are

**GĐ0 (foundation), PR 1 of 3: harness.** Branch `revamp/p0-harness`.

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

1. **PR 2 (`revamp/p0-data`)**: Drizzle schema for the current domain, RLS on `club_id`,
   repositories in core, cross-tenant integration tests; Postgres in docker-compose, Mongo removed.
2. **PR 3 (`revamp/p0-features`)**: port every page/action from Mongoose to core and fix the bugs
   from the analysis report; VND formatting; remove fake KPIs/stats/testimonials and emoji icons;
   uploads via storage; Playwright smoke at 390px and 1440px.
3. Then GĐ1 (see `roadmap.md`).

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
| Old Mongo data | Checked in PR 2 | |
