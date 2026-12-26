#!/usr/bin/env bash
# Smoke test of the production stack (ADR 0042), run by .github/workflows/images.yml after
# both images are built and loaded as $REGISTRY-api:$TAG and $REGISTRY-worker:$TAG.
# Uses deploy/deploy.sh itself, so the deploy, migrate-once, health gate and rollback paths are
# exercised too. Writes a Markdown summary to $GITHUB_STEP_SUMMARY when set.
set -euo pipefail

REGISTRY="${REGISTRY:?}"
TAG="${TAG:?}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DEPLOY="$ROOT/deploy"
SUMMARY="${GITHUB_STEP_SUMMARY:-/dev/null}"
export COMPOSE_FILE="compose.yml:../.github/ci/compose.smoke.yml"
export SCM_SKIP_PULL=1
export DEPLOY_HEALTH_TIMEOUT=240

compose() { (cd "$DEPLOY" && SCM_IMAGE_TAG="${SCM_IMAGE_TAG:-$TAG}" docker compose "$@"); }
step() { printf '\n==> %s\n' "$*"; }
fail() {
  echo "smoke: FAILED: $*" >&2
  exit 1
}
# The host ports compose.smoke.yml gives Caddy.
HTTP_PORT=18080
HTTPS_PORT=18443
https() { curl -sS --max-time 10 --resolve "localhost:$HTTPS_PORT:127.0.0.1" --cacert "$CA" "https://localhost:$HTTPS_PORT$1"; }

cleanup() {
  local status=$?
  if [ "$status" -ne 0 ]; then
    compose ps || true
    compose logs --tail 200 || true
    ss -ltn || true
  fi
  compose --profile ops down -v --remove-orphans >/dev/null 2>&1 || true
  rm -f "$DEPLOY/.env" "$DEPLOY/api.env" "$DEPLOY/worker.env"
  rm -rf "$DEPLOY/.deploy"
  exit "$status"
}
trap cleanup EXIT

step "env files (smoke values only)"
token() { head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 40; }
SERVICE_TOKEN="$(token)"
OPERATOR_TOKEN="$(token)"
DB_URL="postgres://postgres:smoke-superuser@db:5432/scm"
cat >"$DEPLOY/.env" <<EOF
SCM_IMAGE_REGISTRY=$REGISTRY
API_DOMAIN=localhost
ACME_EMAIL=ops@example.invalid
EOF
cat >"$DEPLOY/api.env" <<EOF
DATABASE_URL=$DB_URL
INTERNAL_SERVICE_TOKEN=$SERVICE_TOKEN
INTERNAL_OPERATOR_TOKENS=smoke:$OPERATOR_TOKEN
EOF
cat >"$DEPLOY/worker.env" <<EOF
DATABASE_URL=$DB_URL
INGEST_URL=http://api:4000
INTERNAL_SERVICE_TOKEN=$SERVICE_TOKEN
OVERPASS_URL=http://fixtures:8080/api/interpreter
CRAWL_SCHEDULES=false
JOBS_DISABLED=osm_extract_refresh
EOF
chmod 600 "$DEPLOY/api.env" "$DEPLOY/worker.env"

step "templates are valid env files for compose"
(
  tmp="$(mktemp -d)"
  cp "$DEPLOY/compose.yml" "$DEPLOY/Caddyfile" "$tmp/"
  cp "$DEPLOY/compose.env.example" "$tmp/.env"
  cp "$DEPLOY/api.env.example" "$tmp/api.env"
  cp "$DEPLOY/worker.env.example" "$tmp/worker.env"
  cd "$tmp"
  # The template's empty COMPOSE_FILE must mean the default compose.yml, as on a VPS.
  API_DOMAIN=example.invalid ACME_EMAIL=ops@example.invalid SCM_IMAGE_TAG=x \
    env -u COMPOSE_FILE docker compose --profile ops config --format json >config.json
  # The smoke test maps Caddy to other host ports, so the real ones are checked here.
  node -e '
    const { services } = JSON.parse(require("fs").readFileSync("config.json", "utf8"))
    const got = services.caddy.ports.map((p) => p.published + ":" + p.target + "/" + p.protocol).sort()
    if (got.join() !== "443:443/tcp,443:443/udp,80:80/tcp") throw new Error("caddy ports: " + got)'
  rm -rf "$tmp"
)

step "first deploy (tag ${TAG}-prev) and second deploy (tag $TAG)"
docker tag "$REGISTRY-api:$TAG" "$REGISTRY-api:$TAG-prev"
docker tag "$REGISTRY-worker:$TAG" "$REGISTRY-worker:$TAG-prev"
"$DEPLOY/deploy.sh" "$TAG-prev"
"$DEPLOY/deploy.sh" "$TAG"
[ "$("$DEPLOY/deploy.sh" --status | sed -n 's/^current: //p')" = "$TAG" ] || fail "history"

