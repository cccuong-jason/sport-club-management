#!/usr/bin/env bash
# Deploys one image tag of the API and the worker on this host (ADR 0042).
#
#   ./deploy.sh sha-<commit>     pull, migrate once, start api (wait healthy), then worker
#   ./deploy.sh --rollback       start the previously deployed tag again (no migrations)
#   ./deploy.sh --status         print the current and previous tags and container state
#
# Run from the directory holding compose.yml, Caddyfile, .env, api.env and worker.env.
# History of deployed tags: .deploy/history (one tag per line, newest last).
# Env: SCM_SKIP_PULL=1 uses local images (CI smoke test); DEPLOY_HEALTH_TIMEOUT (seconds,
# default 180) bounds the wait for a healthy API and a started worker.
set -euo pipefail

cd "$(dirname "$0")"
STATE_DIR=.deploy
HISTORY="$STATE_DIR/history"
TIMEOUT="${DEPLOY_HEALTH_TIMEOUT:-180}"
COMPOSE=(docker compose)

log() { printf '%s deploy: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2; }
die() {
  log "error: $*"
  exit 1
}

current_tag() { [ -s "$HISTORY" ] && tail -n 1 "$HISTORY" || true; }
previous_tag() {
  # The newest tag in the history that differs from the current one.
  [ -s "$HISTORY" ] || return 0
  local cur
  cur="$(current_tag)"
  grep -vxF -- "$cur" "$HISTORY" | tail -n 1 || true
}

check_files() {
  local f
  for f in compose.yml Caddyfile .env api.env worker.env; do
    [ -f "$f" ] || die "missing $f (see docs/engineering/deployment.md)"
  done
  for f in api.env worker.env; do
    if [ -n "$(find "$f" -perm /o+r 2>/dev/null)" ]; then
      log "warning: $f is world-readable; chmod 600 $f"
    fi
  done
}

valid_tag() { [[ "$1" =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$ ]]; }

# Waits until the API container reports healthy and the worker logged worker_started.
wait_healthy() {
  local deadline=$((SECONDS + TIMEOUT)) api worker
  while [ "$SECONDS" -lt "$deadline" ]; do
    api="$("${COMPOSE[@]}" ps --format '{{.Health}}' api 2>/dev/null || true)"
    worker="$("${COMPOSE[@]}" ps --format '{{.State}}' worker 2>/dev/null || true)"
    if [ "$api" = healthy ] && [ "$worker" = running ] &&
      "${COMPOSE[@]}" logs --no-log-prefix --since "$STARTED_AT" worker 2>/dev/null |
      grep -q '"event":"worker_started"'; then
      return 0
    fi
    sleep 3
  done
  log "not healthy after ${TIMEOUT}s: api=${api:-?} worker=${worker:-?}"
  "${COMPOSE[@]}" ps >&2 || true
  "${COMPOSE[@]}" logs --tail 80 api worker >&2 || true
  return 1
}

# Starts the stack on a tag. $2: value for the services' startup check.
start() {
  local tag="$1" check="$2"
  export SCM_IMAGE_TAG="$tag" SCM_DB_STARTUP_CHECK="$check"
  STARTED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  "${COMPOSE[@]}" up -d --remove-orphans api worker caddy || return 1
  wait_healthy
}

record() {
  mkdir -p "$STATE_DIR"
  echo "$1" >>"$HISTORY"
  # Keep the last 20 entries.
  tail -n 20 "$HISTORY" >"$HISTORY.tmp" && mv "$HISTORY.tmp" "$HISTORY"
}

deploy() {
  local tag="$1" prev
  valid_tag "$tag" || die "invalid tag: $tag"
  check_files
  prev="$(current_tag)"
  export SCM_IMAGE_TAG="$tag"
  "${COMPOSE[@]}" config --quiet
  if [ "${SCM_SKIP_PULL:-0}" != 1 ]; then
    log "pulling $tag"
    "${COMPOSE[@]}" --profile ops pull api worker migrate
  fi
  log "migrating with $tag"
  "${COMPOSE[@]}" --profile ops run --rm migrate
  log "starting $tag"
  if start "$tag" true; then
    record "$tag"
    log "deployed $tag (previous: ${prev:-none})"
    return 0
  fi
  if [ -n "$prev" ] && [ "$prev" != "$tag" ]; then
    # The migration (additive, forward-only) already ran: the older code works with the newer
    # schema but its startup check would refuse migrations_ahead, so it is off for the rollback.
    log "rolling back to $prev"
    if start "$prev" false; then
      log "rolled back to $prev; $tag failed its health check"
    else
      log "rollback to $prev is not healthy either; investigate now"
    fi
  fi
  die "deploy of $tag failed"
}

rollback() {
  local prev
  check_files
  prev="$(previous_tag)"
  [ -n "$prev" ] || die "no previous tag in $HISTORY"
  log "rolling back $(current_tag) -> $prev (no migrations; startup check off)"
  if [ "${SCM_SKIP_PULL:-0}" != 1 ]; then
    SCM_IMAGE_TAG="$prev" "${COMPOSE[@]}" pull api worker
  fi
  start "$prev" false || die "rollback to $prev is not healthy"
  record "$prev"
  log "rolled back to $prev"
}

status() {
  local cur
  cur="$(current_tag)"
  echo "current: ${cur:-none}"
  echo "previous: $(previous_tag)"
  [ -n "$cur" ] && SCM_IMAGE_TAG="$cur" "${COMPOSE[@]}" ps
}

case "${1:-}" in
  --rollback) rollback ;;
  --status) status ;;
  -h | --help | '') sed -n '2,12p' "$0" ;;
  -*) die "unknown option $1" ;;
  *) deploy "$1" ;;
esac
