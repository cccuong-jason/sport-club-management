# 0005. Core: domain logic and tenant-scoped repositories

- Status: Accepted
- Date: 2026-12-03

## Context

The analysis of the old app found that most queries and writes ignored `clubId`: one club could
read another club's funds, attendance and members, and `'all'` notifications went to every user
of every club. The guard was optional and easy to forget.

## Decision

- `packages/core` holds pure domain logic (scoring, seasons, money, membership rules) and all
  data access.
- Every repository function for club-owned data takes a `ClubContext` (`{ clubId, userId }`) as a
  required parameter and filters by it in SQL. There is no optional `clubId` and no "all clubs"
  variant. Lookups by id are always `id AND club_id`.
- Repositories return DTOs with only what callers need (no ORM rows, no PII by default).
- Money-moving operations (confirm a payment, mark a fee paid) run in one transaction that writes
  the ledger and the status together.
- Core never imports `apps/*`, Next, React, Hono or Clerk. Callers resolve auth and pass the context.
- Postgres RLS on `club_id` (ADR 0006) is the second wall behind the repository filter.

## Consequences

- A cross-tenant integration test covers every repository: club A can never read or write club B.
- Adding a repository follows the recipe in `CLAUDE.md`.
