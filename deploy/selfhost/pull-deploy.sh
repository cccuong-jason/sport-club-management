#!/usr/bin/env bash
# Pull-based deploy for a self-hosted machine (ADR 0049). The scm-deploy timer (systemd --user)
# runs it every 5 minutes. Nothing reaches in and no GitHub runner is involved: it asks GitHub's
# public API for the newest push to main whose Images workflow succeeded (so its images are in
# GHCR), and when that commit is new it downloads the deploy files at that commit
# (selfhost/files.txt) and runs ./deploy.sh sha-<commit>.
#
#   selfhost/pull-deploy.sh            check once; deploy when there is something new
#   selfhost/pull-deploy.sh --dry-run  print the decision, change nothing
#   selfhost/pull-deploy.sh --force    ignore the back-off and deploy the newest good commit
#                                      even if its deploy failed before
#
# A commit whose deploy failed (deploy.sh rolled back, exit 1) is not tried again until a newer
# commit or --force; one interrupted by a crash or power loss is tried again. Missing configuration (exit 2), a failed pull (exit 3), another deploy
# (exit 4), API and download errors back off: 5 min doubling to 1 h, or until GitHub's rate
# limit resets. Conditional requests (ETag) keep it far below the anonymous limit.
# State: .deploy/pull-*. No token is used: the repository and its workflow runs are public.
set -euo pipefail

cd "$(dirname "$0")/.."
STATE_DIR=.deploy
API="${GITHUB_API_URL:-https://api.github.com}"
RAW="${GITHUB_RAW_URL:-https://raw.githubusercontent.com}"
DEPLOY_CMD="${SCM_DEPLOY_CMD:-./deploy.sh}"
WORKFLOW=images.yml
BRANCH=main
MIN_BACKOFF=300
MAX_BACKOFF=3600
UA=scm-pull-deploy

log() { printf '%s pull-deploy: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2; }
now() { echo "${SCM_NOW:-$(date +%s)}"; }

dotenv_get() {
  local file="${2:-.env}"
  [ -f "$file" ] || return 0
  sed -n "s/^$1=//p" "$file" | tail -n 1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"
}

DRY_RUN=0
FORCE=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --force) FORCE=1 ;;
    -h | --help)
      sed -n '2,19p' "$0"
      exit 0
      ;;
    *)
      log "error: unknown option $arg"
      exit 2
      ;;
  esac
done

REPO="${SCM_GITHUB_REPO:-$(dotenv_get SCM_GITHUB_REPO)}"
REPO="${REPO:-cccuong-jason/sport-club-management}"
if ! [[ "$REPO" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]]; then
  log "error: SCM_GITHUB_REPO must be owner/name"
  exit 2
fi

mkdir -p "$STATE_DIR"
exec 8>"$STATE_DIR/pull.lock"
if ! flock -n 8; then
  log "another pull-deploy is running"
  exit 0
fi

BACKOFF_FILE="$STATE_DIR/pull-backoff"
ETAG_FILE="$STATE_DIR/pull-etag"
CANDIDATE_FILE="$STATE_DIR/pull-candidate"
ATTEMPTED_FILE="$STATE_DIR/pull-attempted"
INFLIGHT_FILE="$STATE_DIR/pull-inflight"

# Left behind only when a deploy never returned (power loss, kill): that commit was not judged.
if [ -s "$INFLIGHT_FILE" ]; then
  log "the deploy of sha-$(head -c 40 "$INFLIGHT_FILE") was interrupted; it will be tried again"
  rm -f "$INFLIGHT_FILE"
fi

# Waits longer after each consecutive failure; $1 (optional): earliest retry as epoch seconds.
backoff() {
  local hint="${1:-0}" failures=0 until delay
  if [ -s "$BACKOFF_FILE" ]; then read -r _ failures <"$BACKOFF_FILE" || failures=0; fi
  [[ "$failures" =~ ^[0-9]+$ ]] || failures=0
  failures=$((failures + 1))
  delay=$MIN_BACKOFF
  for ((i = 1; i < failures && delay < MAX_BACKOFF; i++)); do delay=$((delay * 2)); done
  [ "$delay" -le "$MAX_BACKOFF" ] || delay=$MAX_BACKOFF
  until=$(($(now) + delay))
  if [[ "$hint" =~ ^[0-9]+$ ]] && [ "$hint" -gt "$until" ]; then until=$hint; fi
  echo "$until $failures" >"$BACKOFF_FILE"
  log "backing off for $((until - $(now)))s (failure $failures)"
}

if [ "$FORCE" = 0 ] && [ -s "$BACKOFF_FILE" ]; then
  read -r until _ <"$BACKOFF_FILE" || until=0
  if [[ "$until" =~ ^[0-9]+$ ]] && [ "$(now)" -lt "$until" ]; then exit 0; fi
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

header() { sed -n "s/^$1: *//Ip" "$TMP/headers" | tr -d '\r' | tail -n 1; }

