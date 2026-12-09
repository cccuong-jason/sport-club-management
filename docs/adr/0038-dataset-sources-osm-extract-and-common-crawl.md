# 0038. Dataset sources: OSM from Geofabrik's extract, discovery from Common Crawl

- Status: Accepted; amended by [0040](0040-unnamed-venues-and-closure-hints.md) (2026-12-10)
- Date: 2026-12-09
- Builds on: [0035](0035-crawler-vietnam-scope-and-keyless-sources.md) (registry, cells,
  frontier, gates), [0031](0031-scheduler-ops-and-result-free-fees.md) (scheduler),
  [0034](0034-storage-portability-and-crawl-scale.md) (portable SQL, append-only logs),
  [0020](0020-crawl-sources-and-terms.md) (sources and terms),
  [0036](0036-crawl-coverage-change-detection-and-social-registry.md) (coverage, change
  detection: extract area documents and archived pages go through it like any document).

## Context

The goal of this phase is every football venue in Vietnam. There is no Google Places key and no
Anthropic key. From our host, the public Overpass instances refuse us (HTTP 406), DuckDuckGo
mostly answers with a challenge, and `index.commoncrawl.org` refuses the TCP connection. Two
large datasets are still within reach:

- **OpenStreetMap as a file.** Geofabrik publishes a daily Vietnam extract
  (`asia/vietnam-latest.osm.pbf`, 335 MB on 2026-12-07; the `-latest` name redirects to the
  dated file, `vietnam-261207.osm.pbf`), with an md5 next to it and the replication state in
  `updates/state.txt`. ODbL 1.0, "© OpenStreetMap contributors".
- **Common Crawl.** Its archive and URL index live as files on `data.commoncrawl.org`, which
  answers us. Its robots.txt disallows crawling the bucket but says "of course you are welcome to
  download our data via https". The terms of use and FAQ ask for no parallel hammering, sleeps
  between calls and a real User-Agent. When S3 is under pressure CloudFront answers
  "503 Slow Down" to everyone; their status page asks for retries no more than once per second.

## Decision

### 1. `robotsPolicy: dataset_download`

A third registry robots policy, next to `respect` and `own_service`. It means the provider's
usage policy for downloading its published dataset governs, not robots.txt. Both robots.txt
files are written for crawlers: Geofabrik's disallows `*.osm.pbf`, `*.md5` and `state.txt` for
every agent while its download pages ask people to fetch exactly these files (the dated file, at
most daily), and Common Crawl's allows downloads explicitly. We download one published file,
check one checksum, and read index and archive records by byte range, all at the provider's
stated pace and with our own User-Agent. Live sites keep `respect`. This reading of Geofabrik's
robots.txt is an owner question below.

### 2. Source `osm_extract`

- **Download.** `extractProvider` (`packages/crawler/src/osm-extract/extract.ts`) keeps a manifest
  in `CRAWL_CACHE_DIR/osm_extract/`. It asks for the published md5 at most every 20 hours. The
  same md5 as the cached file means no download. Otherwise it streams the file (md5 and sha256
  while streaming), checks the md5 (re-reads the published md5 once if the file was replaced
  meanwhile, else `checksum_mismatch`), renames it to the dated file name and deletes the old
  one. One process per cache directory (lock file; another process gets the retryable
  `extract_busy`); calls inside one process share one prepare.
- **Parse.** `@osmix/pbf` 0.0.10 (MIT) reads blocks; `parse.ts` does three streaming passes:
  matched nodes, ways and multipolygon relations; then the coordinates of their nodes; then the
  nodes of member ways. It stops a pass early when the file is sorted (`Sort.Type_then_ID`). Peak
  RSS 409 MB and 29 s for Vietnam. The result is cached as `venues-<md5>.json` (770 KB), so the
  province runs of the week read JSON, not the PBF.
- **What counts.** `leisure=pitch` with `sport` soccer, futsal or football; a pitch without a
  sport tag whose name says football (folded phrases in `config/keywords.vi.json`, never one that
  names another sport); `leisure=sports_centre` with a football sport, a football name, or a
  football pitch inside. Ways and relations become an area-weighted centroid with a bounding box
  and an area in m².
- **Clustering** (`cluster.ts`). A pitch inside the smallest sports centre containing it (box plus
  10 m) belongs to that centre. Other pitches and point centres join by union-find: the same
  folded name within 30 m, an unnamed item attaches to the nearest named one within 30 m, and
  unnamed items join each other. A venue is named after the centre, else its most frequent pitch
  name, else the `operator` tag. Pitch type is 5/7/11 from `sport=futsal` or the mapped area.
