# 0003. API: Hono on Node, Zod-parsed bodies, problem+json errors

- Status: Accepted
- Date: 2026-12-03

## Context

Phase 2 adds a Zalo Mini App and phase 3 an Expo app. Neither can call Next.js server actions.
They need a stable HTTP API with predictable errors.

## Decision

- `apps/api` is a Hono app served by `@hono/node-server`, bundled by tsup into one file.
- Every request body, query and params is parsed with the schema from `@scm/contract`.
- Every response body is parsed through its contract schema before it is sent (`reply()`), so a
  handler cannot leak fields the contract does not declare.
- Errors are RFC 9457 `application/problem+json` with a stable machine `code`
  (`validation_failed`, `unauthenticated`, `forbidden`, `not_found`, `conflict`, `internal`).
  Clients switch on `code`, never on `title` or `detail`. Internal errors never expose messages.
- Cross-club access answers `404 not_found`, not `403`, so ids from other clubs are not confirmed.
- Auth: Clerk session tokens as `Authorization: Bearer` (wired when the first authenticated
  endpoint lands).

## Consequences

- Phase 0 ships only `/health` and `/openapi.json`; endpoints arrive with the clients that need them.
- The API listens on 127.0.0.1 by default; set `HOST=0.0.0.0` in containers.
