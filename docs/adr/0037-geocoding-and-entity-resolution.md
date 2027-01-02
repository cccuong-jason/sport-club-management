# 0037. Geocoding without Google, and venue entity resolution with a measured quality bar

- Status: Accepted
- Date: 2026-12-09
- Amended by: [0098](0098-geocoded-pin-lies-where-the-address-says.md) (query ladder, judging a hit,
  which geocode counts)
- Builds on: [0014](0014-venue-truth-model.md) (observations and facts),
  [0015](0015-venue-data-access.md) (venue data is global), [0017](0017-venue-ingest-and-resolution.md)
  (ingest-time matching, replaced here), [0031](0031-scheduler-ops-and-result-free-fees.md)
  (scheduler), [0034](0034-storage-portability-and-crawl-scale.md) (portable SQL),
  [0035](0035-crawler-vietnam-scope-and-keyless-sources.md) (Vietnam scope, 2025 provinces).

## Context

The goal of this phase is every football venue in Vietnam. Many sources give an address but no
map pin: directory sites, articles, social pages. There is no Google key, so Google Geocoding is
out. Venues without a pin cannot be shown on a map or searched by radius. They also lose the
strongest matching signal, distance.

ADR 0017 matched at ingest with fixed rules: the same name within 150 m, or a shared phone. It
had three problems:
- It never compared two venues that already existed. Two listings of one pitch, created before
  either showed its phone, stayed two venues forever.
- A merge could not be undone.
- Nobody knew how good it was.

Measured on the evaluation set below, the old rules have a precision of 0.87. That means 13 of
every 100 automatic matches glue two different pitches together.

## Decision

### 1. Geocoding: Nominatim behind an interface, under its usage policy

Policy: <https://operations.osmfoundation.org/policies/nominatim/>. Read it before changing
anything in `packages/crawler/src/geocode/` or the `venue_geocode` job.

**Interface and adapters**
- `Geocoder` (`packages/crawler/src/geocode/geocoder.ts`) has one adapter,
  `nominatimGeocoder`. It calls `/search`, jsonv2, with address details, `countrycodes=vn`, at
  most 5 hits.
- `NOMINATIM_URL` selects the instance. The default is the public one. A self-hosted Nominatim
  needs only a URL change. Photon serves the same OSM data and would be a second adapter
  returning the same `GeocodeHit`.
- `fakeGeocoder` and recorded answers serve the tests.

**Usage policy, enforced in code**
- Spacing: `nominatimIntervalMs` gives the public instance 15 s per request. That is the
  policy's "4 per minute for scripts that run at regular intervals". The policy's absolute
  floor is 1 s, and a configuration cannot go below it. Self-hosted instances default to 1 s
  and are configurable.
- One limiter for every worker: the spacing goes through the crawler's shared host limiter
  (`pgHostLimiter`). However many workers run, the public instance sees one request at a time
  at that pace.
- Identification: the User-Agent is the crawler's own (`san-chuan-crawler/0.1`, plus
  `CRAWLER_CONTACT_URL` when set). `NOMINATIM_EMAIL` is optional.
- Caching: every answer, including "nothing found", goes into `geocode_cache` for good, keyed
  by sha256 of provider and query. An address is never sent twice. Neither is a ward query
  shared by many venues.
- No bulk use: one address at a time, in the order venues appear. There are no grid queries
  and no autocomplete. `GEOCODE_MAX_REQUESTS_PER_TICK` defaults to 20 per 5-minute tick, which
  is 4 per minute.
- Attribution: answers keep Nominatim's licence string ("Data © OpenStreetMap contributors,
  ODbL 1.0"). The web app must show OSM attribution wherever a geocoded pin is displayed.
- The job is off unless `GEOCODER=nominatim`.

