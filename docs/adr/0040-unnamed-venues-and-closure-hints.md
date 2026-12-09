# 0040. Unnamed OSM venues get a generated label; closure hints need two witnesses

- Status: Accepted (owner decisions of 9 Dec 2026; details delegated to Claude where noted)
- Date: 2026-12-10
- Builds on: [0015](0015-venue-truth-model.md) (venue truth, observations, independence),
  [0036](0036-crawl-coverage-change-detection-and-social-registry.md) (change events, coverage),
  [0037](0037-geocoding-and-entity-resolution.md) (entity resolution),
  [0038](0038-dataset-sources-osm-extract-and-common-crawl.md) (OSM extract, item ledger),
  [0034](0034-storage-portability-and-crawl-scale.md) (portable SQL, roles registry)

## Context

The owner wants every football venue in Vietnam. In the 2026-12-07 OSM extract, 1,663 of the
2,064 venues (81%) were dropped as `unnamed`: most pitches in OSM are mapped without a name. A
pitch nobody named is still a pitch people can play on.

Venue truth also had two weak spots for closures:

- **One post flipped a venue.** A single crawled page saying "closed" made the venue
  `possibly_closed` (`reported_closed`), however often the same source repeated itself.
- **Hints were recorded but never used.** The crawler records `closure_hint` and
  `opening_hint` change events (ADR 0036) and `not_seen` item events (ADR 0038), but venue
  truth did not read them.

Owner decisions (9 Dec 2026):

1. Publish unnamed OSM venues with a generated display label (a message key with params,
   e.g. "Football pitch near ..."). A real name from any later source, the owner or players
   always wins. Generated labels are never name evidence for entity resolution. Unnamed venues
   stay `unverified` until another source or a check-in confirms them. Coverage counts them
   separately.
2. Closure hints drive `possibly_closed` only with at least 2 independent witnesses, inside a
   configurable window (60 days), with no newer contradiction. `not_seen` counts half and is
   never enough alone. The decision trail is stored and rebuildable.
3. Keep `osm_extract` with the `dataset_download` reading of Geofabrik's robots.txt (amends
   ADR 0038). Accept the player card's 48 h roster auto-confirm and the 0.4 teammate weight
   (amends ADR 0039).

## Decision

### 1. Generated labels for unnamed venues

**Where the label comes from.** It is built offline from the extract itself, with no network.
The parser's three passes also collect named things around football objects:

- **streets**: named roads people name places by (`primary` to `residential`, `service`,
  `living_street`, `pedestrian`, `unclassified`), kept only as the 2-point segments within
  reach of a football object;
- **landmarks**: stable public places (schools, places of worship, markets, parks,
  stations, ...), nodes or way outlines (their mean point);
- **localities**: `place` nodes from `quarter` down to `hamlet`.

Shops, cafes and other pitches are not anchors.

The label is chosen by priority:

| Priority | Source                                                        | Within  | Key            |
| -------- | ------------------------------------------------------------- | ------- | -------------- |
| 1        | nearest named street                                          | 150 m   | `nearStreet`   |
| 2        | nearest landmark                                              | 300 m   | `nearLandmark` |
| 3        | ward or district from the object's own `addr:*` tags          | -       | `inLocality`   |
| 4        | nearest locality                                              | 3 km    | `inLocality`   |
| 5        | the province (area) name                                      | -       | `inLocality`   |

Distances are from the venue's bounding box. Ties break by name, then by OSM ref, so the
result does not depend on input order (property-tested).

**How it travels.** The candidate carries `nameLabel: { key, params: { place } }` and no
`name` observation. The contract accepts a candidate with a name observation or a label, never
both.

The messages are `VenueName.generated.{nearStreet, nearLandmark, inLocality}` in both
messages files. Clients render them with the `place` param; the label is never stored as text.

**A label is not an observation.**

- It is stored per reference (`venue_sources.name_label`), and as a cache on the venue
  (`venues.name_source = 'generated'`, `venues.name_label`), recomputed with the venue.
- Generated venues have `display_name = ''` (a CHECK enforces it) and slugs like
  `pitch-lotus-street-<hash>`.
- As soon as any observation names the venue (the same OSM reference later, another source,
  a merge with a named venue, the owner, a player report), the recompute switches to
  `name_source = 'observed'` and the label is dropped.

**Entity resolution.**

