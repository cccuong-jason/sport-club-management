# 0010. Observability: Sentry + PostHog, no-op without keys

- Status: Accepted
- Date: 2026-12-03

## Context

There was no error reporting or product analytics. We need both before real users arrive, but
local dev, CI and forks must work without accounts or keys.

## Decision

- Errors: Sentry. Web uses `@sentry/nextjs` from `instrumentation.ts` (server) and
  `instrumentation-client.ts` (browser); API uses `@sentry/node`. Each initialises only when its
  DSN env var is set.
- Product analytics: PostHog. Browser SDK loads lazily only when `NEXT_PUBLIC_POSTHOG_KEY` is set;
  server events go through `track()` in `apps/web/src/lib/observability/analytics.ts`, a no-op
  without a key. EU host by default.
- SDKs are dynamically imported, so they add nothing to first-load JS.
- No PII in events: ids only. `sendDefaultPii` stays off.

## Consequences

- Turning either on is an env change. Choosing paid plans is the owner's call (see status.md).
