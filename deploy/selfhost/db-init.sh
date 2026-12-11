#!/usr/bin/env bash
# First start of the self-hosted PostGIS (ADR 0049), run once by the image's entrypoint on an
# empty data volume, as the superuser. Shapes the server like the layout CI tests (ADR 0034):
# - login `scm` owns the database and runs the migrations; CREATEROLE (the bootstrap creates the
#   scm_* roles) and BYPASSRLS (data migrations see every row), not a superuser. The services
#   switch to the RLS-restricted scm_* roles per transaction.
# - PostGIS and pg_trgm live in the `extensions` schema, which scm may use and grant.
# The superuser (`postgres`) is for backups and restores only. Passwords come from db.env.
set -euo pipefail

: "${SCM_DB_APP_PASSWORD:?set SCM_DB_APP_PASSWORD in db.env}"

psql -v ON_ERROR_STOP=1 --username "${POSTGRES_USER:-postgres}" --dbname postgres \
  --set app_password="$SCM_DB_APP_PASSWORD" <<'SQL'
CREATE ROLE scm LOGIN PASSWORD :'app_password' CREATEROLE BYPASSRLS;
CREATE DATABASE scm OWNER scm;
\connect scm
CREATE SCHEMA extensions;
GRANT USAGE ON SCHEMA extensions TO scm WITH GRANT OPTION;
CREATE EXTENSION postgis WITH SCHEMA extensions;
CREATE EXTENSION pg_trgm WITH SCHEMA extensions;
SQL
