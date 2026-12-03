-- Venue truth (Phase 1) needs PostGIS for geography points and distance queries.
-- The dev image (postgis/postgis) ships it; PGlite loads it from @electric-sql/pglite-postgis.
-- Managed Postgres providers allow the database owner to create it (ADR 0016).
CREATE EXTENSION IF NOT EXISTS postgis;
