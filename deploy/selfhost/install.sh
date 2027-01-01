#!/usr/bin/env bash
# Installs or updates the self-hosted deploy directory (ADR 0049). Needs no sudo: run the
# one-time sudo block of docs/engineering/deployment.md (section 11) before it. Idempotent: run
# it again after pulling the repo; it never overwrites a secret or a value you set, except the
# URL and ingress settings it owns (below).
#
#   deploy/selfhost/install.sh [--ingress workers-vpc|cloudflared-hostname]
#       [--workers-subdomain <sub>] [--web-url <origin>] [--api-url <origin>]
#       [--dir <path>] [--no-systemd] [--offline]
#
# Ingress (INGRESS in .env, ADR 0050; default workers-vpc on the first run, then the stored one).
# Both go through the Cloudflare tunnel; the machine opens no port.
# - workers-vpc: no domain. The edge Workers (apps/edge) on workers.dev reach web and api through
#   Workers VPC services. --workers-subdomain <sub> (your <sub>.workers.dev) gives the site
#   https://scm-web.<sub>.workers.dev and the API https://scm-api.<sub>.workers.dev.
# - cloudflared-hostname: your own domain, public hostnames of the tunnel. --web-url
#   https://<site>; the API defaults to https://api.<site>.
# From the two origins it sets (on every run) PUBLIC_WEB_URL / PUBLIC_API_URL in .env,
# NEXT_PUBLIC_APP_URL, the first entry of CLERK_AUTHORIZED_PARTIES and SMS_CALLBACK_BASE_URL;
# and in .env COMPOSE_FILE (keeping files you appended), SCM_SERVICES and COMPOSE_PROJECT_NAME
# (scm-prod, if unset).
#
# - copies the files listed in deploy/selfhost/files.txt into <path> (default ~/scm-prod, which
#   must be outside any git checkout);
# - creates .env, db.env, api.env, worker.env, web.env, tunnel.env and backup.env from the
#   templates with mode 0600, fills generated secrets and internal URLs where they are empty
#   (and adds names a newer template introduced);
# - installs and starts the systemd --user timers scm-deploy (every 5 min) and scm-backup
#   (nightly) unless --no-systemd;
# - prints what is still to fill in. It never prints a secret.
# --offline skips the GHCR visibility check (the only network call).
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DIR="${SCM_DEPLOY_DIR:-$HOME/scm-prod}"
SYSTEMD=1
OFFLINE=0
INGRESS_OPT=""
WEB_URL_OPT=""
API_URL_OPT=""
SUBDOMAIN_OPT=""
PROJECT_NAME=scm-prod
# Worker names of apps/edge/wrangler.jsonc (env web and env api); a test keeps them equal.
EDGE_WEB_WORKER=scm-web
EDGE_API_WORKER=scm-api
IMAGE_PREFIX="ghcr.io/cccuong-jason/sport-club-management"

log() { printf 'install: %s\n' "$*" >&2; }
die() {
  log "error: $*"
  exit 1
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --dir)
      [ "$#" -ge 2 ] || die "--dir needs a path"
      DIR="$2"
      shift 2
      ;;
    --no-systemd)
      SYSTEMD=0
      shift
      ;;
    --ingress | --web-url | --api-url | --workers-subdomain)
      [ "$#" -ge 2 ] || die "$1 needs a value"
      case "$1" in
        --ingress) INGRESS_OPT="$2" ;;
        --web-url) WEB_URL_OPT="$2" ;;
        --api-url) API_URL_OPT="$2" ;;
        --workers-subdomain) SUBDOMAIN_OPT="$2" ;;
      esac
      shift 2
      ;;
    --offline)
      OFFLINE=1
      shift
      ;;
    -h | --help)
      sed -n '2,31p' "$0"
      exit 0
      ;;
    *) die "unknown option $1" ;;
  esac
done

