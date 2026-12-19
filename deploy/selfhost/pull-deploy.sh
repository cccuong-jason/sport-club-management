#!/usr/bin/env bash
# Pull-based deploy for a self-hosted machine (ADR 0049). The scm-deploy timer (systemd --user)
# runs it every 5 minutes. Nothing reaches in and no GitHub runner is involved: it asks GitHub's
# public API for the Images workflow runs of pushes to main. While the run of the newest push is
# queued or in progress (a re-run included), it waits. Otherwise it takes the newest push whose
# run succeeded (so its images are in GHCR), and deploys it only when it is newer than the
# deployed commit (last line of .deploy/history): GitHub's compare API must call it "ahead";
# "behind" and "identical" skip, "diverged" (a force-push) needs --force. Then it downloads the
# deploy files at that commit (selfhost/files.txt) and runs ./deploy.sh sha-<commit>. When
# deploy.sh fails (and rolls back), the previous deploy files are put back, and after a rollback
# the previous tag is started again with them (docker compose up), so containers match files.
#
#   selfhost/pull-deploy.sh            check once; deploy when there is something new
#   selfhost/pull-deploy.sh --dry-run  print the decision, change nothing
#   selfhost/pull-deploy.sh --force    ignore the back-off and deploy the newest good commit even
#                                      if it already runs (files and deploy.sh again), its deploy
#                                      failed before or it diverged; never an older commit
#
# A commit whose deploy failed (deploy.sh rolled back, exit 1) is not tried again until a newer
# commit or --force; one interrupted by a crash or power loss is tried again. Missing
# configuration (exit 2), a failed pull (exit 3), another deploy (exit 4), API and download
# errors back off: 5 min doubling to 1 h, or until GitHub's rate limit resets. Conditional
# requests (ETag) and a cached comparison keep it far below the anonymous limit.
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
      sed -n '2,/^set -e/{/^#/p}' "$0"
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
RUNS_FILE="$STATE_DIR/pull-runs"
COMPARE_FILE="$STATE_DIR/pull-compare"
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

# GET $1 from the API into $TMP/body and $TMP/headers; prints the HTTP status. $2: an ETag.
api_get() {
  local args=(-sS --max-time 30 -o "$TMP/body" -D "$TMP/headers" -w '%{http_code}' -A "$UA"
    -H 'Accept: application/vnd.github+json' -H 'X-GitHub-Api-Version: 2022-11-28')
  if [ -n "${2:-}" ]; then args+=(-H "If-None-Match: $2"); fi
  curl "${args[@]}" "$1" 2>"$TMP/curl-error"
}

# A request that did not answer: back off, until the rate limit resets when that is the cause.
api_failed() {
  local code="$1" reset retry
  case "$code" in
    403 | 429)
      reset="$(header x-ratelimit-reset)"
      retry="$(header retry-after)"
      if [[ "$retry" =~ ^[0-9]+$ ]]; then reset=$(($(now) + retry)); fi
      log "GitHub API refused ($code; rate limit or abuse protection)"
      backoff "${reset:-0}"
      ;;
    *)
      log "GitHub API error ($code): $(head -c 200 "$TMP/curl-error" | tr -d '\n')"
      backoff
      ;;
  esac
}

# What the Images runs of pushes to main say, as one line: "wait <sha> <status>" while the run
# of the newest push has not finished (a re-run included), "deploy <sha>" for the newest push
# whose run succeeded, or "none".
runs_decision() {
  local url code etag=""
  url="$API/repos/$REPO/actions/workflows/$WORKFLOW/runs?branch=$BRANCH&event=push&per_page=20"
  if [ -s "$ETAG_FILE" ] && [ -s "$RUNS_FILE" ]; then etag="$(cat "$ETAG_FILE")"; fi
  code="$(api_get "$url" "$etag")" || code=000
  case "$code" in
    200)
      if ! jq -r --arg b "$BRANCH" '
          [.workflow_runs[] | select(.head_branch == $b and .event == "push")] as $runs
          | if ($runs | length) == 0 then "none"
            elif $runs[0].status != "completed" then "wait \($runs[0].head_sha) \($runs[0].status)"
            else ([$runs[] | select(.conclusion == "success")][0]) as $good
              | if $good == null then "none" else "deploy \($good.head_sha)" end
            end' "$TMP/body" >"$TMP/runs" 2>/dev/null || ! [ -s "$TMP/runs" ]; then
        log "GitHub answered 200 with a body that is not a run list"
        backoff
        return 1
      fi
      etag="$(header etag)"
      if [ -n "$etag" ]; then echo "$etag" >"$ETAG_FILE"; else rm -f "$ETAG_FILE"; fi
      head -n 1 "$TMP/runs" >"$RUNS_FILE"
      ;;
    304) ;;
    *)
      api_failed "$code"
      return 1
      ;;
  esac
  rm -f "$BACKOFF_FILE"
  cat "$RUNS_FILE"
}