- An unnamed venue has no names, so name terms add nothing to a pair's score.
- Without a name, a pair at 20 m with a shared phone scores 3.5. That is the review band, not
  automatic merge (4): an operator decides.
- Two unnamed pitches side by side are not merged on position alone.

This is stricter than for named venues, on purpose: a label is not evidence.

**Status.** Nothing about the label changes status. A venue from one OSM reference is
`unverified` until a second independent source or a check-in confirms it.

**Coverage.** `venue_coverage.name_source` and `coverage_stats.generated_names` count generated
names in every cell. The worker report prints `names: X from sources, Y generated labels`.

**Discovery.** `venue_search.name_label` is carried into `VenueSearchItem.nameLabel`. The
place also feeds `name_search`, so searching "lotus street" finds the pitch near it.

**Notifications.** A status change of an unnamed venue uses the message key
`venueUnnamedStatusChanged`, with `labelKey` and `place` as params.

### 2. Closure hints

**Signals.** Per canonical venue (merged members included), the rule reads these signals inside
the window (now − 60 days, now]:

| Signal            | From                                                                     | Role                     |
| ----------------- | ------------------------------------------------------------------------ | ------------------------ |
| `closure_hint`    | `crawl_change_events` of the venue's references                          | hint, weight 1           |
| `not_seen`        | `crawl_item_events` of a dataset that stopped listing one of its references and still does not list it | hint, weight 0.5 |
| `opening_hint`    | `crawl_change_events`                                                    | contradiction            |
| `checkin`         | `player_checkin` observations                                            | contradiction            |
| `confirmed_match` | a played match at the venue with a confirmed result (at its end time)    | contradiction            |
| `verified_open`   | "open" stated by a verifying source (inquiry, owner, operator)           | contradiction            |

**Rule** (`decideClosure`, pure):

1. The newest contradiction voids every hint at or before it. At the same instant, the
   contradiction wins.
2. The remaining hints are grouped into independent witnesses with venue truth's own
   union-find (`groupIndependent`).
   - The source family decides first: each Facebook Page or group, each TikTok account,
     each website host, and each OSM reference is its own family.
   - The evidence hash then joins across families: copies of one text are one witness.
     Social posts carry the sha256 of their folded, whitespace-collapsed text; change events
     store it (`crawl_change_events.evidence_hash`).
3. A witness weighs 1 if it holds a closure hint, else 0.5 (`not_seen` only).
4. Flagged when the weights sum to at least 2 and at least one witness holds a closure hint.
   - So `not_seen` alone never flags, however many.
   - One source repeated N times is one witness.

The rule ignores input order. Property tests cover these invariants:

- one source repeated N times never flags;
- permutations give the same verdict;
- `not_seen` alone never flags;
- a newer contradiction always clears;
- a new independent witness never unflags.

**A crawled "closed" no longer flips status by itself.** `reported_closed` now needs the
closed status to be stated by a verifying source (operator, owner, inquiry). Crawled reports
only reach the status through this rule, where a check-in or an opening can contradict them.

This was necessary: a check-in records a location, not a status. Under the old rule, two
crawled pages could keep a venue closed after players checked in there.

**Decisions.**

- `evaluateVenueClosures` runs in the daily `venue_truth_recompute` job, before the
  recompute (no new job to register).
- It judges every venue with a hint in the window, or flagged now (so flags lapse).
- When a verdict changes a venue's flag, it appends a decision (`possibly_closed` /
  `closure_hints`, or `cleared` / `contradicted` or `lapsed`) with its witnesses and their
  signal ids. The state projection follows, and the venue is recomputed: status reason
  `closure_hints`, and the existing `venue.status_changed` notification.
- One transaction per venue, under an advisory lock on the venue. Concurrent runs append a
  decision once (tested).
- `rebuildVenueClosureState` folds the log back into the projection.
- Operators read the trail with `GET /internal/venues/{venueId}/closure-decisions`
  (operator token, newest first, cursor paging).

Config lives in `VenueTruthConfig.closure`: `windowDays` 60, `minWitnessWeight` 2,
`notSeenWeight` 0.5, `ruleVersion` `closure-v1`. The rule version is stored on every decision.

## Data model

Migrations 0041 (generated) and 0042 (roles, RLS, grants), forward-only and additive.

- `venues`
  - `name_source` text not null default `observed`, CHECK in (`observed`, `generated`).
  - `name_label` jsonb, set exactly when `generated`.
  - A generated venue has `display_name = ''` (CHECK).
