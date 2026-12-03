# 0016. PostGIS geography for venue locations, in Postgres and PGlite

- Status: Accepted
- Date: 2026-12-03

## Context

Venue search needs "within N metres of a point", bounding boxes and distance ordering; entity
resolution needs "venues within 500 m". ADR 0006 planned PostGIS for Phase 1. Tests run on
PGlite (ADR 0007), so the choice depends on PostGIS working there; the fallback would have been
lat/lng numerics plus a geohash column.

## Decision

- PostGIS works in PGlite through `@electric-sql/pglite-postgis` 0.3.1, the release paired with
  `@electric-sql/pglite` 0.6.1 (same publisher, same day). No fallback is needed.
- `venues.location` is `geography(Point, 4326)` with a GiST index; queries use `ST_DWithin`,
  `ST_Distance` and the `&&` box operator, and read coordinates with `ST_Y/ST_X`.
- Migration `0002_venue_extensions` runs `CREATE EXTENSION IF NOT EXISTS postgis`. The dev image
  already ships it; managed Postgres providers (Neon, Supabase, RDS, Cloud SQL) let the database
  owner create it. Migrations run as the owner.
- PGlite instances load the extension at construction (`pgliteExtensions()` in
  `packages/core/src/db/pglite.ts`, used by tests, e2e seeding and demos). The web app lists the
  package next to PGlite in `serverExternalPackages`, so it is never bundled. The API bundle does
  not include PGlite at all.
- drizzle-kit quotes custom types it does not know (`"geography(Point,4326)"`); the generated
  SQL is hand-edited to unquote it. The schema file says so next to the column.
- Accent-insensitive name matching uses a JS normalizer (`normalizeVenueName`) at write time
  (`venues.name_key`), not `unaccent()`, which is not immutable and would need a wrapper to be
  indexed. `pg_trgm` stays available for a later fuzzy name search.

## Consequences

- Each PGlite instance takes about 4-5 s longer to start with PostGIS loaded.
- Regenerating the venue migration (e.g. after a rebase) needs the unquote edit again; the
  integration suite fails loudly if it is forgotten.
