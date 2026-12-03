# 0015. Venue data access: global tables, a writer role, internal tokens

- Status: Accepted (Decided by owner, 3 Dec 2026)
- Date: 2026-12-03

## Context

ADR 0005/0006 make every club-owned table carry `club_id` with RLS on it. Venue data is not
club-owned: anyone may read a venue page, and only the ingest service and operators may change
it. Tenancy is the wrong question; privilege is the right one.

## Decision

- Venue tables (`venues`, `venue_sources`, `observations`, `venue_facts`,
  `verification_tasks`, `resolution_reviews`) have no `club_id` and are listed in
  `GLOBAL_VENUE_TABLES`, apart from `CLUB_OWNED_TABLES`.
- Two roles, both NOLOGIN, used through `SET LOCAL ROLE` per transaction:
  - `scm_app` (existing): SELECT on `venues`, `venue_sources`, `venue_facts` only. No access to
    `observations` (evidence keys, reporter ids), the verification queue or reviews. The 0001
    default privileges that grant it full DML on new tables are revoked for venue tables.
  - `scm_venue_writer` (new): SELECT/INSERT/UPDATE on the venue tables, and only SELECT/INSERT on
    `observations` (append-only).
- RLS is enabled and forced on all six tables with explicit per-role policies (`USING (true)`
  reads for `scm_app` on the public three; full policies for the writer; read + insert only on
  `observations`). Grants are the first wall; policies are the second, so a grant added by
  mistake exposes nothing without a matching policy, and a later "hidden venue" rule has one
  place to go.
- Core: `withVenueReader(db, fn)` (public reads) and `withVenueWriter(db, actor, fn)` with a
  `VenueActor` (`service` or `operator` plus an id, recorded on tasks and in `app.actor`). Venue
  repositories take a `VenueActor` instead of a `ClubContext` and live in
  `src/venue-truth/repository`, outside `src/repositories` (whose isolation suite is about clubs).
  A club context cannot write venues either (tested).
- API: `GET /venues`, `GET /venues/{slug}` are public and cacheable for 60 s. `/internal/*`
  needs a bearer token: `INTERNAL_SERVICE_TOKEN` (role `service`: ingest) or
  `INTERNAL_OPERATOR_TOKENS` (`operatorId:token` pairs, role `operator`: verification queue,
  resolution reviews). Tokens shorter than 32 characters are ignored; comparison is constant time
  on SHA-256 digests; values are never logged. No tokens configured means 401 everywhere.
  401 `unauthenticated` without a known token, 403 `forbidden` for the wrong role.
- Deployment: the API/worker login role must be granted `scm_venue_writer`; the web app's role
  must not be (web only reads venues).

## Owner decisions (3 Dec 2026)

- **Photos** are shown publicly by their original public URL (the `photo` fact value). We do not
  re-host them for now; `evidenceKey` (our stored copy, if any) is never exposed.
- **Venue phone and Zalo** are business contact details and are shown publicly on the venue
  detail (`GET /venues/{slug}`). Lists (`GET /venues`) do not include them.
- **The operator token is temporary.** `INTERNAL_OPERATOR_TOKENS` stays only until the operator
  UI exists; then operator access moves to Clerk roles and `VenueActor.id` becomes a user id.

## Consequences

- Public responses are built from public tables only, so they cannot leak evidence keys or
  reporter ids even by mistake in a query.
- Operator identity is a token label for now (temporary, decided above). When the operator UI
  ships, operator access moves to Clerk roles and the token map is removed.
- If a photo URL dies, the fact keeps pointing at it until a newer observation replaces it or it
  decays; re-hosting would need a new decision (licence and storage cost).
