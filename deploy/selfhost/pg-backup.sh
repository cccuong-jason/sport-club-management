#!/usr/bin/env bash
# Inside the `backup` one-off container (PostGIS image, so pg_dump matches the server's major
# version). ADR 0049. Connection: PGHOST, PGUSER, PGDATABASE from compose; the superuser's
# password from db.env (POSTGRES_PASSWORD). Dumps go to $BACKUP_DIR/{daily,weekly}.
#
#   backup                     pg_dump -Fc, check it is readable, keep 7 daily + 4 weekly
#   list                       the dumps, newest last
#   restore <file> <new-db>    restore a dump (path under $BACKUP_DIR) into a NEW database
#   verify <db>                counts that should match between a database and its restore
#
# Env: BACKUP_KEEP_DAILY (7), BACKUP_KEEP_WEEKLY (4). A weekly copy is made when the newest
# weekly dump is older than 7 days (so a machine that was off on one day still gets one).
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/backups}"
KEEP_DAILY="${BACKUP_KEEP_DAILY:-7}"
KEEP_WEEKLY="${BACKUP_KEEP_WEEKLY:-4}"
DB="${PGDATABASE:-scm}"
if [ -n "${POSTGRES_PASSWORD:-}" ]; then export PGPASSWORD="$POSTGRES_PASSWORD"; fi

log() { printf '{"event":"%s"%s}\n' "$1" "${2:-}"; }
die() {
  printf '{"event":"backup_error","detail":"%s"}\n' "$*" >&2
  exit 1
}

# Keeps the newest $2 dumps of directory $1 (names sort by their UTC timestamp).
prune() {
  local dir="$1" keep="$2" old
  if ! [[ "$keep" =~ ^[1-9][0-9]*$ ]]; then die "keep count must be a positive integer"; fi
  while IFS= read -r old; do
    [ -n "$old" ] && rm -f -- "$old"
  done < <(find "$dir" -maxdepth 1 -name 'scm-*.dump' -type f | sort | head -n "-$keep")
}

backup() {
  local stamp file tmp size
  mkdir -p "$BACKUP_DIR/daily" "$BACKUP_DIR/weekly"
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  file="$BACKUP_DIR/daily/scm-$stamp.dump"
  tmp="$file.tmp"
  trap 'rm -f -- "$tmp"' EXIT
  pg_dump --format=custom --file="$tmp" --dbname="$DB"
  # A dump that pg_restore cannot list is not a backup.
  pg_restore --list "$tmp" >/dev/null || die "dump is not readable"
  mv -- "$tmp" "$file"
  trap - EXIT
  size="$(stat -c %s "$file")"
  # 10020 minutes: 7 days less an hour, so a timer that fires a little early still counts.
  if [ -z "$(find "$BACKUP_DIR/weekly" -maxdepth 1 -name 'scm-*.dump' -type f -mmin -10020)" ]; then
    ln -- "$file" "$BACKUP_DIR/weekly/" 2>/dev/null || cp -- "$file" "$BACKUP_DIR/weekly/"
    log backup_weekly_copy ",\"file\":\"weekly/scm-$stamp.dump\""
  fi
  prune "$BACKUP_DIR/daily" "$KEEP_DAILY"
  prune "$BACKUP_DIR/weekly" "$KEEP_WEEKLY"
  log backup_done ",\"file\":\"daily/scm-$stamp.dump\",\"bytes\":$size"
}

list() {
  (cd "$BACKUP_DIR" && find daily weekly -maxdepth 1 -name 'scm-*.dump' -type f -printf '%p %s\n' 2>/dev/null | sort -k1,1)
}

valid_db() { [[ "$1" =~ ^[a-z_][a-z0-9_]{0,62}$ ]]; }

restore() {
  local rel="${1:-}" target="${2:-}" file exists
  [[ "$rel" =~ ^(daily|weekly)/scm-[0-9]{8}T[0-9]{6}Z\.dump$ ]] ||
    die "usage: restore <daily|weekly>/scm-<stamp>.dump <new-db> (see: list)"
  valid_db "$target" || die "invalid database name"
  [ "$target" != "$DB" ] || die "restore into a new database, never over $DB"
  file="$BACKUP_DIR/$rel"
  [ -f "$file" ] || die "no such dump: $rel"
  exists="$(psql -d postgres -tAc "select 1 from pg_database where datname = '$target'")"
  [ -z "$exists" ] || die "database $target exists; pick a new name or drop it first"
  createdb --template=template0 --owner=scm "$target"
  pg_restore --exit-on-error --dbname="$target" "$file"
  log restore_done ",\"file\":\"$rel\",\"database\":\"$target\""
  verify "$target"
}

# Counts compared after a restore: applied migrations, our tables, and rows of a few of them.
verify() {
  local target="${1:-}"
  valid_db "$target" || die "invalid database name"
  psql -d "$target" -v ON_ERROR_STOP=1 -tA <<'SQL'
select json_build_object(
  'event', 'verify',
  'database', current_database(),
  'migrations', (select count(*) from drizzle.__drizzle_migrations),
  'tables', (select count(*) from pg_tables where schemaname = 'public'),
  'clubs', (select count(*) from clubs),
  'venues', (select count(*) from venues),
  'observations', (select count(*) from observations)
)
SQL
}

case "${1:-backup}" in
  backup) backup ;;
  list) list ;;
  restore) restore "${2:-}" "${3:-}" ;;
  verify) verify "${2:-}" ;;
  *) die "unknown command ${1:-}" ;;
esac