# How commit $2 relates to the deployed commit $1 by GitHub's compare API: "ahead", "behind",
# "identical", "diverged" or "unknown" (GitHub does not know one of them), then "new" or
# "cached". A known answer is cached: it never changes for the same two commits.
compare() {
  local base="$1" head="$2" code status cb="" ch="" cs=""
  if [ -s "$COMPARE_FILE" ]; then read -r cb ch cs <"$COMPARE_FILE" || true; fi
  if [ "$cb" = "$base" ] && [ "$ch" = "$head" ] && [ -n "$cs" ]; then
    echo "$cs cached"
    return 0
  fi
  code="$(api_get "$API/repos/$REPO/compare/$base...$head?per_page=1")" || code=000
  case "$code" in
    200) status="$(jq -r '.status' "$TMP/body" 2>/dev/null || true)" ;;
    404) status=unknown ;;
    *)
      api_failed "$code"
      return 1
      ;;
  esac
  case "$status" in
    ahead | behind | identical | diverged) echo "$base $head $status" >"$COMPARE_FILE" ;;
    unknown) ;;
    *)
      log "GitHub answered 200 with a body that is not a comparison"
      backoff
      return 1
      ;;
  esac
  echo "$status new"
}

valid_repo_path() { [[ "$1" =~ ^deploy/[A-Za-z0-9._/-]+$ && "$1" != *..* ]]; }
valid_dest() { [[ "$1" =~ ^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)?$ && "$1" != *..* ]]; }

PREV_DIR="$TMP/prev"
PREV_LIST="$TMP/prev.list"

# Puts back the deploy files sync_files replaced (each atomically) and removes the ones it added.
restore_files() {
  local what dest
  [ -s "$PREV_LIST" ] || return 0
  while read -r what dest; do
    case "$what" in
      keep) cp -p "$PREV_DIR/$dest" "$dest.new" && mv -f "$dest.new" "$dest" ;;
      drop) rm -f "$dest" ;;
    esac
  done <"$PREV_LIST"
  log "put the previous deploy files back"
}

# After a failed deploy: deploy.sh rolled back to tag $1 with the new deploy files. Starts it
# again with the restored ones, so the running containers match the files on disk. No
# migrations, and the startup check is off as in deploy.sh's rollback (the newer migrations ran).
restart_previous() {
  local tag="$1" services list
  services="${SCM_SERVICES:-$(dotenv_get SCM_SERVICES)}"
  services="${services:-api worker caddy}"
  read -r -a list <<<"$services"
  exec 9>"$STATE_DIR/deploy.lock"
  if ! flock -n 9; then
    log "error: another deploy is running; $tag was not started again with the restored files"
    exec 9>&-
    return 0
  fi
  log "starting $tag again with the restored deploy files"
  if SCM_IMAGE_TAG="$tag" SCM_DB_STARTUP_CHECK=false docker compose up -d --remove-orphans "${list[@]}"; then
    log "$tag runs with the restored deploy files"
  else
    log "error: docker compose up of $tag with the restored deploy files failed; investigate now"
  fi
  exec 9>&-
}

