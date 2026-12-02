# 0006. Database: PostgreSQL + Drizzle, RLS on club_id, money as integer VND

- Status: Accepted
- Date: 2026-12-03

## Context

MongoDB with Mongoose gave no transactions in practice, no foreign keys and no tenant guard. The
roadmap needs geo queries for venues (phase 1) and fuzzy Vietnamese text search.

## Decision

- PostgreSQL (pinned major version) with Drizzle ORM and drizzle-kit migrations in
  `packages/core/drizzle/`.
- Every club-owned table has `club_id uuid not null` and Row Level Security: a policy allows rows
  only where `club_id = current_setting('app.club_id')::uuid`. Repositories set it per transaction
  (`set_config('app.club_id', ..., true)`) and also filter in SQL.
- The app connects as a non-owner role so RLS applies; migrations run as the owner.
- Money is `bigint` VND (no minor unit), mapped to `number` in TypeScript with a safe-integer
  guard. Never floats, never strings with currency.
- Ledger writes (fund transactions plus the status they settle) happen in a single transaction.
- PostGIS, pg_trgm and unaccent come in phase 1; the dev image enables them now because it is cheap.

## Consequences

- Migration from Mongo is only needed if real data exists (checked in phase 0 PR 2).
- Local dev runs Postgres in docker-compose, bound to 127.0.0.1 with password auth.