[ "$(id -u)" != 0 ] || die "run as your own user, not root or sudo"
case "$INGRESS_OPT" in '' | workers-vpc | cloudflared-hostname) ;; *) die "--ingress must be workers-vpc or cloudflared-hostname" ;; esac
[[ -z "$SUBDOMAIN_OPT" || "$SUBDOMAIN_OPT" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?$ ]] ||
  die "--workers-subdomain is the <sub> of <sub>.workers.dev (letters, digits, dashes)"
for tool in curl jq flock sed awk od base64 install; do
  command -v "$tool" >/dev/null 2>&1 || die "missing $tool"
done

# The deploy directory holds secrets: never inside a git checkout, where one `git add -A`
# would stage them.
case "$DIR" in /*) ;; *) DIR="$PWD/$DIR" ;; esac
probe="$DIR"
while [ ! -d "$probe" ]; do probe="$(dirname "$probe")"; done
if command -v git >/dev/null 2>&1 && git -C "$probe" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  die "$DIR is inside a git checkout; pick a directory outside it (default ~/scm-prod)"
fi
mkdir -p "$DIR"
chmod 700 "$DIR"
DIR="$(cd "$DIR" && pwd -P)"

# --- deploy files --------------------------------------------------------------------------

copied=0
while read -r src dest mode; do
  case "$src" in '' | '#'*) continue ;; esac
  [ -f "$REPO_ROOT/$src" ] || die "missing $src in the checkout"
  install -D -m "$mode" "$REPO_ROOT/$src" "$DIR/$dest"
  copied=$((copied + 1))
done <"$REPO_ROOT/deploy/selfhost/files.txt"
log "copied $copied deploy files into $DIR"

# --- env files -------------------------------------------------------------------------------

dotenv_get() {
  local file="${2:-.env}"
  [ -f "$file" ] || return 0
  sed -n "s/^$1=//p" "$file" | tail -n 1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"
}

# Creates $2 from template $1 (mode 0600), or appends names a newer template added. $3: an
# extra header line.
env_file() {
  local template="$REPO_ROOT/$1" target="$DIR/$2" note="${3:-}" name added=0
  if [ ! -f "$target" ]; then
    (
      umask 077
      {
        echo "# Written by deploy/selfhost/install.sh from $1 (self-host mode, ADR 0049)."
        echo "# Fill in values here; never commit this file."
        [ -z "$note" ] || echo "# $note"
        echo
        cat "$template"
      } >"$target"
    )
    log "created $2"
  else
    while read -r name; do
      if ! grep -q "^$name=" "$target"; then
        printf '\n# Added by install.sh from %s; see the template for its meaning.\n%s=\n' "$1" "$name" >>"$target"
        added=$((added + 1))
      fi
    done < <(sed -n 's/^\([A-Z][A-Z0-9_]*\)=.*/\1/p' "$template")
    [ "$added" = 0 ] || log "$2: added $added new names from $1"
  fi
  chmod 600 "$target"
}

# Sets KEY=VALUE in $1 when the key is missing or empty; a set value is never changed.
set_if_empty() {
  if [ -n "$(dotenv_get "$2" "$1")" ]; then return 0; fi
  set_key "$@"
}

# Sets KEY=VALUE in $1 whatever it was (only for the values this script owns; never secrets).
set_key() {
  local file="$1" key="$2" value="$3" tmp
  [ "$(dotenv_get "$key" "$file")" != "$value" ] || return 0
  tmp="$(mktemp "$file.XXXXXX")"
  if grep -q "^$key=" "$file"; then
    KEY="$key" VALUE="$value" awk '
      BEGIN { k = ENVIRON["KEY"]; v = ENVIRON["VALUE"] }
      index($0, k "=") == 1 { if (!done) print k "=" v; done = 1; next }
      { print }
    ' "$file" >"$tmp"
  else
    cat "$file" >"$tmp"
    printf '%s=%s\n' "$key" "$value" >>"$tmp"
  fi
  chmod 600 "$tmp"
  mv -f "$tmp" "$file"
}

