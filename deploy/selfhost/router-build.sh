#!/usr/bin/env bash
# Inside the `router-build` one-off container (Valhalla's image, ADR 0067). Builds the road graph
# from the OSM extract the worker already downloaded (read-only here; nothing is fetched) into
# /tiles/<md5>, then points /tiles/current at it. The running router keeps its old files open
# until selfhost/router.sh restarts it; a failed build changes nothing.
set -euo pipefail

CRAWL_CACHE="${CRAWL_CACHE:-/crawl-cache}"
TILES="${TILES:-/tiles}"
THREADS="${ROUTER_BUILD_THREADS:-2}"

log() { printf '%s router-build: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
die() {
  log "error: $*" >&2
  exit 1
}

manifest=""
for m in "$CRAWL_CACHE"/*/extract.json; do
  [ -f "$m" ] && manifest="$m" && break
done
[ -n "$manifest" ] || die "no OSM extract yet: the worker's osm_extract_refresh job downloads it"
read -r md5 file < <(python3 -I -c '
import json, re, sys
m = json.load(open(sys.argv[1], encoding="utf-8"))
if not re.fullmatch(r"[0-9a-f]{32}", m["md5"]) or not re.fullmatch(r"[A-Za-z0-9._-]+", m["file"]):
    sys.exit("extract.json is not what the worker writes")
print(m["md5"], m["file"])
' "$manifest")
pbf="$(dirname "$manifest")/$file"
[ -s "$pbf" ] || die "the extract $file is missing"

if [ "$(readlink "$TILES/current" 2>/dev/null || true)" = "$md5" ] && [ "${1:-}" != --force ]; then
  log "the road graph is of this extract already ($file); --force builds it again"
  exit 0
fi

# Nobody else uses /tiles: what a stopped build left behind goes first.
find "$TILES" -mindepth 1 -maxdepth 1 -type d -name '*.partial' -exec rm -rf {} +
work="$TILES/$md5.partial"
mkdir -p "$work"
config() {
  # $1: where the files will be read from.
  valhalla_build_config \
    --mjolnir-tile-dir "$1/tiles" \
    --mjolnir-tile-extract "$1/tiles.tar" \
    --mjolnir-admin "$1/admin.sqlite" \
    --mjolnir-concurrency "$THREADS" \
    --mjolnir-data-processing-use-admin-db true \
    --httpd-service-listen 'tcp://*:8002'
}
config "$work" >"$work/build.json"
log "building from $file with $THREADS threads"
valhalla_build_admins -c "$work/build.json" "$pbf"
valhalla_build_tiles -c "$work/build.json" "$pbf"
# One file the router maps into memory instead of thousands.
tar -C "$work/tiles" --sort=name -cf "$work/tiles.tar" .
rm -rf "$work/tiles"
config "$TILES/$md5" >"$work/valhalla.json"

rm -rf "${TILES:?}/$md5"
mv "$work" "$TILES/$md5"
chmod -R a+rX "$TILES/$md5"
ln -sfn "$md5" "$TILES/current.new"
mv -T "$TILES/current.new" "$TILES/current"
# The graph before this one stays readable for the running router: its files are open.
find "$TILES" -mindepth 1 -maxdepth 1 -type d ! -name "$md5" -exec rm -rf {} +
log "done: $(du -sh "$TILES/$md5" | cut -f1)"