- **Areas.** Province and city areas partition the venues exclusively (deepest inside a province
  box, else the nearest within 30 km); district areas use their polygon or box. The 34 province
  runs of one extract cover every venue exactly once.
- **Candidates.** A named venue becomes a candidate (`source: osm`, `sourceRef` the OSM id of the
  centre or lowest member): name, location (accuracy from the geometry), address, phones,
  website, hours, surface, lights, pitch count and types, `closed` when every part is disused.
  Observations are dated by the extract's replication time, not the object's last edit (an
  object nobody touched for years is still there). Unnamed venues are counted (`unnamed`), not
  emitted: nobody can book "a pitch".
- **Attribution.** Every area document stores the licence (`ODbL-1.0`), the attribution line,
  the licence URL and the extract's URL, md5 and version, next to the venues it was mapped from.
  Raw documents stay private (ADR 0034); a public venue page that shows OSM-derived facts must
  show "© OpenStreetMap contributors" (owner action below).
- **Not seen, never deleted.** Each run lists its area's venue refs and reconciles them with the
  previous list (section Data model). A ref that disappeared becomes a `not_seen` event and is
  counted as `not_seen` in the run. Nothing is deleted. Venue truth keeps decaying facts that
  stop being observed (ADR 0035), so a vanished venue fades without any extra signal; whether
  venue truth should read `not_seen` directly is an open question. A run on an older extract than
  the last one is refused (`extract_outdated`). Dry runs compute the diff and write nothing.
- **Schedule.** Job `osm_extract_refresh`, Mondays 02:30 Asia/Ho_Chi_Minh: prepare the extract,
  then start one `osm_extract` run per province and city. Off without `CRAWL_CACHE_DIR`.
- The Overpass source stays for instances that accept us; both write `source: osm` candidates
  with the same `sourceRef`, so ingest merges them.

### 3. Source `commoncrawl`

- **Index.** Two backends behind one interface (`commoncrawl/index-backends.ts`):
  - `zipnum` (default): the index files on `data.commoncrawl.org`. `cluster.idx` (about 100 MB
    per crawl, one line per block of about 3 000 captures sorted by SURT key) is downloaded once
    per crawl as a whole file, which is what their status page says succeeds under
    backpressure. The blocks of a target's key range are then read by byte range and gunzipped
    here. The `.vn` range of CC-MAIN-2026-47 is 4 447 blocks (1.29 GB compressed).
  - `cdx_api`: the CDX server's `showNumPages` and `page` queries, for hosts that can reach it.
- **Targets.** First the known directory hosts in the newest `hostCrawls` crawls (1 by default:
  each older crawl costs another `cluster.idx` download; a few blocks per host),
  then every `.vn` capture of the newest crawl. Captures are kept when the status is 200, the
  MIME type is HTML and the URL path has a compound venue phrase (`san-bong`, `san-co-nhan-tao`,
  `cho-thue-san`, `dat-san-bong`, `san-futsal`...). Single words are not enough: without accents
  `dat-san` is also "floor-standing" and `san-banh` "specialty cakes", and a first real run
  filled up with bathtubs and cake shops. Whole slug words exclude other sports, product, tag
  and contractor pages (`san-pham`, `tag`, `luoi`, `thi-cong`, `bao-gia`...), and host patterns
  exclude newspapers (`bao*.vn`). A keyword in the host name counts for
  the home page only (on `datsan247.com` every page would match). Hosts that block AI crawlers
  on the live site (`sanbong.vn`, `datsan.vn`, `sannhanh.vn`, `bongdafutsal.com`) and sites
  about pitches that are not venues (a turf contractor, a booking-software vendor) are never
  used, and every capture goes through the registry's router for live URLs: one it would not
  fetch live (a blocked host, a directory site's path outside the row's `allowedPaths`) is not
  read from the archive either (`cc_blocked_host`, `cc_outside_allowed_paths`).