**Address normalisation before querying** (`normalize.ts`, on top of ADR 0035's `parseAddress`)
- Abbreviated markers: P., Q., TP., TX., H., TT.
- The 2025 merger: a former province maps to the current one, and the current province name
  is what goes into the query.
- House numbers become the first number of the road:
  - ranges, `12-14`;
  - alley numbers, `12/3A`;
  - alley words: ngo, ngach, hem, kiet and `Ng.`;
  - the "so" prefix.
- Numbered wards were abolished in 2025 and are gone from OSM. They are only used together
  with their former district.

**Query ladder**, most precise first, every rung naming the province:
1. The venue name, in its named ward or former district. This rung is accepted only if exactly
   one sports place (leisure=pitch, sports_centre, stadium, ...) answers.
2. House number and road, in the ward.
3. The road, in the ward.
4. The ward.
5. The former district.

An address without a province gets no query: a road name alone matches all over the country.

**Judging a hit** (`geocode.ts`)
- Rejection: a hit in another province is rejected.
- Level: comes from the hit's type for administrative objects. Since the reform, OSM maps
  wards as boundaries of rank 12, the rank districts used to have, and former districts as
  `boundary=historic`. Other hits go by `place_rank`. A rung never yields a finer level than
  it asked for.
- Radius: the bounding box half-diagonal, clamped per level. House is 10-100 m, street
  50-500 m, ward 0.5-5 km.
- Confidence: a base per level, house 0.9, street 0.65, ward 0.35. It is multiplied by
  agreement factors for province, ward and road.

**Storage as observations**
- A geocode is an observation like any other:
  - source `geocoder` (new enum value; prior 0.6);
  - value `{lat, lng, accuracyM, method: 'geocode', level}`;
  - `extractorConfidence` = the confidence;
  - `evidenceHash` = the cache key.
- `isPreciseLocation` (contract) is true only for survey pins within 300 m, or geocodes at
  house or street level within 300 m.
- Only a precise location becomes `venues.location`. A ward-level pin stays a fact with its
  radius.
- In the crawler's area gate a coarse pin decides nothing while an address exists. Without an
  address, the gate's box is widened by the pin's radius.
- Location agreement between sources uses the larger radius.

**The job**: `venue_geocode` runs every 5 minutes. Its targets are live venues that have an
address fact and no precise pin, and that are not yet geocoded or whose address changed.
- A failure retries after 1 h, then 4 h, 16 h, 64 h, and at most every 7 days.
- `no_match` is final until the address changes.
- When the request budget runs out mid-ladder, the venue waits for the next tick. The cache
  keeps what was already asked.

### 2. Entity resolution: blocking, a transparent score, three bands

**Review of what existed**
- The name rules in `config/venue-name-matching.vi.json` are good, and we keep them: generic
  phrases, prefixes, the alias table and number conflicts.
- Distance and phone were hard rules. The ward was never used, and neither were pitch types,
  websites or the source family.

**Blocking** (`blocking.ts`) avoids O(n²). Two venues are compared only when one of these
holds:
- they are in the same or a neighbouring geohash-6 cell (about 1.2 × 0.6 km; coarse pins use
  geohash-5 and are also placed in the fine grid);
- they share a phone (blocks above 30 are skipped as hotlines);
- they share a distinctive name token (blocks above 60 are skipped; precise pins more than
  5 km apart are dropped).

With 20 000 venues spread over Vietnam this gives under 30 candidate pairs per venue (unit test).

**Features** (`features.ts`), all symmetric (property test):
- name similarity: best trigram similarity over aliases, after stop-word and diacritic
  folding;
- containment, exact match, number conflict, generic-only name;
- phone or Zalo equality, or that the phones differ;
- distance, and the effective distance (distance minus both accuracy radii);
- pitch-type overlap;
- ward match, from the address markers;
- shared or differing own website (platform hosts such as facebook.com do not count);
- the same directory listing family.

**Score** (`score.ts`, `MatcherConfig` er-v1): a sum of log-odds contributions, and each
contribution is stored with the pair. Probability = logistic(score).

| term | contribution |
| --- | --- |
| bias | -4 |
| name | 8 × (similarity - 0.35), floor -3 (0 when a shared phone sits within 150 m) |
| exact name / contained | +1 / +1 |
| number conflict ("San A 1" vs "San A 2") | -5 |
| shared phone / both have phones, none shared | +4.5 / -1.5 |
| shared website / different websites | +3 / -1 |
| precise distance ≤30 / 80 / 150 / 400 / 1000 / 3000 / more (m) | +3 / +2 / +1 / 0 / -2 / -4 / -9 |
| coarse pins (effective distance) ≤0 / 1000 / 3000 / more | 0 / -1 / -3 / -6 |
| pitch types disjoint / equal | -1.5 / +0.5 |
| same ward / different ward | +1 / -2 |
| same directory family | -2 |

**Bands**
- Auto-merge at score ≥ 4.
- Review at score ≥ -1.5.
- Distinct below that.

**Vetoes**: a veto keeps a pair out of auto-merge whatever its score. The vetoes are:
- `number_conflict`;
- `far_apart` (precise pins more than 400 m apart);
- `no_identity` (no shared phone, no shared site, and a name similarity under 0.6);
- `generic_name`;
- `cannot_link` (an operator kept the pair apart).

**At ingest** (`matchCandidate`)
- Exactly one auto-merge candidate: `match`.
- A second strong candidate, or a score of 1 or more without auto-merge: `ambiguous`, held
  for review as before.
- Anything lower creates a venue. Lower doubts surface through the dedupe job.

**Dedupe job**: `venue_dedupe` runs nightly at 03:30. It scores all blocked pairs of the live
venues and stores the review and auto-merge pairs.
- Auto-merges are applied best first, one transaction each, at most
  `VENUE_DEDUPE_MAX_AUTO_MERGES` (500) per run.
- A pair whose venues changed meanwhile is deferred.
- A second run over unchanged data writes nothing (integration test).

### 3. Reversible merges

- **The log**: merges and splits are events in the append-only `venue_merge_events`. A split
  undoes exactly one merge (`undoes_event_id`, unique).
- **The projection**: `venues.merged_into_id`, always the root. `foldMergeLog` rebuilds it from
  the log. A property test checks that the fold equals a replay of only the merges that were
  not undone. `rebuildVenueMerges` repairs a corrupted projection.
- **Merging** moves no observations. The canonical venue is recomputed from its own
  observations plus its members'. Merged venues disappear from lists and search, and their
  slug resolves to the canonical venue.
- **Ingest after a merge**: a later observation for a merged venue's reference lands on the
  canonical venue.
- **Splitting** restores the venue, recomputes both venues, marks the pair `kept_separate` (a
  cannot-link) and records a `different` label.
- **Which venue survives**: the one more sources point at, then the one with a precise pin,
  then the older one, then the smaller id.
- **Concurrency**: merges take an advisory transaction lock on the log and re-check that both
  venues are live. Two concurrent dedupe runs merge a pair once (integration test).

### 4. Evaluation set and CI gate

- **The set**: `packages/core/test/fixtures/venue-match-eval.json` holds 735 labelled pairs
  (285 same, 450 different) in 17 categories. It is built by a seeded generator
  (`scripts/build-venue-match-eval.mjs`).
- **The vocabulary**: Vietnamese venue vocabulary, real place names, address forms of both
  administrative eras, phone formats, coarse geocodes and bad pins.
- **Hard negatives**:
  - numbered siblings;
  - chain branches;
  - one owner running two adjacent pitches with one phone;
  - the same name nearby;
  - listings from one directory.
- **Hard positives**: a renamed venue, a listing under the owner's name, and typos.
- **CI**: the unit test prints precision and recall per threshold and per category into the
  job summary. It fails if auto-merge precision drops below 0.98.

Results for er-v1 on this set:

| band | pairs | precision | recall |
| --- | --- | --- | --- |
| auto-merge | 194 | 1.000 | 0.681 |
| review or auto-merge | 382 | - | 0.916 |
| distinct (precision of "different") | 353 | 0.932 | - |

- **What the vetoes buy**: at score ≥ 4 there are 196 pairs with precision 0.990. The vetoes
  remove the 2 false merges.
- **The old rules** reach 231 automatic matches at precision 0.870 and recall 0.705.
- **The caveat**: the set is synthetic and written by the same hands as the matcher. It
  measures the patterns we know of, not the ones we do not. That is why operator decisions
  feed it (section 5).

### 5. Review queue and the feedback loop

These operator routes (operator token, tags `internal`, `venues`) list and decide pairs:
- `GET /internal/venue-matches`: status, band, keyset cursor.
- `POST /internal/venue-matches/{pairId}/merge`: an optional `intoVenueId` and note.
- `POST /internal/venue-matches/{pairId}/keep-separate`.
- `POST /internal/venue-merges/{eventId}/split`.

Refusals are problem+json with these codes:
- `venue_match_decided` (409);
- `venue_match_stale` (409);
- `venue_merge_not_found` (404);
- `venue_merge_already_split` (409);
- `venue_match_invalid_survivor` (400).

Every decision writes a label to the append-only `venue_match_labels`: `same` or `different`,
with the matcher version, score, features, and a snapshot of both venues as the matcher saw
them. `pnpm --filter @scm/core venues:labels` exports labels as evaluation pairs, in the
fixture's format, so real reviewed pairs can join the set.

## Data model

All tables are internal: revoked from `scm_app`, written as `scm_venue_writer`, with forced RLS
and policies per command (migrations 0035 and 0036). Keys are UUIDv7 and kinds are text with
CHECK.

- `venues.merged_into_id`:
  - nullable self-reference, never itself;
  - partial index for members;
  - the merge projection.
- `venue_match_pairs`, one row per unordered pair:
  - `venue_a_id < venue_b_id`, unique;
  - score, probability, band, status (`open`, `merged`, `kept_separate`, `superseded`);
  - features and contributions as jsonb, plus the matcher version;
  - who decided and when (both set if and only if decided);
  - the queue index is (status, band, score desc, id desc), matching its keyset;
  - updatable by the writer, never deleted.
- `venue_merge_events`: append-only (select and insert only):
  - kind (merge or split), from, into, `undoes_event_id` (a unique self-reference, required
    for a split and forbidden for a merge);
  - pair, reason (`auto_merge`, `operator`, `split`), actor, note;
  - the score and matcher version at merge time.
- `venue_match_labels`: append-only:
  - the pair, `same` or `different`, and the source (`operator_merge`,
    `operator_keep_separate`, `operator_split`);
  - actor, note, matcher version, score, features, both entity snapshots.
- `geocode_cache`: insert-only:
  - key: sha256 hex;
  - provider, query (≤ 500 characters), status `found` or `not_found`;
  - hits as jsonb (the reduced `GeocodeHit`, not the raw answer);
  - attribution and fetch time.
- `venue_geocodes`, one row per venue:
  - the address that was geocoded and the status (`geocoded`, `no_match`, `failed`);
  - level, confidence, provider and cache key, all set if and only if geocoded;
  - request and attempt counts;
  - the last error code and next attempt time, both set if and only if failed.
- `job_runs` and `scheduled_jobs`: the job-name CHECKs gain `venue_geocode` and
  `venue_dedupe`.

## Consequences

- Venues without a pin get one, and coarse pins can never pass as exact (contract-level
  `isPreciseLocation`, the area gate, `venues.location`).
- At this policy's pace, one public-instance worker geocodes at most about 5 700 addresses a
  day, and fewer when the ladder needs several rungs. Running the whole country quickly needs
  a self-hosted Nominatim or Photon. That is a URL change (owner action).
- Ingest matches fewer things automatically than before. Phone-only links at 100 m are now
  held for review instead of merged, and numbered siblings become venues of their own. The
  venue-truth fixture district changed accordingly: 31 venues, and the held review is the
  phone-only duplicate.
- Merges and splits cost one recompute of each affected venue. The nightly dedupe at 20 000
  venues scores pairs in memory (under 15 s in the unit test).
- Weights are hand-set and explained per pair. When enough labels exist, refit them on the
  labels and the evaluation set, and keep the 0.98 gate.
