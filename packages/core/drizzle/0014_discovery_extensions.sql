-- Discovery (ADR 0027): trigram matching for accent-insensitive venue name search.
-- Names are folded to ASCII in code (simplifyText) before they are stored or searched,
-- so unaccent() is not needed. Managed Postgres providers allow the database owner to
-- create pg_trgm; PGlite loads it through pgliteExtensions().
CREATE EXTENSION IF NOT EXISTS pg_trgm;
