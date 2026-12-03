# 0006. Database: PostgreSQL + Drizzle, RLS on club_id, money as integer VND

- Status: Accepted
- Date: 2026-12-03

## Context

MongoDB with Mongoose gave no transactions in practice, no foreign keys and no tenant guard. The
roadmap needs geo queries for venues (phase 1) and fuzzy Vietnamese text search.

## Decision

- PostgreSQL (pinned major version) with Drizzle ORM and drizzle-kit migrations in
  `packages/core/drizzle/`.
- Every club-owned table has `club_id uuid not null` and Row Level Security (enabled and forced):
  a policy allows rows only where `club_id = app_club_id()` (the transaction-local setting
  `app.club_id`). Repositories also filter by `club_id` in SQL.
- RLS applies to the role `scm_app` (NOLOGIN, created by the migration). Repositories run every
  query through `withClub(db, ctx, fn)` / `withUser(db, ctx, fn)`, which open a transaction,
  `SET LOCAL ROLE scm_app` and set `app.club_id` / `app.user_id` with `set_config(..., true)`.
  The connection's login role only needs to be allowed to `SET ROLE scm_app` (the owner in dev;
  in production a dedicated login role granted `scm_app`). Migrations run as the owner.
- Child rows reference parents through `(id, club_id)` composite foreign keys, so an RSVP,
  attendance mark, vote, payment or record can never point at another club's event or request.
- `club_members` also lets a user read their own memberships across clubs and file a pending
  join request; `clubs` are readable when public or when the user belongs to them.
- `users` is global (no `club_id`) and has no RLS; repositories expose only public profile
  fields to other members.
- Money is `bigint` VND (no minor unit), mapped to `number` in TypeScript with a safe-integer
  guard. Never floats, never strings with currency.
- Ledger writes (fund transactions plus the status they settle) happen in a single transaction
  with the settled row locked (`FOR UPDATE`). A check constraint makes "paid" without a ledger
  entry impossible (`(status = 'paid') = (transaction_id is not null)`).
- PostGIS, pg_trgm and unaccent come in phase 1; the dev image (`postgis/postgis:17-3.5-alpine`)
  enables them now through `docker/postgres/init/`. Migrations do not depend on them yet.

## Consequences

- Migration from Mongo is only needed if real data exists (checked in phase 0 PR 2).
- Local dev runs Postgres in docker-compose, bound to 127.0.0.1 with password auth.
