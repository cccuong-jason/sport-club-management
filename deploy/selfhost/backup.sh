#!/usr/bin/env bash
# Backups of the self-hosted database (ADR 0049). The scm-backup timer (systemd --user) runs it
# nightly; by hand, from the deploy directory:
#
#   selfhost/backup.sh                         dump now (7 daily + 4 weekly kept in the backups
#                                              volume), then copy to R2 when backup.env is set
#   selfhost/backup.sh list                    the dumps in the volume
#   selfhost/backup.sh restore <file> <new-db> restore a dump into a NEW database, print counts
#   selfhost/backup.sh verify <db>             the same counts for any database (e.g. scm)
#
# Restoring never touches the live database; switching to the restored one is a documented
# manual step (docs/engineering/deployment.md, section 11).
set -euo pipefail

cd "$(dirname "$0")/.."
STATE_DIR=.deploy

log() { printf '%s backup: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2; }
die() {
  log "error: $*"
  exit 1
}

dotenv_get() {
  local file="${2:-.env}"
  [ -f "$file" ] || return 0
  sed -n "s/^$1=//p" "$file" | tail -n 1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"
}

# compose.yml needs an image tag even for services that do not use our images.
if [ -z "${SCM_IMAGE_TAG:-}" ]; then
  SCM_IMAGE_TAG="$(tail -n 1 "$STATE_DIR/history" 2>/dev/null || true)"
  export SCM_IMAGE_TAG="${SCM_IMAGE_TAG:-none}"
fi
COMPOSE=(docker compose --profile ops)

[ -f db.env ] || die "missing db.env; run from the deploy directory (selfhost/install.sh)"
mkdir -p "$STATE_DIR"
if command -v flock >/dev/null 2>&1; then
  exec 9>"$STATE_DIR/backup.lock"
  flock -n 9 || die "another backup or restore is running"
fi

case "${1:-backup}" in
  backup)
    log "dumping the database"
    "${COMPOSE[@]}" run --rm -T backup backup
    if [ -n "$(dotenv_get BACKUP_S3_BUCKET backup.env)" ]; then
      log "copying dumps to the backup bucket"
      "${COMPOSE[@]}" run --rm -T backup-upload
    else
      log "backup.env has no bucket: dumps stay on this machine only"
    fi
    ;;
  list) "${COMPOSE[@]}" run --rm -T backup list ;;
  restore)
    [ "$#" -eq 3 ] || die "usage: selfhost/backup.sh restore <daily|weekly>/scm-<stamp>.dump <new-db>"
    "${COMPOSE[@]}" run --rm -T backup restore "$2" "$3"
    ;;
  verify)
    [ "$#" -eq 2 ] || die "usage: selfhost/backup.sh verify <db>"
    "${COMPOSE[@]}" run --rm -T backup verify "$2"
    ;;
  -h | --help) sed -n '2,13p' "$0" ;;
  *) die "unknown command $1" ;;
esac
