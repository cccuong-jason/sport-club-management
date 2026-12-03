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
- **Integration:** against a real Postgres, never mocks (`pnpm test:integration`). Testcontainers
  when Docker is available; otherwise embedded Postgres (PGlite, Postgres compiled to WASM)
  runs the same migrations and RLS policies in-process. The test helper picks Testcontainers when
  `TEST_DATABASE=docker`, else PGlite. (The machine phase 0 was built on had no Docker access, so
  PGlite is what ran there; CI on GitHub runners has Docker.)
- **E2E:** Playwright against a production build at 390px and 1440px, with axe checks
  (serious/critical WCAG A/AA violations fail). Smoke tests cover the main flows.
- `pnpm verify` runs unit tests; integration and e2e run as separate CI jobs.

## Consequences

- Tests that touch data prove isolation between clubs.
- A known axe failure may be skipped with a reason (`test.skip`) and tracked in
  `docs/status.md`; it is re-enabled by the change that fixes it. Not `test.fail`: whether axe
  catches an animated element depends on timing, so an expected failure can pass in CI.
