#!/usr/bin/env bash
# The optional router of the self-hosted stack (ADR 0067): the way to a pitch, from our own
# machine. Off by default; the app works without it. From the deploy directory:
#
#   selfhost/router.sh build [--force]  build the road graph from the worker's OSM extract, then
#                                       restart the router if it runs (minutes, up to 1.5 CPUs)
#   selfhost/router.sh on               build if needed, start it, tell the API and the web app
#   selfhost/router.sh off              tell them there is none, then stop it (the graph stays)
#   selfhost/router.sh status           what runs, and one test route in Ha Noi
#
# Positions are never logged: the apps send them in a request body, and Valhalla logs addresses.
set -euo pipefail

cd "$(dirname "$0")/.."
STATE_DIR=.deploy
URL=http://router:8002

log() { printf '%s router: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2; }
die() {
  log "error: $*"
  exit 1
}

dotenv_get() {
  local file="${2:-.env}"
  [ -f "$file" ] || return 0
  sed -n "s/^$1=//p" "$file" | tail -n 1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"
}

# Sets KEY=VALUE in $1, keeping every other line and mode 0600.
set_key() {
  local file="$1" key="$2" value="$3" tmp
  tmp="$(mktemp "$file.XXXXXX")"
  grep -v "^$key=" "$file" >"$tmp" || true
  printf '%s=%s\n' "$key" "$value" >>"$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$file"
}

for f in .env api.env web.env; do
  [ -f "$f" ] || die "missing $f; run from the deploy directory (selfhost/install.sh)"
done
SCM_IMAGE_TAG="${SCM_IMAGE_TAG:-$(tail -n 1 "$STATE_DIR/history" 2>/dev/null || true)}"
[ -n "$SCM_IMAGE_TAG" ] || die "nothing is deployed yet"
export SCM_IMAGE_TAG

exec 9>"$STATE_DIR/deploy.lock"
flock -n 9 || die "a deploy is running; try again when it is done"

# With our overlay for the commands below, whatever .env has yet.
OVERLAY=selfhost/router.yml
files_without="$(dotenv_get COMPOSE_FILE | tr ':' '\n' | grep -vxF "$OVERLAY" | paste -sd ':')"
[ -n "$files_without" ] || die "COMPOSE_FILE is not set in .env (selfhost/install.sh)"
export COMPOSE_FILE="$files_without:$OVERLAY"
without="$(dotenv_get SCM_SERVICES | tr -s ' ' '\n' | grep -vx router | paste -sd ' ')"
running() { [ -n "$(docker compose ps -q --status running router 2>/dev/null || true)" ]; }

build() {
  docker compose --profile ops run --rm -T router-build "$@"
  if running; then docker compose restart router; fi
}

case "${1:-status}" in
  build)
    shift
    build "$@"
    ;;
  on)
    build
    docker compose up -d --wait --wait-timeout 120 router || die "the router does not start"
    # Only now: a router that does not start changes nothing for the apps.
    set_key .env COMPOSE_FILE "$COMPOSE_FILE"
    set_key .env SCM_SERVICES "\"$without router\""
    set_key api.env ROUTER_URL "$URL"
    set_key web.env ROUTER_URL "$URL"
    docker compose up -d --no-deps api web
    log "on; the API and the web app ask $URL"
    ;;
  off)
    set_key api.env ROUTER_URL ''
    set_key web.env ROUTER_URL ''
    set_key .env SCM_SERVICES "\"$without\""
    docker compose up -d --no-deps api web
    docker compose rm -sf router
    set_key .env COMPOSE_FILE "$files_without"
    log "off; the apps keep their Google Maps links"
    ;;
  status)
    docker compose ps router
    if running; then
      docker compose exec -T router curl -fsS --max-time 5 -X POST -d \
        '{"locations":[{"lat":21.028,"lon":105.852},{"lat":21.004,"lon":105.845}],"costing":"motor_scooter"}' \
        http://127.0.0.1:8002/route |
        sed -n 's/.*"summary":{[^}]*"length":\([0-9.]*\).*/test route: \1 km/p'
    fi
    ;;
  -h | --help) sed -n '2,13p' "$0" ;;
  *) die "unknown command $1" ;;
esac