# The newest successful Images run of a push to main: its commit, or empty when there is none.
newest_good_commit() {
  local url code args etag
  url="$API/repos/$REPO/actions/workflows/$WORKFLOW/runs?branch=$BRANCH&event=push&status=success&per_page=1"
  args=(-sS --max-time 30 -o "$TMP/body" -D "$TMP/headers" -w '%{http_code}' -A "$UA"
    -H 'Accept: application/vnd.github+json' -H 'X-GitHub-Api-Version: 2022-11-28')
  if [ -s "$ETAG_FILE" ] && [ -s "$CANDIDATE_FILE" ]; then
    args+=(-H "If-None-Match: $(cat "$ETAG_FILE")")
  fi
  code="$(curl "${args[@]}" "$url" 2>"$TMP/curl-error")" || code=000
  case "$code" in
    200)
      if ! jq -r --arg b "$BRANCH" '.workflow_runs[0]
          | select(.head_branch == $b and .event == "push" and .conclusion == "success")
          | .head_sha' "$TMP/body" >"$TMP/sha" 2>/dev/null; then
        log "GitHub answered 200 with a body that is not a run list"
        backoff
        return 1
      fi
      etag="$(header etag)"
      if [ -n "$etag" ]; then echo "$etag" >"$ETAG_FILE"; else rm -f "$ETAG_FILE"; fi
      head -n 1 "$TMP/sha" >"$CANDIDATE_FILE"
      ;;
    304) ;;
    403 | 429)
      local reset retry
      reset="$(header x-ratelimit-reset)"
      retry="$(header retry-after)"
      if [[ "$retry" =~ ^[0-9]+$ ]]; then reset=$(($(now) + retry)); fi
      log "GitHub API refused ($code; rate limit or abuse protection)"
      backoff "${reset:-0}"
      return 1
      ;;
    *)
      log "GitHub API error ($code): $(head -c 200 "$TMP/curl-error" | tr -d '\n')"
      backoff
      return 1
      ;;
  esac
  rm -f "$BACKOFF_FILE"
  cat "$CANDIDATE_FILE"
}

valid_repo_path() { [[ "$1" =~ ^deploy/[A-Za-z0-9._/-]+$ && "$1" != *..* ]]; }
valid_dest() { [[ "$1" =~ ^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)?$ && "$1" != *..* ]]; }

# Downloads the deploy files at commit $1 and replaces the local copies (each atomically).
sync_files() {
  local sha="$1" dir="$TMP/sync" src dest mode
  mkdir -p "$dir/selfhost"
  fetch() { curl -sSf --max-time 60 -A "$UA" -o "$2" "$RAW/$REPO/$sha/$1"; }
  fetch deploy/selfhost/files.txt "$dir/files.txt" || return 1
  while read -r src dest mode; do
    case "$src" in '' | '#'*) continue ;; esac
    if ! valid_repo_path "$src" || ! valid_dest "$dest" || ! [[ "$mode" =~ ^(644|755)$ ]]; then
      log "error: bad line in files.txt: $src $dest $mode"
      return 1
    fi
    mkdir -p "$dir/$(dirname "$dest")"
    fetch "$src" "$dir/$dest" || return 1
    [ -s "$dir/$dest" ] || return 1
  done <"$dir/files.txt"
  while read -r src dest mode; do
    case "$src" in '' | '#'*) continue ;; esac
    mkdir -p "$(dirname "$dest")"
    install -m "$mode" "$dir/$dest" "$dest.new"
    mv -f "$dest.new" "$dest"
  done <"$dir/files.txt"
}

sha="$(newest_good_commit)" || exit 0
if [ -z "$sha" ]; then
  log "no successful $WORKFLOW run on $BRANCH yet"
  exit 0
fi
if ! [[ "$sha" =~ ^[0-9a-f]{40}$ ]]; then
  log "error: unexpected commit id from the API"
  backoff
  exit 0
fi

tag="sha-$sha"
current="$(tail -n 1 "$STATE_DIR/history" 2>/dev/null || true)"
attempted="$(cat "$ATTEMPTED_FILE" 2>/dev/null || true)"

if [ "$tag" = "$current" ]; then
  echo "$sha" >"$ATTEMPTED_FILE"
  [ "$DRY_RUN" = 1 ] && log "up to date ($tag)"
  exit 0
fi
if [ "$sha" = "$attempted" ] && [ "$FORCE" = 0 ]; then
  [ "$DRY_RUN" = 1 ] && log "skipping $tag: its deploy failed or was rolled back; a newer commit or --force deploys again"
  exit 0
fi
if [ "$DRY_RUN" = 1 ]; then
  log "would deploy $tag (current: ${current:-none})"
  exit 0
fi

log "new commit on $BRANCH: deploying $tag (current: ${current:-none})"
if ! sync_files "$sha"; then
  log "could not download the deploy files at $sha"
  backoff
  exit 0
fi
echo "$sha" >"$INFLIGHT_FILE"
rc=0
"$DEPLOY_CMD" "$tag" || rc=$?
rm -f "$INFLIGHT_FILE"
case "$rc" in
  0)
    echo "$sha" >"$ATTEMPTED_FILE"
    rm -f "$BACKOFF_FILE"
    log "deployed $tag"
    ;;
  2 | 3 | 4)
    # Nothing was deployed: try again after the back-off.
    log "deploy of $tag did not start (exit $rc); will retry"
    backoff
    ;;
  *)
    echo "$sha" >"$ATTEMPTED_FILE"
    log "deploy of $tag failed (exit $rc) and was rolled back; not retried until a newer commit or --force"
    exit 1
    ;;
esac
