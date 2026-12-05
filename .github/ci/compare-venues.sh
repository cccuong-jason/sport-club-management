#!/usr/bin/env bash
# CI only: the venues (with their geography as text) and observations of two databases match.
set -euo pipefail
q="select id, slug, ST_AsText(location) from venues order by id"
o="select count(*), md5(string_agg(id::text || value_hash, ',' order by id)) from observations"
diff <(psql "$1" -At -c "$q") <(psql "$2" -At -c "$q")
diff <(psql "$1" -At -c "$o") <(psql "$2" -At -c "$o")
n=$(psql "$1" -At -c "select count(*) from venues")
test "$n" -gt 0
echo "venues match ($n rows); observations match"