- `venue_sources.name_label` jsonb: the label the reference last carried.
- `crawl_change_events.evidence_hash` text: null or 64 lowercase hex (CHECK). Partial index on
  `observed_at` for `closure_hint` / `opening_hint`, the rule's window scan.
- `crawl_item_events`: partial index on `version` where `event = 'not_seen'`, the rule's window
  scan.
- `venue_coverage.name_source` (CHECK).
- `coverage_stats.generated_names` int: 0..venues (CHECK).
- `venue_search.name_label` jsonb (discovery read model, rebuildable).
- `venue_closure_decisions` (append-only log):
  - Columns: `id` UUIDv7, `venue_id` FK, `outcome` and `reason` (text + CHECK, consistent
    pairs only), `witness_weight` >= 0, `witnesses` jsonb array, `contradiction` jsonb (set
    exactly when `contradicted`), `window_days` 1..3650, `rule_version`, `decided_at`,
    `created_at`.
  - Index `(venue_id, id)` for the trail.
  - `scm_venue_writer` has SELECT and INSERT only.
- `venue_closure_state` (projection):
  - Columns: `venue_id` PK, `possibly_closed`, `since` (set exactly when flagged, CHECK),
    `last_decision_id` FK, `updated_at`.
  - `scm_venue_writer` has SELECT, INSERT and UPDATE, no DELETE.
- Roles and RLS on the two new tables:
  - `scm_ops_reader` reads both.
  - `scm_app` gets nothing: an explicit REVOKE, because 0001's default grants would
    otherwise apply.
  - RLS is enabled and forced, with one policy per role and command.
- New read access for `scm_venue_writer`:
  - Tables: SELECT on `crawl_change_events`, `crawl_item_events` and `crawl_source_items`.
  - Column-level SELECT only: `crawl_sources (id, candidate_source)`,
    `match_posts (id, venue_id, ends_at)` and `match_results (match_id, outcome, confirmed_at)`.
  - Each comes with a read policy.

## Consequences

- Real run, the whole country from the 2026-12-07 extract (dry run, in-memory database):
  - Extract `vietnam-261208.osm.pbf`: 2,065 venues from 2,965 pitches.
  - Named and labelled: 401 named (as before) and 1,664 with a generated label, previously
    dropped as `unnamed`.
  - Labels: 1,365 near a street, 171 near a landmark, 128 in a ward, locality or province.
  - Emitted: 2,054 candidates (100% of in-area venues; 10 outside Vietnam, 1 outside its area).
  - Merges in the in-memory database: 2,050 created, 3 matched to an existing venue, 1 held
    for review. Every candidate there is from OSM, so these are OSM objects seen again from a
    neighbouring province's box. No other source took part: 0 generated venues merged with
    another source's venue in this run.
  - 11 min 34 s wall clock including the download of the new extract; peak RSS 2.2 GB.
- Unnamed venues show up on maps and in search with a label in the reader's language. Clients
  must render `nameLabel` when `name` is empty: the API contract says so on `VenueSummary`,
  `VenueDetail`, `VenueSearchItem` and the notification params.
- Generated venues merge with other sources' venues only through operator review: the matcher
  holds even a shared-phone pair at 20 m. A dry run on an empty database has no other sources,
  so no merge happens there. In production, the venue match queue will show the pairs.
- A venue no longer goes `possibly_closed` from one crawled post. It takes two independent
  witnesses inside 60 days, or a verifying source. Every flag has a stored reason (which
  events), and a check-in, an opening post or a confirmed match clears it.
- The district fixture's closure case now has a Zalo inquiry confirming the post. The post
  alone is a hint.

## Owner actions and open questions

- Nothing to provision: the rule runs inside the existing daily job.
- **Open:** inquiry and claim SMS templates and the operator queues use `display_name`, which is
  empty for an unnamed venue. Few unnamed venues have a phone today. Should the inquiry agent
  skip unnamed venues, or name them by their label in the message?
- **Open:** a venue whose only source is OSM and that disappears from the extract cannot be
  flagged by `not_seen` alone (by design: half weight and a closure hint required). If you want
  "gone from OSM" to show at all, a weaker status such as "unconfirmed" would be a new decision.
- **Open:** two OSM references of one venue that both vanish are two half witnesses (1.0), still
  short of 2 without a closure hint.
- **Open:** the label is in the reader's language but the place name is as mapped in OSM
  (usually Vietnamese). Transliteration for English readers is not attempted.
