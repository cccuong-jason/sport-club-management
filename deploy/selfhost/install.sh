#!/usr/bin/env bash
# Installs or updates the self-hosted deploy directory (ADR 0049). Needs no sudo: run the
# one-time sudo block of docs/engineering/deployment.md (section 11) before it. Idempotent: run
# it again after pulling the repo; it never overwrites a value that is already set.
#
#   deploy/selfhost/install.sh [--dir <path>] [--no-systemd] [--offline]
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
    --offline)
      OFFLINE=1
      shift
      ;;
    -h | --help)
      sed -n '2,18p' "$0"
      exit 0
      ;;
    *) die "unknown option $1" ;;
  esac
done

[ "$(id -u)" != 0 ] || die "run as your own user, not root or sudo"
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
  local file="$1" key="$2" value="$3" tmp
  if [ -n "$(dotenv_get "$key" "$file")" ]; then return 0; fi
  tmp="$(mktemp "$file.XXXXXX")"
  if grep -q "^$key=" "$file"; then
    KEY="$key" VALUE="$value" awk '
      BEGIN { k = ENVIRON["KEY"]; v = ENVIRON["VALUE"] }
      index($0, k "=") == 1 && length($0) == length(k) + 1 { print k "=" v; next }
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

set_if_empty "$DIR/.env" COMPOSE_FILE compose.yml:selfhost/compose.yml
set_if_empty "$DIR/.env" SCM_SERVICES '"db api worker web cloudflared"'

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
todo required tunnel.env TUNNEL_TOKEN 'Cloudflare tunnel token'
todo required api.env NEXT_PUBLIC_APP_URL 'public site origin, https://<site>'
todo required web.env NEXT_PUBLIC_APP_URL 'the same origin (canonical URLs, sitemaps)'
todo required api.env CLERK_SECRET_KEY 'Clerk secret key (sk_live_...)'
todo required web.env CLERK_SECRET_KEY 'the same Clerk secret key'
todo required api.env CLERK_AUTHORIZED_PARTIES 'https://<site>'
todo recommended worker.env CRAWLER_CONTACT_URL 'page that explains the crawler'
todo recommended worker.env OVERPASS_URL 'Overpass endpoint the project may use'
todo optional worker.env CRAWL_S3_ENDPOINT 'R2 for raw crawl documents (with the other CRAWL_S3_*); empty: local disk'
todo optional web.env R2_ENDPOINT 'R2 for uploads (with the other R2_*); empty: local disk'
todo optional backup.env BACKUP_S3_BUCKET 'R2 copy of the nightly dumps (with the other BACKUP_S3_*)'
todo optional worker.env ANTHROPIC_API_KEY 'LLM extraction and the judge'
todo optional api.env VAPID_PUBLIC_KEY 'web push (npx web-push generate-vapid-keys; same in worker.env)'
echo "  [required] GitHub repository variables NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY, NEXT_PUBLIC_APP_URL,"
echo "             NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in, NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up"
echo "             (the web image is built with them; re-run the Images workflow after a change)"
for w in "${warnings[@]+"${warnings[@]}"}"; do echo "  [warning] $w"; done
echo
echo "Then deploy now instead of waiting for the timer: $DIR/selfhost/pull-deploy.sh --force"