# Downloads the deploy files at commit $1 and replaces the local copies (each atomically),
# keeping copies of the ones it replaces for restore_files.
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
  rm -rf "$PREV_DIR" "$PREV_LIST"
  while read -r src dest mode; do
    case "$src" in '' | '#'*) continue ;; esac
    if [ -f "$dest" ]; then
      mkdir -p "$PREV_DIR/$(dirname "$dest")"
      cp -p "$dest" "$PREV_DIR/$dest" || return 1
      echo "keep $dest" >>"$PREV_LIST"
    else
      echo "drop $dest" >>"$PREV_LIST"
    fi
  done <"$dir/files.txt"
  while read -r src dest mode; do
    case "$src" in '' | '#'*) continue ;; esac
    if ! { mkdir -p "$(dirname "$dest")" && install -m "$mode" "$dir/$dest" "$dest.new" &&
      mv -f "$dest.new" "$dest"; }; then
      restore_files
      return 1
    fi
  done <"$dir/files.txt"
}

decision="$(runs_decision)" || exit 0
read -r kind sha run_status <<<"$decision"
if [ "$kind" = none ]; then
  log "no successful $WORKFLOW run on $BRANCH yet"
  exit 0
fi
if ! [[ "$kind" =~ ^(wait|deploy)$ && "$sha" =~ ^[0-9a-f]{40}$ ]]; then
  log "error: unexpected commit id from the API"
  backoff
  exit 0
fi
if [ "$kind" = wait ]; then
  [[ "$run_status" =~ ^[a-z_]+$ ]] || run_status=unfinished
  log "the $WORKFLOW run of the newest commit $sha is $run_status; waiting for it to finish"
  exit 0
fi

tag="sha-$sha"
current="$(tail -n 1 "$STATE_DIR/history" 2>/dev/null || true)"
attempted="$(cat "$ATTEMPTED_FILE" 2>/dev/null || true)"

if [ "$tag" = "$current" ] && [ "$FORCE" = 0 ]; then
  echo "$sha" >"$ATTEMPTED_FILE"
  [ "$DRY_RUN" = 1 ] && log "up to date ($tag)"
  exit 0
fi
if [ "$sha" = "$attempted" ] && [ "$FORCE" = 0 ]; then
  [ "$DRY_RUN" = 1 ] && log "skipping $tag: its deploy failed or was rolled back; a newer commit or --force deploys again"
  exit 0
fi

# Never an older commit than the one that runs. A tag that is not sha-<commit> (deployed by
# hand) cannot be compared; the newest good commit replaces it, as before.
if [ "$tag" != "$current" ] && [[ "$current" =~ ^sha-([0-9a-f]{40})$ ]]; then
  out="$(compare "${BASH_REMATCH[1]}" "$sha")" || exit 0
  read -r relation fresh <<<"$out"
  # Logged once per pair of commits (the timer would repeat it every 5 minutes), always on --dry-run.
  note() { if [ "$fresh" = new ] || [ "$DRY_RUN" = 1 ]; then log "$*"; fi; }
  case "$relation" in
    ahead) ;;
    behind | identical)
      note "not deploying $tag: GitHub compares it as $relation the deployed $current, never deploying an older commit"
      exit 0
      ;;
    *)
      if [ "$FORCE" = 0 ]; then
        note "not deploying $tag: GitHub compares it as $relation with the deployed $current (force-push?); --force deploys it"
        exit 0
      fi
      log "$tag is $relation with the deployed $current; deploying it because of --force"
      ;;
  esac
fi

if [ "$DRY_RUN" = 1 ]; then
  log "would deploy $tag (current: ${current:-none})"
  exit 0
fi

if [ "$tag" = "$current" ]; then
  log "deploying $tag again (--force): its deploy files and deploy.sh"
else
  log "new commit on $BRANCH: deploying $tag (current: ${current:-none})"
fi
if ! sync_files "$sha"; then
  log "could not download the deploy files at $sha"
  backoff
  exit 0
fi
echo "$sha" >"$INFLIGHT_FILE"
rc=0
"$DEPLOY_CMD" "$tag" || rc=$?
rm -f "$INFLIGHT_FILE"
# The deploy directory keeps the files of what runs: on failure, those of the previous deploy.
[ "$rc" = 0 ] || restore_files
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
    # deploy.sh rolled back to the previous tag (it is still the last line of the history).
    if [ -n "$current" ] && [ "$current" != "$tag" ] && [ -s "$PREV_LIST" ]; then
      restart_previous "$current"
    fi
    exit 1
    ;;
esac