gen_hex() { head -c 32 /dev/urandom | od -An -tx1 -v | tr -d ' \n'; }
gen_b64() { head -c 32 /dev/urandom | base64 | tr -d '\n'; }
gen_operator() { printf 'owner:%s' "$(gen_hex)"; }

# One value shared by several files: the first one set wins, else a new one is generated.
shared() {
  local key="$1" gen="$2" value="" f first=""
  shift 2
  for f in "$@"; do
    value="$(dotenv_get "$key" "$DIR/$f")"
    if [ -n "$value" ]; then
      first="$f"
      break
    fi
  done
  [ -n "$value" ] || value="$("$gen")"
  for f in "$@"; do
    local current
    current="$(dotenv_get "$key" "$DIR/$f")"
    if [ -n "$current" ] && [ "$current" != "$value" ]; then
      log "warning: $key differs between $first and $f; they must match"
    fi
    set_if_empty "$DIR/$f" "$key" "$value"
  done
}

env_file deploy/compose.env.example .env
env_file deploy/selfhost/db.env.example db.env
env_file deploy/api.env.example api.env
env_file deploy/worker.env.example worker.env
env_file deploy/vercel.env.example web.env \
  "NEXT_PUBLIC_* for the browser are baked into the web image (GitHub repository variables); here they only reach server code (NEXT_PUBLIC_APP_URL)."
env_file deploy/selfhost/tunnel.env.example tunnel.env
env_file deploy/selfhost/backup.env.example backup.env

# --- ingress and public URLs ---------------------------------------------------------------

# An origin: https, a host, an optional port, no path.
origin() {
  local u="${1%/}"
  [[ "$u" =~ ^https://[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?(:[0-9]{1,5})?$ ]] ||
    die "not an https origin (https://host[:port], no path): $1"
  printf '%s' "$u"
}
host_of() {
  local h="${1#https://}"
  printf '%s' "${h%%:*}"
}

OLD_INGRESS="$(dotenv_get INGRESS "$DIR/.env")"
INGRESS="${INGRESS_OPT:-${OLD_INGRESS:-workers-vpc}}"
case "$INGRESS" in
  workers-vpc | cloudflared-hostname) ;;
  *) die "INGRESS in .env must be workers-vpc or cloudflared-hostname" ;;
esac
OLD_WEB_URL="$(dotenv_get PUBLIC_WEB_URL "$DIR/.env")"
WEB_URL="$WEB_URL_OPT"
API_URL="$API_URL_OPT"
if [ "$INGRESS" = workers-vpc ] && [ -n "$SUBDOMAIN_OPT" ]; then
  WEB_URL="${WEB_URL:-https://$EDGE_WEB_WORKER.$SUBDOMAIN_OPT.workers.dev}"
  API_URL="${API_URL:-https://$EDGE_API_WORKER.$SUBDOMAIN_OPT.workers.dev}"
fi
# Stored URLs belong to the stored ingress: after a switch they come from the new options.
if [ "$INGRESS" = "$OLD_INGRESS" ]; then
  WEB_URL="${WEB_URL:-$OLD_WEB_URL}"
  API_URL="${API_URL:-$(dotenv_get PUBLIC_API_URL "$DIR/.env")}"
fi
if [ -n "$WEB_URL" ]; then
  WEB_URL="$(origin "$WEB_URL")"
  if [ -z "$API_URL" ] && [ "$INGRESS" = cloudflared-hostname ]; then
    API_URL="https://api.$(host_of "$WEB_URL")"
  fi
fi
[ -z "$API_URL" ] || API_URL="$(origin "$API_URL")"
if [ -n "$WEB_URL" ] && [ -n "$API_URL" ]; then
  [ "$WEB_URL" != "$API_URL" ] || die "the site and the API need different origins"
  if [ "$INGRESS" = workers-vpc ]; then
    for u in "$WEB_URL" "$API_URL"; do
      case "$(host_of "$u")" in
        *.workers.dev) ;;
        *) log "warning: $u is not on workers.dev; with your own domain use --ingress cloudflared-hostname" ;;
      esac
    done
  fi
