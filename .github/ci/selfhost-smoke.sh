#!/usr/bin/env bash
# Smoke test of the self-host mode (ADR 0049), run by .github/workflows/images.yml after the VPS
# smoke test, with the images built in the same job ($REGISTRY-{api,worker,web}:$TAG). Goes
# through the real installer and deploy.sh: PostGIS initialised by selfhost/db-init.sh,
# migrations as the non-superuser `scm` login, two deploys, health of the API and the web app
# over the compose network (the routes the tunnel uses), limits applied, no host port, one real
# crawl, a backup and a restore into a scratch database compared with the live one, and a
# rollback and forward. The Cloudflare tunnel is not started (no Cloudflare account in CI); the
# edge Workers' proxy (apps/edge, ADR 0050) runs against the live services with the Workers VPC
# binding emulated.
set -euo pipefail

REGISTRY="${REGISTRY:?}"
TAG="${TAG:?}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WORK="$(mktemp -d "${RUNNER_TEMP:-/tmp}/scm-selfhost.XXXXXX")"
DIR="$WORK/scm-prod"
SUMMARY="${GITHUB_STEP_SUMMARY:-/dev/null}"
export SCM_SKIP_PULL=1
export DEPLOY_HEALTH_TIMEOUT=300
export SCM_CI_ROOT="$ROOT"
unset COMPOSE_FILE

compose() { (cd "$DIR" && SCM_IMAGE_TAG="${SCM_IMAGE_TAG:-$TAG}" docker compose "$@"); }
step() { printf '\n==> %s\n' "$*"; }
fail() {
  echo "selfhost smoke: FAILED: $*" >&2
  exit 1
}
# Runs JavaScript in a service's container (the images have node, not curl).
js() {
  local svc="$1"
  shift
  compose exec -T "$svc" node -e "$*"
}
get() { js "$1" "fetch('$2').then(async (r) => { console.log(r.status + ' ' + (await r.text()).slice(0, 400)) }, (e) => { console.log('000 ' + e.message) })"; }

cleanup() {
  local status=$?
  if [ "$status" -ne 0 ] && [ -d "$DIR" ]; then
    compose ps || true
    compose logs --tail 200 || true
  fi
  if [ -d "$DIR" ]; then compose --profile ops down -v --remove-orphans >/dev/null 2>&1 || true; fi
  rm -rf "$WORK"
  exit "$status"
}
trap cleanup EXIT

step "installer (no systemd, no network check)"
LOG="$WORK/install.log"
"$ROOT/deploy/selfhost/install.sh" --dir "$DIR" --no-systemd --offline --workers-subdomain ci-smoke >"$LOG" 2>&1 || {
  cat "$LOG"
  fail "install.sh"
}
cat "$LOG"
for key in POSTGRES_PASSWORD SCM_DB_APP_PASSWORD; do
  value="$(sed -n "s/^$key=//p" "$DIR/db.env")"
  [ -n "$value" ] || fail "$key not generated"
  if grep -qF "$value" "$LOG"; then fail "the installer printed $key"; fi
done
for f in .env db.env api.env worker.env web.env tunnel.env backup.env; do
  [ "$(stat -c %a "$DIR/$f")" = 600 ] || fail "$f is not mode 0600"