- **Pace.** One request at a time per host, 1 s apart (the row's `rateLimitMs`). A 503 or 429 is
  retried with a growing pause (2 s up to 30 s, 4 retries; `cluster.idx` up to 20). When Common
  Crawl stays busy the scan stops and keeps its cursor (`cc_index_busy`).
- **Resumable scans.** A scan's cursor and kept captures are stored in the cache directory per
  crawl and target, saved after every block. A run reads at most `indexPagesPerRun` (120) blocks
  and then works with everything scanned so far, so the full `.vn` scan spreads over about 40
  runs and no run waits for it. One process advances scans at a time (lock file); another reads
  what is there.
- **Per area.** From the kept captures, a run takes the newest capture per canonical URL; URLs
  that name the area (slug or alias, e.g. `hcm`, `sai-gon`, `hanoi`) first, then URLs that name no
  area (for a district, also URLs naming only its province); URLs naming only another area are
  `cc_other_area`. Caps: 25 per host, 300 per run.
- **Fetch.** A capture is a ref (`cc|offset|length|timestamp|file|url`), read by byte range from
  `data.commoncrawl.org` and cached on disk (next area's run does not ask again). The WARC record
  must be a 200 HTML response; scripts are removed (JSON-LD kept). The document's `sourceRef` and
  URL are the live URL and its date is the capture's, so the same page fetched live later is
  the same source reference and newer.
- **Extraction.** A page of a directory site goes to that site's parser; any other page goes
  through the rules extractor and the Vietnam and area gates like a live web page.
- **Live re-fetch.** A capture that yields a candidate offers its live URL to `crawl_frontier`
  (`web_page`, priority 55), which fetches it fresh under robots.txt, de-duplicated by
  canonical URL across runs.

### 4. Worker

`CRAWL_CACHE_DIR` (a persistent volume, about 1 GB) turns both sources and the refresh job on.
The crawl CLI takes several areas (`--area ha-noi,da-nang` or `--area provinces`).

## Data model

Two tables next to the crawl registry (`crawl-registry-schema.ts`, migrations 0037-0038), global
crawler data like the rest of it: only `scm_crawler` may touch them, `scm_app` gets nothing, RLS
enabled and forced.

- `crawl_item_events` (append-only log): `id` UUIDv7, `source_id` (FK `crawl_sources`),
  `area_id`, `item_ref` (1-200 chars), `event` text CHECK in (`first_seen`, `not_seen`,
  `seen_again`), `version` timestamptz (the dataset's version), `run_id` (a token, not a
  reference: dry-run and old runs may be gone), `created_at`. `scm_crawler` has SELECT and
  INSERT only. No index beyond the primary key: it is read per (source, area) by operators only,
  and the projection answers the hot question.
- `crawl_source_items` (projection): primary key (`source_id`, `area_id`, `item_ref`) — every
  reconcile reads and writes one (source, area), the key's prefix; `status` CHECK in
  (`present`, `not_seen`), `not_seen_since` set exactly when `not_seen` (CHECK), `version`,
  `first_seen_at`, `last_seen_at`, `last_run_id`, `updated_at`. `scm_crawler` has SELECT, INSERT
  and UPDATE, no DELETE.
- `reconcileCrawlItems` runs in one transaction under a transaction-scoped advisory lock on
  (source, area): two runs of the same area are serialised and the second sees the first's
  result. An older `version` than the stored maximum changes nothing (`stale`). Writes are
  batched by 500.
- CHECK updates: `crawl_sources.adapter` adds `osm_extract` and `commoncrawl`,
  `crawl_sources.robots_policy` adds `dataset_download`, `scheduled_jobs.job` and `job_runs.job`
  add `osm_extract_refresh`. All forward-only and additive.

## Consequences

- The country is covered from OSM without Overpass: 2 064 venues (2 963 football pitches, 891
  sports centres) in the 2026-12-07 extract, 401 of them named and emitted as candidates.
  1 663 venues are unnamed pitches in OSM; they stay counted, not emitted. *Amended by ADR
  0040: they are now emitted with a generated label ("Football pitch near ...").*
- Web discovery no longer depends on a search engine that challenges us: Common Crawl's archive
  gives candidate pages for the whole `.vn` space at the cost of a slow, resumable index scan.
- The worker needs a persistent cache directory. Without it both sources answer
  `source_not_configured` and nothing else changes.
- Archived pages can be old (a crawl is a month's snapshot; host targets can reach older crawls).
  Their observations are dated by capture, and venue truth weighs recent facts more.
- `@osmix/pbf` is young (0.0.x). It is pinned exactly, isolated behind `parse.ts`, and covered by
  tests that build PBF files with its own writer.

## Owner actions and open questions

- **Decided (owner, 9 Dec 2026): keep `osm_extract` with the `dataset_download` reading** of
  Geofabrik's robots.txt (it disallows the extract and its md5 for all agents, while
  Geofabrik's download pages invite exactly these downloads) and of Common Crawl's. No change.
- **Provision `CRAWL_CACHE_DIR`** on the worker host (persistent, about 1 GB; the extract is
  replaced, not accumulated).
- **Attribution on public pages:** venue pages that show facts from `source: osm` must show
  "© OpenStreetMap contributors" with a link to the ODbL. This is UI work for a later task.
- Decided (ADR 0040): venue truth reads `not_seen` events as half-weight closure witnesses,
  never enough on their own.
- Decided (ADR 0040): unnamed OSM venues are emitted with a generated label built from the
  extract (nearest named street, landmark, ward or locality).