else
  WEB_URL=""
  API_URL=""
fi

set_key "$DIR/.env" INGRESS "$INGRESS"
set_if_empty "$DIR/.env" COMPOSE_PROJECT_NAME "$PROJECT_NAME"
# COMPOSE_FILE: our overlay, then any file you appended (e.g. a local.yml).
compose_files="compose.yml:selfhost/compose.yml"
IFS=: read -r -a parts <<<"$(dotenv_get COMPOSE_FILE "$DIR/.env")"
for part in "${parts[@]+"${parts[@]}"}"; do
  case "$part" in '' | compose.yml | selfhost/compose.yml) ;; *) compose_files="$compose_files:$part" ;; esac
done
set_key "$DIR/.env" COMPOSE_FILE "$compose_files"
# The router stays on if selfhost/router.sh turned it on (ADR 0067).
router=""
[[ " $(dotenv_get SCM_SERVICES "$DIR/.env") " == *" router "* ]] && router=" router"
set_key "$DIR/.env" SCM_SERVICES "\"db api worker web cloudflared$router\""

if [ -n "$WEB_URL" ]; then
  set_key "$DIR/.env" PUBLIC_WEB_URL "$WEB_URL"
  set_key "$DIR/.env" PUBLIC_API_URL "$API_URL"
  # The app URLs, all from the two origins.
  for f in api.env web.env; do set_key "$DIR/$f" NEXT_PUBLIC_APP_URL "$WEB_URL"; done
  for f in api.env worker.env; do set_key "$DIR/$f" SMS_CALLBACK_BASE_URL "$API_URL"; done
  # Clerk's authorized parties: the first entry is the site (this script's), the others are
  # origins you added (a mini app) and stay.
  parties="$WEB_URL"
  IFS=, read -r -a parts <<<"$(dotenv_get CLERK_AUTHORIZED_PARTIES "$DIR/api.env")"
  for part in "${parts[@]:1}"; do
    case "$part" in '' | "$WEB_URL" | "$OLD_WEB_URL") ;; *) parties="$parties,$part" ;; esac
  done
  set_key "$DIR/api.env" CLERK_AUTHORIZED_PARTIES "$parties"
  log "ingress $INGRESS: site $WEB_URL, API $API_URL (app URLs set in api.env, web.env, worker.env)"
else
  # Never leave the origins of another ingress behind.
  set_key "$DIR/.env" PUBLIC_WEB_URL ""
  set_key "$DIR/.env" PUBLIC_API_URL ""
  log "ingress $INGRESS: public URLs unknown yet (see the list below)"
fi

shared POSTGRES_PASSWORD gen_hex db.env
shared SCM_DB_APP_PASSWORD gen_hex db.env
app_password="$(dotenv_get SCM_DB_APP_PASSWORD "$DIR/db.env")"
[[ "$app_password" =~ ^[A-Za-z0-9]+$ ]] ||
  die "SCM_DB_APP_PASSWORD in db.env must be letters and digits only (it goes into URLs)"
for f in api.env worker.env web.env; do
  set_if_empty "$DIR/$f" DATABASE_URL "postgres://scm:$app_password@db:5432/scm"
done
unset app_password

shared INTERNAL_SERVICE_TOKEN gen_hex api.env worker.env
shared SMS_WEBHOOK_TOKEN gen_hex api.env worker.env
shared SEO_REVALIDATE_SECRET gen_hex worker.env web.env
shared INTERNAL_OPERATOR_TOKENS gen_operator api.env
shared VENUE_CLAIM_CODE_SECRET gen_hex api.env
shared PHONE_VERIFICATION_SECRET gen_hex api.env
shared VOTE_ENC_KEY gen_b64 web.env
set_if_empty "$DIR/worker.env" INGEST_URL http://api:4000
set_if_empty "$DIR/worker.env" SEO_REVALIDATE_URL http://web:3000/api/revalidate
log "env files are mode 0600; generated secrets were written to them, not printed"

