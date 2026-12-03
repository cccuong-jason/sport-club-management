# 0004. Contract: Zod schemas are the API, OpenAPI is generated

- Status: Accepted
- Date: 2026-12-03

## Context

Three clients will consume the same API. Hand-written OpenAPI drifts from the code; hand-written
client types drift from both.

## Decision

- `packages/contract` holds Zod (v4) schemas for every request, response and shared value
  (`MoneyVnd`, `IsoDate`, `Problem`, ...), and `routes.ts`, the list of HTTP routes.
- It imports only `zod`. Lint enforces it, so the package can run anywhere: browser, Zalo Mini
  App, React Native, Node.
- OpenAPI 3.0 is generated from `routes.ts` with Zod's `toJSONSchema`
  (`pnpm --filter @scm/contract build` -> `dist/openapi.json`; the API also serves `/openapi.json`).
- Form validation in web uses the same schemas.

## Consequences

- One schema change updates server validation, client types and docs together.
- No extra OpenAPI library; if `toJSONSchema` falls short, revisit with a new ADR.
