-- CI only (ADR 0034): shapes a postgis/postgis server like a Supabase project, as its superuser.
-- - scm_owner plays Supabase's `postgres`: CREATEROLE, CREATEDB, BYPASSRLS, not a superuser.
-- - New databases (from template1) get PostGIS and pg_trgm in their own `extensions` schema,
--   which the owner may use and grant (Supabase grants it with GRANT OPTION).
-- - The Data API roles exist and receive default privileges on new tables in public, as on
--   Supabase; the bootstrap must revoke them.
-- template_postgis (from the image) keeps PostGIS in public: the import target uses it.
\set ON_ERROR_STOP on
CREATE ROLE scm_owner LOGIN PASSWORD 'ci-owner' CREATEROLE CREATEDB BYPASSRLS;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;

\connect template1
CREATE SCHEMA extensions;
GRANT USAGE ON SCHEMA extensions TO scm_owner WITH GRANT OPTION;
CREATE EXTENSION postgis WITH SCHEMA extensions;
CREATE EXTENSION pg_trgm WITH SCHEMA extensions;
ALTER DEFAULT PRIVILEGES FOR ROLE scm_owner IN SCHEMA public
  GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE scm_owner IN SCHEMA public
  GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;

\connect postgres
CREATE DATABASE scm OWNER scm_owner;
-- Import target: PostGIS in public (plain self-managed layout), owned by the same login.
CREATE DATABASE scm_target OWNER scm_owner TEMPLATE template_postgis;