# --- systemd --user timers -------------------------------------------------------------------

UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
if [ "$SYSTEMD" = 1 ]; then
  mkdir -p "$UNIT_DIR"
  for unit in scm-deploy.service scm-deploy.timer scm-backup.service scm-backup.timer; do
    DIR_VALUE="$DIR" awk '{ gsub(/@SCM_DIR@/, ENVIRON["DIR_VALUE"]); print }' \
      "$REPO_ROOT/deploy/selfhost/systemd/$unit" >"$UNIT_DIR/$unit.tmp"
    mv -f "$UNIT_DIR/$unit.tmp" "$UNIT_DIR/$unit"
  done
  if systemctl --user daemon-reload && systemctl --user enable --now scm-deploy.timer scm-backup.timer; then
    log "timers enabled: scm-deploy (every 5 min), scm-backup (nightly 03:30 Asia/Ho_Chi_Minh)"
  else
    log "warning: could not reach the systemd user manager; later run:"
    log "  systemctl --user daemon-reload && systemctl --user enable --now scm-deploy.timer scm-backup.timer"
  fi
fi

# --- checks and what is left ---------------------------------------------------------------

warnings=()
if ! command -v docker >/dev/null 2>&1; then
  warnings+=("docker is not installed")
elif ! docker info >/dev/null 2>&1; then
  warnings+=("this user cannot reach Docker: run the one-time sudo block, then log in again")
elif [ -z "$(dotenv_get SCM_NO_NEW_PRIVILEGES "$DIR/.env")" ] && [ "$OFFLINE" = 0 ]; then
  # Some kernels refuse every exec under no-new-privileges. Probe once with the db image (the
  # first deploy pulls it anyway); a value already in .env is kept.
  probe_image="$(sed -n 's/^ *image: \(postgis\/postgis:[^ ]*\)$/\1/p' "$DIR/selfhost/compose.yml" | head -n 1)"
  if [ -n "$probe_image" ] && docker pull -q "$probe_image" >/dev/null 2>&1; then
    if docker run --rm --security-opt no-new-privileges:true --entrypoint /bin/sh "$probe_image" -c true >/dev/null 2>&1; then
      set_key "$DIR/.env" SCM_NO_NEW_PRIVILEGES true
    elif docker run --rm --entrypoint /bin/sh "$probe_image" -c true >/dev/null 2>&1; then
      set_key "$DIR/.env" SCM_NO_NEW_PRIVILEGES false
      warnings+=("this kernel refuses exec under no-new-privileges: SCM_NO_NEW_PRIVILEGES=false in .env (capabilities stay dropped)")
    fi
  fi
fi
if command -v loginctl >/dev/null 2>&1 &&
  [ "$(loginctl show-user "$(id -un)" -p Linger --value 2>/dev/null || true)" != yes ]; then
  warnings+=("lingering is off: timers and the user manager stop at logout (sudo loginctl enable-linger $(id -un))")
fi
if [ "$OFFLINE" = 0 ]; then
  for image in api worker web; do
    repo="${IMAGE_PREFIX#ghcr.io/}-$image"
    token="$(curl -sS --max-time 15 "https://ghcr.io/token?scope=repository:$repo:pull" 2>/dev/null | jq -r '.token // empty' 2>/dev/null || true)"
    code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 15 -H "Authorization: Bearer $token" \
      -H 'Accept: application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.v2+json, application/vnd.oci.image.manifest.v1+json' \
      "https://ghcr.io/v2/$repo/manifests/main" 2>/dev/null || echo 000)"
    if [ "$code" != 200 ]; then
      warnings+=("$IMAGE_PREFIX-$image:main is not pullable anonymously (HTTP $code): it is private or not pushed yet; see 'GHCR access' in deployment.md section 11")
    fi
  done
