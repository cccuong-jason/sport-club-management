-- Extensions for phase 1 (venues): geo queries, fuzzy and accent-insensitive
-- Vietnamese search. Enabled now because the image ships them.
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;
