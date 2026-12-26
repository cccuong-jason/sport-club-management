#!/usr/bin/env bash
# Deploys one image tag of the stack on this host (ADR 0042; self-host mode ADR 0049).
#
#   ./deploy.sh sha-<commit>     pull, migrate once, start api (wait healthy), then the rest
#   ./deploy.sh --rollback       start the previously deployed tag again (no migrations)
#   ./deploy.sh --status         print the current and previous tags and container state
#
# Run from the directory holding compose.yml, .env, api.env and worker.env (plus Caddyfile on a
# VPS; db.env, web.env and tunnel.env on a self-hosted machine). SCM_SERVICES in .env picks the
# services: "api worker caddy" (VPS, the default) or "db api worker web cloudflared" (self-host).
# History of deployed tags: .deploy/history (one tag per line, newest last).
# Env: SCM_SKIP_PULL=1 uses local images (CI smoke test); DEPLOY_HEALTH_TIMEOUT (seconds,
# default 180) bounds the wait for healthy services.
# Exit codes: 1 the deploy failed (and was rolled back), 2 configuration is missing, 3 the pull
# failed, 4 another deploy is running. On 2, 3 and 4 nothing changed.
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
# Configuration problems: nothing was touched.
die_config() {
  log "error: $*"
  exit 2
}

# The last NAME=value of a dotenv file, without quotes. Never printed by this script.
dotenv_get() {
  local file="${2:-.env}"
  [ -f "$file" ] || return 0
  sed -n "s/^$1=//p" "$file" | tail -n 1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"
}

# Process env wins over .env, as it does for docker compose itself.
SERVICES="${SCM_SERVICES:-$(dotenv_get SCM_SERVICES)}"
SERVICES="${SERVICES:-api worker caddy}"
read -r -a SERVICE_LIST <<<"$SERVICES"
has_service() { [[ " $SERVICES " == *" $1 "* ]]; }

current_tag() { [ -s "$HISTORY" ] && tail -n 1 "$HISTORY" || true; }
previous_tag() {
  # The newest tag in the history that differs from the current one.
  [ -s "$HISTORY" ] || return 0
  local cur
  cur="$(current_tag)"
  grep -vxF -- "$cur" "$HISTORY" | tail -n 1 || true
}

check_files() {
  local f files=(compose.yml .env api.env worker.env)
  local s
  for s in "${SERVICE_LIST[@]}"; do
    case "$s" in
      api | worker) ;;
      caddy) files+=(Caddyfile) ;;
      db) files+=(db.env) ;;
      web) files+=(web.env) ;;
      cloudflared) files+=(tunnel.env) ;;
      router) ;;
      *) die_config "unknown service in SCM_SERVICES: $s" ;;
    esac
  done
  if ! has_service api || ! has_service worker; then die_config "SCM_SERVICES must include api and worker"; fi
  for f in "${files[@]}"; do
    [ -f "$f" ] || die_config "missing $f (see docs/engineering/deployment.md)"
  done
  if has_service caddy; then
    [ -n "$(dotenv_get API_DOMAIN)" ] || die_config "set API_DOMAIN in .env (Caddy's TLS host name)"
    [ -n "$(dotenv_get ACME_EMAIL)" ] || die_config "set ACME_EMAIL in .env"
  fi
  if has_service cloudflared && [ -z "$(dotenv_get TUNNEL_TOKEN tunnel.env)" ]; then
    die_config "set TUNNEL_TOKEN in tunnel.env (docs/engineering/deployment.md, section 11)"
  fi
  for f in "${files[@]}"; do
    case "$f" in
      *.env)
        if [ -n "$(find "$f" -perm /o+r 2>/dev/null)" ]; then
          log "warning: $f is world-readable; chmod 600 $f"
        fi
        ;;
    esac
  done
}

valid_tag() { [[ "$1" =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$ ]]; }

# One deploy or rollback at a time on this host (a timer and a person may both start one).
take_lock() {
  mkdir -p "$STATE_DIR"
  command -v flock >/dev/null 2>&1 || return 0
  exec 9>"$STATE_DIR/deploy.lock"
  if ! flock -n 9; then
    log "error: another deploy is running"
    exit 4
  fi
}

# Waits until the API (and the web app, when it is ours) reports healthy and the worker logged
# worker_started.
wait_healthy() {
  local deadline=$((SECONDS + TIMEOUT)) api worker web=healthy
  while [ "$SECONDS" -lt "$deadline" ]; do
    api="$("${COMPOSE[@]}" ps --format '{{.Health}}' api 2>/dev/null || true)"
    worker="$("${COMPOSE[@]}" ps --format '{{.State}}' worker 2>/dev/null || true)"
    if has_service web; then
      web="$("${COMPOSE[@]}" ps --format '{{.Health}}' web 2>/dev/null || true)"
    fi
    if [ "$api" = healthy ] && [ "$web" = healthy ] && [ "$worker" = running ] &&
      "${COMPOSE[@]}" logs --no-log-prefix --since "$STARTED_AT" worker 2>/dev/null |
      grep -q '"event":"worker_started"'; then
      return 0
    fi
    sleep 3
  done
  log "not healthy after ${TIMEOUT}s: api=${api:-?} web=${web:-?} worker=${worker:-?}"
  "${COMPOSE[@]}" ps >&2 || true
  "${COMPOSE[@]}" logs --tail 80 api worker >&2 || true
  if has_service web; then "${COMPOSE[@]}" logs --tail 40 web >&2 || true; fi
  return 1
}

# Starts the stack on a tag. $2: value for the services' startup check.
start() {
  local tag="$1" check="$2"
  export SCM_IMAGE_TAG="$tag" SCM_DB_STARTUP_CHECK="$check"
  STARTED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  "${COMPOSE[@]}" up -d --remove-orphans "${SERVICE_LIST[@]}" || return 1
  wait_healthy
}

# Our images for a tag (the pinned third-party ones come along when they are missing).
pull() {
  [ "${SCM_SKIP_PULL:-0}" = 1 ] && return 0
  log "pulling $1"
  if ! SCM_IMAGE_TAG="$1" "${COMPOSE[@]}" --profile ops pull "${SERVICE_LIST[@]}" migrate; then
    log "error: pull of $1 failed; nothing changed (private images need docker login ghcr.io)"
    exit 3
  fi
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
  take_lock
  prev="$(current_tag)"
  export SCM_IMAGE_TAG="$tag"
  "${COMPOSE[@]}" config --quiet || die_config "docker compose config failed"
  pull "$tag"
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
  take_lock
  prev="$(previous_tag)"
  [ -n "$prev" ] || die "no previous tag in $HISTORY"
  log "rolling back $(current_tag) -> $prev (no migrations; startup check off)"
  pull "$prev"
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
  -h | --help | '') sed -n '2,16p' "$0" ;;
  -*) die "unknown option $1" ;;
  *) deploy "$1" ;;
esac
