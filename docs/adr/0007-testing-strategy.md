# 0007. Testing: Vitest, real-Postgres integration tests, Playwright + axe

- Status: Accepted
- Date: 2026-12-03

## Context

The old suite had a 90% coverage gate over a hand-picked file list that excluded every server
action and page, and no test touched a database. The riskiest code (tenant isolation, money) had
no tests.

## Decision

- **Unit:** Vitest in every workspace (`pnpm test`). `packages/core` has a coverage gate on its
  domain code; web tests use jsdom and Testing Library.
- **Integration:** against a real Postgres, never mocks (`pnpm test:integration`). The plan was
  Testcontainers if Docker works; the machine phase 0 was built on has no Docker access, so the
  suite uses **PGlite** (Postgres 17 compiled to WASM, in-process). It runs the real drizzle
  migrations, including the RLS policies and the `scm_app` role, and `SET LOCAL ROLE` works, so
  RLS is genuinely enforced in tests. CI runs the same PGlite suite. Adding a Testcontainers (or
  CI service container) variant is a follow-up when a Docker-backed run is wanted; nothing in the
  tests is PGlite-specific apart from `test/helpers/db.ts`.
- **E2E:** Playwright against a production build at 390px and 1440px, with axe checks
  (serious/critical WCAG A/AA violations fail). Smoke tests cover the main flows (dashboard,
  team, create event + RSVP, dues paid, match-fee report, admin-only guard).
  The e2e server is self-contained: `e2e/seed.ts` builds a PGlite database (real migrations +
  a demo club) and the app signs users in through a **test-only auth mode**
  (`apps/web/src/lib/server/test-auth.ts`): an HMAC-signed cookie set by `/api/test-auth`,
  active only when `SCM_TEST_AUTH=1`, a secret is set **and Clerk is not configured**. A
  deployment with Clerk keys can never use it; without Clerk keys there is no real sign-in to
  shadow. Real Clerk flows need Clerk testing tokens and a dev instance (follow-up).
- `pnpm verify` runs unit tests; integration and e2e run as separate CI jobs.

## Consequences

- Tests that touch data prove isolation between clubs.
- A known axe failure may be skipped with a reason (`test.skip`) and tracked in
  `docs/status.md`; it is re-enabled by the change that fixes it. Not `test.fail`: whether axe
  catches an animated element depends on timing, so an expected failure can pass in CI.