fi

empty() { [ -z "$(dotenv_get "$2" "$DIR/$1")" ]; }
todo() {
  local level="$1" file="$2" key="$3" why="$4"
  if empty "$file" "$key"; then printf '  [%s] %-10s %-32s %s\n' "$level" "$file" "$key" "$why"; fi
}

echo
echo "Deploy directory: $DIR"
echo "Still to fill in (docs/engineering/deployment.md, section 11):"
if [ -z "$WEB_URL" ]; then
  if [ "$INGRESS" = workers-vpc ]; then
    echo "  [required] public URLs: run install.sh again with --workers-subdomain <sub> (dashboard:"
    echo "             Workers & Pages, your <sub>.workers.dev subdomain)"
  else
    echo "  [required] public URLs: run install.sh again with --web-url https://<site>"
  fi
fi
todo required tunnel.env TUNNEL_TOKEN 'Cloudflare tunnel token'
if [ "$INGRESS" = workers-vpc ]; then
  clerk_key='Clerk secret key (sk_test_...: a production instance needs your own domain)'
else
  clerk_key='Clerk secret key (sk_live_...)'
fi
todo required api.env CLERK_SECRET_KEY "$clerk_key"
todo required web.env CLERK_SECRET_KEY 'the same Clerk secret key'
todo recommended worker.env CRAWLER_CONTACT_URL 'page that explains the crawler'
todo recommended worker.env OVERPASS_URL 'Overpass endpoint the project may use'
todo optional worker.env CRAWL_S3_ENDPOINT 'R2 for raw crawl documents (with the other CRAWL_S3_*); empty: local disk'
todo optional web.env R2_ENDPOINT 'R2 for uploads (with the other R2_*); empty: local disk'
todo optional backup.env BACKUP_S3_BUCKET 'R2 copy of the nightly dumps (with the other BACKUP_S3_*)'
todo optional worker.env ANTHROPIC_API_KEY 'LLM extraction and the judge'
todo optional api.env VAPID_PUBLIC_KEY 'web push (npx web-push generate-vapid-keys; same in worker.env and web.env)'
todo optional api.env FCM_SERVICE_ACCOUNT_JSON 'push to the mobile app (Firebase service account; same in worker.env)'
echo "  [required] GitHub repository variables NEXT_PUBLIC_APP_URL=${WEB_URL:-<site origin>},"
echo "             NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY, NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in,"
echo "             NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up"
echo "             (the web image is built with them; re-run the Images workflow after a change)"
for w in "${warnings[@]+"${warnings[@]}"}"; do echo "  [warning] $w"; done
echo
if [ "$INGRESS" = workers-vpc ]; then
  echo "Ingress: Workers VPC (no domain; docs/engineering/deployment.md section 11.2). The tunnel has"
  echo "no public hostname. Once: two VPC services on the tunnel (hostname web, http port 3000;"
  echo "hostname api, http port 4000), then deploy the edge Workers with their ids:"
  echo "  (from a checkout, logged in with wrangler)"
  echo "  EDGE_WEB_VPC_SERVICE_ID=<id> EDGE_API_VPC_SERVICE_ID=<id> pnpm --filter @scm/edge run deploy"
else
  web_host="<site>"
  api_host="api.<site>"
  if [ -n "$WEB_URL" ]; then
    web_host="$(host_of "$WEB_URL")"
    api_host="$(host_of "$API_URL")"
  fi
  echo "Ingress: public hostnames of the tunnel (section 11.2):"
  echo "  $web_host -> http://web:3000"
  echo "  $api_host -> http://api:4000"
fi
echo
echo "Then deploy now instead of waiting for the timer: $DIR/selfhost/pull-deploy.sh --force"