step "TLS through Caddy (internal CA for localhost)"
CA="$(mktemp)"
for _ in $(seq 1 30); do
  compose exec -T caddy cat /data/caddy/pki/authorities/local/root.crt >"$CA" 2>/dev/null && break
  sleep 2
done
[ -s "$CA" ] || fail "caddy root certificate"
for _ in $(seq 1 30); do
  if https /health >/dev/null 2>&1; then break; fi
  sleep 2
done
HEALTH="$(https /health)"
echo "$HEALTH"
echo "$HEALTH" | grep -q '"status":"ok"' || fail "/health"
REDIRECT="$(curl -sS -o /dev/null -w '%{http_code} %{redirect_url}' --resolve "localhost:$HTTP_PORT:127.0.0.1" "http://localhost:$HTTP_PORT/health")"
echo "http -> $REDIRECT"
[[ "$REDIRECT" == 308\ https://localhost/health ]] || fail "http redirect"

step "/health/jobs (the worker registered its jobs)"
JOBS=""
for _ in $(seq 1 60); do
  JOBS="$(https /health/jobs || true)"
  if echo "$JOBS" | node -e '
    const b = JSON.parse(require("fs").readFileSync(0, "utf8"))
    const total = Object.values(b.counts).reduce((a, n) => a + n, 0)
    process.exit(total > 0 ? 0 : 1)' 2>/dev/null; then
    break
  fi
  sleep 2
done
echo "$JOBS"
echo "$JOBS" | grep -q '"counts"' || fail "/health/jobs"

step "database check from the worker image"
compose run --rm -T worker db-check >/dev/null

step "non-root, Chromium only in the worker, rotated logs"
[ "$(compose exec -T api id -u)" != 0 ] || fail "api runs as root"
[ "$(compose exec -T worker id -u)" != 0 ] || fail "worker runs as root"
docker run --rm --entrypoint sh "$REGISTRY-api:$TAG" -c 'test ! -e /ms-playwright' || fail "chromium in api image"
BROWSER="$(compose run --rm -T worker browser-check)"
echo "$BROWSER"
echo "$BROWSER" | grep -q '"event":"browser_check"' || fail "browser-check"
for svc in api worker caddy; do
  cfg="$(docker inspect -f '{{.HostConfig.LogConfig.Type}} {{index .HostConfig.LogConfig.Config "max-size"}}' "$(compose ps -q "$svc")")"
  [ "$cfg" = "json-file 20m" ] || fail "log rotation for $svc: $cfg"
done

step "dry-run crawl against fixtures (in-memory database)"
DRY="$(cd "$DEPLOY" && SCM_IMAGE_TAG="$TAG" timeout 300 docker compose run --rm -T worker crawl --area hcmc-district-7 --source osm --dry-run)"
CANDIDATES="$(echo "$DRY" | node -e '
  const t = require("fs").readFileSync(0, "utf8")
  const start = t.indexOf("\n{\n") + 1
  const end = t.indexOf("\n}\n", start) + 2
  console.log(JSON.parse(t.slice(start, end)).totals.candidates)')"
echo "dry-run candidates: $CANDIDATES"
[ "$CANDIDATES" -gt 0 ] || fail "dry-run crawl found nothing"

step "real crawl: worker -> API ingest -> PostGIS"
# A finished run must exit by itself (it once hung on an open pool).
(cd "$DEPLOY" && SCM_IMAGE_TAG="$TAG" timeout 300 docker compose run --rm -T worker crawl --area hcmc-district-7 --source osm >/dev/null) ||
  fail "real crawl did not finish within 5 minutes"
VENUES="$(compose exec -T db psql -U postgres -d scm -tAc 'select count(*) from venues')"
echo "venues in PostGIS: $VENUES"
[ "$VENUES" -gt 0 ] || fail "nothing ingested"

step "rollback to the previous tag, then forward again"
"$DEPLOY/deploy.sh" --rollback
RUNNING="$(docker inspect -f '{{.Config.Image}}' "$(compose ps -q api)")"
echo "api runs $RUNNING"
[ "$RUNNING" = "$REGISTRY-api:$TAG-prev" ] || fail "rollback did not switch the image"
"$DEPLOY/deploy.sh" "$TAG"

step "summary"
size() { docker image inspect -f '{{.Size}}' "$1" | awk '{printf "%.0f MB", $1 / 1000000}'; }
{
  echo "### Compose smoke (PostGIS 17, Caddy TLS)"
  echo ""
  echo "| Check | Result |"
  echo "| --- | --- |"
  echo "| api image | $(size "$REGISTRY-api:$TAG") |"
  echo "| worker image | $(size "$REGISTRY-worker:$TAG") |"
  echo "| deploy, migrate twice, deploy again | ok |"
  echo "| https /health | ok |"
  echo "| /health/jobs | \`$(echo "$JOBS" | tr -d '\n')\` |"
  echo "| dry-run crawl (fixtures) | $CANDIDATES candidates |"
  echo "| real crawl into PostGIS | $VENUES venues |"
  echo "| rollback and forward | ok |"
} >>"$SUMMARY"
echo "smoke: ok"
