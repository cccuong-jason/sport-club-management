# 0036. Crawl coverage, change detection on re-crawls, and social targets in the registry

- Status: Accepted, amended by [0046](0046-ward-gazetteer-jsonb-decoding-and-one-pin-rule.md)
  (pins placed with the extract's `provinceOf`, not the smallest box)
- Date: 2026-12-09
- Builds on: [0035](0035-crawler-vietnam-scope-and-keyless-sources.md) (registry, cells,
  frontier), [0033](0033-social-sources-headless-browser.md) (social sources),
  [0014](0014-venue-truth-model.md) (independent sources),
  [0034](0034-storage-portability-and-crawl-scale.md) (portable SQL, scale),
  [0031](0031-scheduler-ops-and-result-free-fees.md) (scheduler).

## Context

The owner's phase is "crawl every football venue in Vietnam". With the registry, cells and
frontier of ADR 0035 the crawler can work through the country, but nobody can see how far it
has got: how many venues each province has, how many have a price or a phone, which sources
find venues nobody else finds, and which overlap. Re-crawls read a page again on a fixed
interval whether it changes every week or never, and a new price on a page was silently
merged into the truth without anyone noticing that it changed.

Two leftovers from ADR 0033: every Facebook group counted as the same source when venue truth
decided how many independent sources support a fact (the family was the host, so one post in
group A and one in group B were "facebook.com" twice), and social targets lived in a file the
operator cannot switch per target.

## Decision

### 1. Coverage report: a projection refreshed by a job

- `venue_coverage` holds one row per venue: its province, what it has (price, phone, Zalo,
  opening hours, photos, a pin and the pin's precision), its status and its number of sources.
  `venue_coverage_sources` says which sources know the venue and what each gave.
- **Province**: core has no gazetteer, so the worker injects a `CoverageClassifier`. The
  address is parsed with the crawler's address parser (former provinces map to the 34 current
  ones); without a usable address the pin decides (smallest province box containing it). The
  basis (`address` / `location` / `none`) is stored, so a report shows how much is placed by
  the weaker pin. Venues nothing places count as province `unknown`. Geocoding (worker O) can
  replace the classifier without a schema change.
- **Source label**: a directory venue is labelled with its registry id (by the host of its
  reference: `thegioithethao`, `toplist`...), every other source with its kind (`osm`,
  `web_page`, `facebook_page`...). Sources outside the crawler (`owner`, `operator_inquiry`)
  appear as themselves.
- **Pin precision** from the stated accuracy: `precise` <= 100 m, `approximate` <= 1 km,
  `coarse` beyond, `unknown` when no accuracy is stated (OSM and directories), `none` without
  a pin.
- **Aggregates**: `coverage_stats` per (province, source label) with `'*'` for "all", built
  with `GROUP BY GROUPING SETS`, so the nationwide totals, per province, per source and per
  province and source are one table. `coverage_overlap` counts venues two sources share, per
  province and nationwide (pairs ordered with `collate "C"` in the query and the CHECK, the
  same order as JavaScript's). `unique_venues` is "only this source knows it".
- **Refresh**: the `crawl_coverage_refresh` job (daily 05:30 local, after the venue truth
  recompute; also `coverage --refresh`) walks venues in keyset batches of 500, computes each
  row from `venue_facts`, `venue_sources` and the observations' hosts, and writes only rows
  whose hash changed. It then rebuilds the two aggregate tables in one transaction. A lost
  lease stops between batches; the aggregates are still rebuilt from what is stored, so they
  never disagree with the rows.
- **Merged venues** (amended for ADR 0037): only canonical venues (`merged_into_id` null) get
  a row. A member's references and observations count for its canonical venue, so a merged
  venue is counted once, with every source that knows any of its members. Rows of venues
  merged since the last refresh are deleted in the aggregate transaction (their source rows
  by cascade), so even a stopped refresh reports canonical venues only. A canonical venue's
  sorted member ids are part of its row hash, so a merge or a split rewrites its row even
  when its facts and sources did not change; the venue a split restores gets a new row. A
  property test checks, over random merges and splits, that the totals equal the canonical
  venue count and each source counts the canonical venues it knows.
- **Reads** never scan venues: a report is at most (provinces + sources + 1) stats rows plus
  the overlap pairs, by primary key. `GET /internal/crawl/coverage[?province=id]` (operator)
  and `pnpm --filter @scm/worker coverage [--province id] [--refresh] [--json]` print the same
  report. `crawl --dry-run --coverage` prints it for the in-memory database of a dry run.
- The pure `aggregateCoverage()` in `@scm/core/domain` is the reference implementation; a
  property test checks the SQL against it on random projections.

### 2. Change detection on re-crawls

- `crawl_ref_state` keeps, per source reference (a directory page, an OSM node, a post), the
  last tracked state: sets of price slots, opening hours, phones and Zalo numbers (canonical
  JSON, sorted) and the status claim with its confidence.
- Each extracted document is compared with that state (`ChangeTracker` interface in the
  crawler, implemented in core and bound by the worker; the crawler still never imports core).
  A field changes only when both readings state it: a page that omits the phone this time is
  silence, not a removal, and the stored value is kept.
- Typed events go to the append-only `crawl_change_events`: `price_changed`, `hours_changed`,
  `phone_changed`, `zalo_changed`, `closure_hint` (the reference now says closed or
  temporarily closed and did not before, also on first sight), `opening_hint` (open after a
  closure, or a low-confidence "open" from text such as an opening post where the reference
  never stated a status). Events carry before and after, the run, the snapshot and the unit or
  frontier entry. Run outcomes count them by kind (`outcomes.price_changed`...).
- The first reading of a reference is its baseline. A replay (same run and document) and a
  stale reading (an older document processed late) change nothing. Each event has a dedupe
  key (sha256 of source, reference, kind, run and document), so retries never append twice.
  Concurrent first readings: one inserts the baseline, the other compares against it.
- `GET /internal/crawl/changes?source=&kind=&cursor=&limit=` lists events newest first.

### 3. Adaptive re-crawl schedule

- `crawl_frontier` and `crawl_cells` get `recrawl_hours`, `unchanged_streak`, `change_count`,
  `last_changed_at` and the bookkeeping of the last adaptation (`adapted_run_id`,
  `adapt_base_hours`, `adapt_changed`).
- After a re-read (never after the baseline): changed means the interval halves and the
  priority goes up by 10 (cap 100); unchanged means the interval grows by half. "Changed" is
  an event, or, for a document without venues (a listing, a search page), different bytes than
  last time. A 304 Not Modified is unchanged.
- Bounds per source from its `recrawl_days`: at least `min(24 h, base)`, at most 4 x base,
  within 1 h..10 years; `settings.recrawlMinHours` / `recrawlMaxHours` override them.
- Once per run: a unit or page read several times in one run (several documents, retries)
  adapts once; a later "changed" in the same run upgrades an "unchanged" from the remembered
  base, never compounds. The completion of a page or unit uses `recrawl_hours` when set.
- The policy is pure (`schedule.ts`), copied in the crawler and in core like the other shared
  rules; a worker property test checks the two copies agree on any history.

### 4. Independent social witnesses

`sourceFamily` now maps a social reference to its platform object: `facebook:group:<id>`,
`facebook:page:<name or id>`, `tiktok:profile:<handle>`, regardless of the observation's
source kind. Two posts in two groups are two witnesses; two posts in one group are one;
the same text in two groups is still one (the evidence hash rule). References that name no
object (a photo, a watch link, a share link) fall into `facebook:other` / `tiktok:other`,
which is one witness. The family is computed at scoring time, so the next venue truth
recompute applies it to every stored observation. The stored `observations.source_family`
column, written at ingest and read by nothing, is not backfilled (forward-only; old rows keep
the host-based value).

### 5. Social targets in the registry

`crawl_social_targets` holds Pages, groups, TikTok profiles and searches, each under its
platform's registry source (`facebook_page`, `tiktok`). `SOCIAL_TARGETS_FILE` stays as the
seed, like `sources.json`: the worker copies it in on its first social tick (inserting new
targets, updating the definition of known ones, never touching `enabled`), and every tick
reads the active targets (target and source both enabled) from the table, so an operator's
switch applies at the next tick without a deploy. Operator API:
`GET /internal/social/targets`, `POST /internal/social/targets/{id}/enable|disable`.

## Data model

Same rules as ADRs 0034 and 0035: UUIDv7 keys, text + CHECK instead of enums, `timestamptz`
in UTC, constraints in the database, an index only where a named query needs it,
forward-only migrations (0033 generated, 0034 custom grants and RLS), portable SQL, the
schema drift test. No club data, no personal data: phone numbers in change events are venue
contact numbers, already observations.

| Table | Kind | Keys and constraints | Indexes (query) |
| --- | --- | --- | --- |
| `crawl_social_targets` | config copy + operator switch | `id` slug PK; `source_id` FK `crawl_sources` (cascade); `platform`, `kind` CHECKs and kind matches platform; `ref` one line, 2..100; `revisit_hours` 6..2160 or null | unique `(kind, lower(ref))`: one row per platform object |
| `crawl_ref_state` | state per source reference | PK `(source, source_ref)`; `source` CHECK (crawler kinds); `source_id` slug; `last_snapshot_sha256` hex; `change_count` >= 0 | PK: every comparison locks its row by it |
| `crawl_change_events` | append-only log | `id` UUIDv7 PK; `dedupe_key` unique; `kind` CHECK (contract enum); `source`, `source_id`, sha CHECKs | unique `dedupe_key`: idempotent append; `(source_id, id)`: the operator list by source, newest first |
| `venue_coverage` | projection, one row per venue | PK `venue_id` FK `venues` (cascade); `province_basis` CHECK, `none` iff province `unknown`; `location_precision` CHECK; counts >= 0; `row_hash` | PK: keyset refresh |
| `venue_coverage_sources` | projection, venue x source | PK `(venue_id, source_label)`, FK cascade; label slug | PK |
| `coverage_stats` | aggregate | PK `(province_id, source_label)`, `'*'` = all; every count >= 0 and <= `venues` | PK: every report read |
| `coverage_overlap` | aggregate | PK `(province_id, source_a, source_b)`; `source_a < source_b` (collate "C"); `venues` > 0 | PK |
| `crawl_frontier`, `crawl_cells` | new columns | `recrawl_hours` 1..87600 or null; streak and count >= 0; the adaptation columns set together | none new |

Grants (0034): `scm_crawler` reads and writes targets and reference state and appends events
(no UPDATE or DELETE on events); `scm_venue_writer` owns the coverage tables (refresh);
`scm_ops_reader` reads the two aggregates and the events; `scm_social_operator` reads targets
and sources and may update only `enabled` and `updated_at` of a target. `scm_app` gets
nothing. RLS is enabled and forced with one policy per role. The job's name is added to the
`scheduled_jobs` and `job_runs` CHECKs.

Sizes: one `venue_coverage` row per venue (100 bytes), a few source rows per venue; the
aggregates are bounded by provinces x sources (35 x ~15). `crawl_ref_state` is one row per
reference crawled; events grow with real changes only.

## Consequences

- The owner sees the crawl's progress per province and source without a query, and which
  sources earn their keep (unique venues) or duplicate others (overlap).
- Pages that change get read sooner and those that never change cost less over time; a
  country-wide crawl spends its page budget where the news is.
- Price and closure news becomes visible as events; nothing acts on them automatically yet.
  They can later feed verification (ask the venue) or alerts.
- Facebook groups now raise a venue's independent support. A venue posted about in two groups
  can reach `multi_source` with no other source; the evidence hash still collapses copies.

## Owner actions and open questions

- Run `pnpm --filter @scm/worker coverage --refresh` after a crawl, or wait for the daily job.
- Should change events feed the verification queue (a closure hint asks the venue)?
- Is a group post a strong enough witness to count fully, or should social families carry a
  lower weight? Today they count like any other independent source.
- The pin fallback uses province boxes, which overlap at borders; a real gazetteer
  (worker O's geocoding) will replace it.