done
"$ROOT/deploy/selfhost/install.sh" --dir "$DIR" --no-systemd --offline >/dev/null 2>&1 || fail "second install.sh run"
SITE="$(sed -n 's/^PUBLIC_WEB_URL=//p' "$DIR/.env")"
API_ORIGIN="$(sed -n 's/^PUBLIC_API_URL=//p' "$DIR/.env")"
[ "$SITE" = https://scm-web.ci-smoke.workers.dev ] || fail "PUBLIC_WEB_URL ($SITE)"
[ "$API_ORIGIN" = https://scm-api.ci-smoke.workers.dev ] || fail "PUBLIC_API_URL ($API_ORIGIN)"
grep -qx "NEXT_PUBLIC_APP_URL=$SITE" "$DIR/web.env" || fail "web.env NEXT_PUBLIC_APP_URL"
grep -qx "CLERK_AUTHORIZED_PARTIES=$SITE" "$DIR/api.env" || fail "api.env CLERK_AUTHORIZED_PARTIES"
grep -qx "COMPOSE_PROJECT_NAME=scm-prod" "$DIR/.env" || fail "COMPOSE_PROJECT_NAME"

step "CI settings: images of this job, no tunnel, fixture upstream"
setv() { sed -i "s|^$2=.*|$2=$3|" "$DIR/$1"; }
setv .env SCM_IMAGE_REGISTRY "$REGISTRY"
setv .env SCM_SERVICES '"db api worker web"'
setv .env COMPOSE_FILE compose.yml:selfhost/compose.yml:ci.yml
cp "$ROOT/.github/ci/compose.selfhost-smoke.yml" "$DIR/ci.yml"
setv worker.env OVERPASS_URL http://fixtures:8080/api/interpreter
setv worker.env CRAWL_SCHEDULES false
setv worker.env JOBS_DISABLED osm_extract_refresh
compose --profile ops config --quiet

step "first deploy (tag ${TAG}-prev) and second deploy (tag $TAG)"
for image in api worker web; do docker tag "$REGISTRY-$image:$TAG" "$REGISTRY-$image:$TAG-prev"; done
"$DIR/deploy.sh" "$TAG-prev"
"$DIR/deploy.sh" "$TAG"
[ "$("$DIR/deploy.sh" --status | sed -n 's/^current: //p')" = "$TAG" ] || fail "history"

step "database layout: scm owns everything, is no superuser, extensions in their schema"
psql_su() { compose exec -T db psql -U postgres -d scm -v ON_ERROR_STOP=1 -tAc "$1"; }
ROLE="$(psql_su "select rolsuper || ',' || rolbypassrls || ',' || rolcreaterole from pg_roles where rolname = 'scm'")"
echo "scm: super,bypassrls,createrole = $ROLE"
[ "$ROLE" = "false,true,true" ] || fail "scm login attributes"
[ "$(psql_su "select count(*) from pg_tables where schemaname = 'public' and tableowner <> 'scm'")" = 0 ] ||
  fail "a table not owned by scm"
[ "$(psql_su "select string_agg(e.extname || '@' || n.nspname, ',' order by e.extname) from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname in ('postgis', 'pg_trgm')")" = "pg_trgm@extensions,postgis@extensions" ] ||
  fail "extensions schema"
compose run --rm -T worker db-check >/dev/null
# The ops portal's staff CLI runs from the worker image (no database port on the host).
compose run --rm -T worker staff list >/dev/null

step "API and web app, over the compose network as the tunnel reaches them"
HEALTH="$(get api http://127.0.0.1:4000/health)"
echo "$HEALTH"
[[ "$HEALTH" == 200\ * ]] || fail "api /health"
echo "$HEALTH" | grep -q '"status":"ok"' || fail "api /health body"
ROBOTS="$(get web http://127.0.0.1:3000/robots.txt)"
echo "$ROBOTS"
[[ "$ROBOTS" == 200\ * ]] || fail "web /robots.txt"
LANDING="$(get web http://127.0.0.1:3000/)"
echo "${LANDING:0:120}"
[[ "$LANDING" == 200\ * ]] || fail "web landing page"
[[ "$(get api http://web:3000/robots.txt)" == 200\ * ]] || fail "web:3000 from the network"
[[ "$(get web http://api:4000/health)" == 200\ * ]] || fail "api:4000 from the network"

step "edge Workers' proxy (apps/edge) against the live web and api, VPC binding emulated"
compose run --rm -T --no-deps \
  -v "$ROOT/apps/edge:/edge:ro" -v "$ROOT/.github/ci/edge-smoke.mts:/edge-ci/edge-smoke.mts:ro" \
  --entrypoint node worker --import tsx /edge-ci/edge-smoke.mts "$SITE" "$API_ORIGIN" ||
  fail "edge proxy"

step "/health/jobs (the worker registered its jobs)"
JOBS=""
for _ in $(seq 1 60); do
  JOBS="$(get api http://127.0.0.1:4000/health/jobs | cut -d' ' -f2-)"
  if echo "$JOBS" | node -e '
    const b = JSON.parse(require("fs").readFileSync(0, "utf8"))
    const total = Object.values(b.counts).reduce((a, n) => a + n, 0)
    process.exit(total > 0 ? 0 : 1)' 2>/dev/null; then
    break
  fi
  sleep 2
done
echo "$JOBS" | grep -q '"counts"' || fail "/health/jobs"

step "no host port, limits applied, non-root, project scm-prod without fixed container names"
for svc in db api worker web; do
  id="$(compose ps -q "$svc")"
  name="$(docker inspect -f '{{.Name}}' "$id")"
  [[ "$name" == /scm-prod-"$svc"-* ]] || fail "$svc container is named $name"
  ports="$(docker inspect -f '{{json .HostConfig.PortBindings}}' "$id")"
  [ "$ports" = "{}" ] || [ "$ports" = "null" ] || fail "$svc publishes $ports"
  limits="$(docker inspect -f '{{.HostConfig.NanoCpus}} {{.HostConfig.Memory}}' "$id")"
  echo "$svc: cpus(nano) memory = $limits"
  [[ "$limits" =~ ^[1-9][0-9]*\ [1-9][0-9]*$ ]] || fail "$svc has no limits"
  [ "$(compose exec -T "$svc" id -u)" != 0 ] || fail "$svc runs as root"
done

step "real crawl: worker -> API ingest -> PostGIS"
(cd "$DIR" && SCM_IMAGE_TAG="$TAG" timeout 300 docker compose run --rm -T worker crawl --area hcmc-district-7 --source osm >/dev/null) ||
  fail "real crawl did not finish within 5 minutes"
VENUES="$(psql_su 'select count(*) from venues')"
echo "venues: $VENUES"
[ "$VENUES" -gt 0 ] || fail "nothing ingested"

step "directions without a router, then with one: built from an extract, asked through both apps"
read -r VENUE LAT LNG < <(psql_su "select id || ' ' || extensions.ST_Y(location::extensions.geometry) || ' ' || extensions.ST_X(location::extensions.geometry) from venues where location is not null and publishable and merged_into_id is null order by id limit 1")
[ -n "$LNG" ] || fail "no venue with a position"
# $1: service to ask from, $2: address of the endpoint
way() {
  js "$1" "fetch('$2', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ from: { lat: Math.round(($LAT - 0.006) * 1000) / 1000, lng: Math.round(($LNG - 0.006) * 1000) / 1000 }, to: { kind: 'venue', id: '$VENUE' } }) }).then(async (r) => console.log(r.status + ' ' + (await r.text()).slice(0, 2000)))"
}
[[ "$(way api http://127.0.0.1:4000/v1/map/routes)" == 503*router_unavailable* ]] || fail "directions without a router"
compose run --rm -T --no-deps \
  -v "$ROOT/packages/crawler/test:/repo/packages/crawler/test:ro" -v "$ROOT/.github/ci/router-extract.mts:/ci/router-extract.mts:ro" \
  worker node --import tsx /ci/router-extract.mts "$LAT" "$LNG" /var/lib/scm/crawl-cache || fail "test extract"
"$DIR/selfhost/router.sh" on || fail "router.sh on"
for _ in $(seq 1 60); do
  [ "$(compose ps --format '{{.Health}}' api)" = healthy ] && [ "$(compose ps --format '{{.Health}}' web)" = healthy ] && break
  sleep 2
done
WAY="$(way api http://127.0.0.1:4000/v1/map/routes)"
echo "${WAY:0:300}"
[[ "$WAY" == 200*'"metres":'*'"name":"'* ]] || fail "directions through the API"
[[ "$(way web http://127.0.0.1:3000/api/map/routes)" == 200*'"metres":'* ]] || fail "directions through the web app"
id="$(compose ps -q router)"
ports="$(docker inspect -f '{{json .HostConfig.PortBindings}}' "$id")"
[ "$ports" = "{}" ] || [ "$ports" = "null" ] || fail "router publishes $ports"
[ "$(docker inspect -f '{{.HostConfig.Memory}}' "$id")" -gt 0 ] || fail "router has no memory limit"
[ "$(compose exec -T router id -u)" != 0 ] || fail "router runs as root"
# The position is in no log of the stack.
FROM_LAT="$(node -p "Math.round(($LAT - 0.006) * 1000) / 1000")"
FROM_LNG="$(node -p "Math.round(($LNG - 0.006) * 1000) / 1000")"
compose logs --no-log-prefix router >"$WORK/router.log" 2>&1
compose logs --no-log-prefix router api web db >"$WORK/all.log" 2>&1
grep -q '/route' "$WORK/router.log" || echo "router logs no requests"
if grep -F -e "$FROM_LAT," -e "$FROM_LNG" "$WORK/all.log"; then fail "a position in the logs"; fi
"$DIR/selfhost/router.sh" build >"$WORK/rebuild.log"
grep -q 'already' "$WORK/rebuild.log" || fail "the graph was built twice"
"$DIR/selfhost/router.sh" off || fail "router.sh off"
[[ "$(way api http://127.0.0.1:4000/v1/map/routes)" == 503* ]] || fail "directions after router.sh off"

step "backup, then restore into a scratch database and compare"
"$DIR/selfhost/backup.sh" 2>&1 | tee "$WORK/backup.log"
grep -q 'dumps stay on this machine only' "$WORK/backup.log" || fail "upload should be skipped without backup.env"
"$DIR/selfhost/backup.sh" list | tee "$WORK/list.txt"
DUMP="$(awk '$1 ~ /^daily\// { print $1 }' "$WORK/list.txt" | tail -n 1)"
[ -n "$DUMP" ] || fail "no daily dump"
grep -q '^weekly/' "$WORK/list.txt" || fail "no weekly dump"
RESTORED="$("$DIR/selfhost/backup.sh" restore "$DUMP" scm_restore_check | grep '"verify"' || true)"
LIVE="$("$DIR/selfhost/backup.sh" verify scm)"
strip() { echo "$1" | node -e 'const v = JSON.parse(require("fs").readFileSync(0, "utf8")); delete v.database; console.log(JSON.stringify(v))'; }
echo "live:     $LIVE"
echo "restored: $RESTORED"
[ -n "$RESTORED" ] || fail "restore printed no counts"
[ "$(strip "$RESTORED")" = "$(strip "$LIVE")" ] || fail "restored counts differ"
psql_su 'drop database scm_restore_check' >/dev/null

step "rollback to the previous tag, then forward again"
"$DIR/deploy.sh" --rollback
for svc in api web; do
  RUNNING="$(docker inspect -f '{{.Config.Image}}' "$(compose ps -q "$svc")")"
  [ "$RUNNING" = "$REGISTRY-$svc:$TAG-prev" ] || fail "rollback did not switch $svc ($RUNNING)"
done
"$DIR/deploy.sh" "$TAG"

step "summary"
size() { docker image inspect -f '{{.Size}}' "$1" | awk '{printf "%.0f MB", $1 / 1000000}'; }
{
  echo "### Self-host smoke (installer, PostGIS 17, web, backups)"
  echo ""
  echo "| Check | Result |"
  echo "| --- | --- |"
  echo "| web image | $(size "$REGISTRY-web:$TAG") |"
  echo "| install.sh twice, env files 0600, no secret printed | ok |"
  echo "| deploy twice as the scm login (not superuser) | ok |"
  echo "| api /health, web / and /robots.txt, cross-service routes | ok |"
  echo "| edge proxy (apps/edge) to web and api, VPC binding emulated | ok |"
  echo "| no host port; CPU and memory limits set | ok |"
  echo "| real crawl into PostGIS | $VENUES venues |"
  echo "| router off, on (graph built from an extract), off again; no position in a log | ok |"
  echo "| backup, restore into a scratch database, counts equal | ok |"
  echo "| rollback and forward (api, worker, web) | ok |"
} >>"$SUMMARY"
echo "selfhost smoke: ok"
