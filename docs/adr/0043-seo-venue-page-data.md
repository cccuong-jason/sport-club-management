# 0043. SEO data layer for venue and area pages

- Status: Accepted (round 7 task S; details delegated to Claude where noted); amended by
  [0046](0046-ward-gazetteer-jsonb-decoding-and-one-pin-rule.md) (official ward list)
- Date: 2026-12-11
- Builds on: [0014](0014-venue-truth-model.md) (facts, trust status),
  [0015](0015-venue-data-access.md) (venue roles), [0029](0029-domain-events-and-notification-delivery.md)
  (outbox), [0031](0031-scheduler-ops-and-result-free-fees.md) (scheduler),
  [0035](0035-crawler-vietnam-scope-and-keyless-sources.md) (34 provinces, address parser),
  [0037](0037-geocoding-and-entity-resolution.md) (merges), [0038](0038-dataset-sources-osm-extract-and-common-crawl.md)
  (OSM extract, ODbL), [0040](0040-unnamed-venues-and-closure-hints.md) (generated labels)

## Context

The owner wants public pages for every venue ("San X") and for every area ("football pitches in
<ward>"), indexed by search engines. The visual style comes later, so this round builds
everything under the page components: URLs that never break, page payloads, the indexing policy,
structured data, sitemaps and cache revalidation. No page component or style is in scope.

Three facts shaped the design:

- **Venue slugs existed but were frozen at creation.** A venue whose generated label (ADR 0040)
  later gets a real name kept `pitch-near-...-a1b2c3` forever, and a merged venue's slug only
  answered with the survivor's payload, without saying it moved.
- **`venue_facts.updated_at` is not a change time.** The daily recompute rewrites every fact
  row, so "last modified" for a sitemap needs its own notion of a change.
- **There is no ward gazetteer.** The crawler's address parser finds the ward an address names
  and maps former provinces to the 34 current ones, but nothing lists the 3,321 wards and
  communes created on 1 July 2025, or maps the former wards onto them.

## Decision

### Slugs and their history

- Venue slugs keep the existing form: `slugify(name, 60)` (accent-folded, `[a-z0-9-]`) and
  `pitch-<place>-<hash6>` for generated labels. A clash gets `-<hash6 of the venue id>`, then
  `-2`, `-3`, ... (at most 120 characters, contract `VenueSlug`).
- **A slug never changes owner.** `venue_slugs` records every slug a venue ever had. A trigger
  on `venues` writes it on insert and on every slug change and raises `unique_violation` when
  the slug belongs to another venue. Allocation tries candidates inside savepoints, so two
  concurrent inserts of "San A" get two slugs, never an error.
- **Renames.** Recompute re-derives the slug base from the current name:
  - generated label -> real name: the slug changes at once;
  - real name -> another real name: the slug changes only after the current slug is 7 days old
    (`SEO_PAGE_RULES.slug.renameCooldownDays`), so a flapping name cannot churn URLs;
  - real name -> generated label: never (a label is not better than a name);
  - a slug that already starts with the new base (`san-a-2` for "San A") is kept.
- **Resolution.** A requested slug finds its venue in `venue_slugs`, follows `merged_into_id`
  (at most 8 hops) to the live venue and compares with that venue's current slug. Equal: the
  page. Different: a redirect with reason `renamed` or `merged` (API: 301 with `Location` and the
  canonical slug in the body). Unknown: 404. A split venue's slug answers for itself again.
- **Areas.** Province slugs are the contract `ProvinceId`s (already unaccented and stable, the
  crawler's area ids). Ward slugs are `slugify(ward name, 60)` of the folded name, unique within
  a province. Names are display data; province names are message keys
  (`SeoPages.provinces.<id>`), ward names come from addresses.

### Placement in provinces and wards (no gazetteer)

The worker places each venue with the crawler's parser through an injected `AreaClassifier`
(core never imports the crawler), like the coverage classifier of ADR 0036:

- province: from the address (former provinces mapped), else by the pin with the OSM extract's
  partition rule (`provinceOf`, ADR 0038: the box the pin lies deepest inside, its polygon when
  known, else the nearest box within 30 km; `basis = location`). The coverage report's rule
  (smallest box holding the pin) put central Ho Chi Minh City venues in Dong Thap, whose box
  overlaps it; a province page must agree with the crawl that found the venue;
- ward: **only from an address in the two-level form** (a ward, no former district, no former
  province, not a numbered ward: numbered wards were all merged away in 2025). An address
  still written with a former district ("P. Tan Phong, Q.7") names a former ward, which may not
  exist any more under that name; placing it would make wrong ward pages. Such venues are placed
  in their province only. A ward must also be in the placed province.
- The ward's display name is the most common spelling among its venues (ties: the smallest).

A ward gazetteer (official list plus former-to-current mapping) would place many more venues;
it is an open question for the owner (licence and source). Since ADR 0046 the ward must be in
the official list and the page takes the official name.

### Indexing policy (data: `SEO_PAGE_RULES`, Zod schema + defaults next to the module)

| Page  | noindex when                                                                                   | reason code               |
| ----- | ---------------------------------------------------------------------------------------------- | ------------------------- |
| Venue | status `possibly_closed`                                                                       | `possibly_closed`         |
| Venue | generated label and fewer than 2 independent source families                                   | `generated_single_source` |
| Venue | neither a location nor an address fact (nothing to show)                                       | `thin`                    |
| Area  | fewer than 3 indexable venues (`area.minIndexableVenues`, provinces and wards alike)           | `too_few_venues`          |

`robots` is `index,follow` or `noindex,follow` (links on a noindex page still help discovery).
Only indexable pages go into sitemaps. Every page has a self-canonical URL per locale and hreflang
alternates `vi`, `en` and `x-default` (= `vi`, the default locale).

### Trust bar (`SEO_PAGE_RULES.trust`)

Each fact gets a public trust status:

- `verified`: a verifying source (operator, owner, check-in, inquiry: venue truth's
  `verifyingSources`) stated an agreeing value within 90 days. `venue_facts.last_verified_at` is
  the last word of *any* source, so it cannot tell; the recompute, which has the observations at
  hand, stores the ids of such facts in `venue_pages.verified_facts`;
- `corroborated`: two or more supporting sources, not conflicting;
- `single_source`: one source, not conflicting;
- `conflicting`: sources disagree.

Facts below `minConfidence` (0.2) are left out of the payload. JSON-LD (schema.org
`SportsActivityLocation`) carries only facts that pass the bar: name, address and geo at
`single_source` and above with confidence >= 0.4; phone, website and opening hours at
`corroborated` and above; **prices only when `verified`** (as `priceRange` text, never an
`Offer`). A generated-label venue has no `name` in core's JSON-LD; the web passes the rendered
label. Area price ranges are computed from per-hour price facts at `single_source` and above
and report how many venues and how many verified venues they come from.

### Page change times and revalidation

- `venue_pages.digest` hashes what a venue page shows: slug, name, status, rounded pin, each
  fact's value, trust status and day of last verification, and the source attribution. It is
  computed at the end of every venue recompute (in the writer transaction). Confidence numbers
  are left out: they decay daily and would make every page "change" every day.
- When the digest, the indexing decision or the placement changes, `content_changed_at` moves
  (the sitemap `lastmod`) and a `venue.page_changed` event is written to the outbox in the same
  transaction. A merge writes `venue.merged`. Both carry the venue's slug(s) and areas.
- The outbox trigger now queues per consumer: `notifications` for every notifiable code,
  `seo_revalidate` for `venue.page_changed` and `venue.merged`. These two codes are silent for
  notifications (`SILENT_EVENT_CODES`).
- The `seo_revalidate` job (every minute, as `scm_notifier`, the outbox consumer role) turns a
  batch of events into cache tags and paths (`venue:<id>`, `area:<province>`,
  `area:<province>:<ward>`, `sitemap`, and the old and new venue paths) and sends one request to
  the secret-protected Next route `POST /api/revalidate`. Without `SEO_REVALIDATE_URL` and
  `SEO_REVALIDATE_SECRET` it drains the queue without calling anything (pages still expire by
  time). Failures back off like notifications and park after 8 attempts.
- The `seo_pages_refresh` job (every 30 minutes, worker, as `scm_venue_writer`) places venues
  whose address or pin changed and rebuilds `seo_areas` in one transaction.

### URLs (delegated)

`/{locale}/venues/{slug}`, `/{locale}/pitches/{province}` and `/{locale}/pitches/{province}/{ward}`,
in one module (`seo/domain/paths.ts`) so the owner can rename them before launch. Sitemaps:
`/sitemap.xml` (index), `/sitemaps/areas.xml`, `/sitemaps/venues-<province>-<n>.xml` (25,000 venues
per file: two `<url>` entries each, vi and en, with `xhtml:link` alternates, under the 50,000 URL
limit), `unknown` for venues with no province. `robots.txt` allows everything public and
disallows `/api/`, `/files/` and the signed-in app in each locale. The site origin is
`NEXT_PUBLIC_APP_URL`.

The pages themselves are not built yet (no UI in this change). Until they are, the sitemap
routes answer 404 and `robots.txt` names no sitemap: listing URLs that answer 404 teaches search
engines to ignore them. `SEO_PAGES_PUBLIC=true` on the web turns both on when the pages ship.

The API serves the payloads at `GET /pages/venues/{slug}` (301 with `Location` and the canonical
slug for former and merged slugs), `GET /pages/areas/{province}` and
`GET /pages/areas/{province}/{ward}`, with `Cache-Control: public, max-age=300, s-maxage=3600,
stale-while-revalidate=86400`, a weak ETag and 304 on `If-None-Match`; 120 requests a minute per
address. The web's server components call core directly (CLAUDE.md), under the same tags.

## Data model

Migrations 0045 (generated) and 0046 (triggers, grants, RLS, backfill), forward-only and additive.
No new role.

- `venue_slugs` (append-only history):
  - `slug` text PK, CHECK `^[a-z0-9]+(-[a-z0-9]+)*$` and length <= 120;
  - `venue_id` uuid FK `venues` (cascade), index `(venue_id, created_at)` for "current and past
    slugs of a venue";
  - `reason` text CHECK in (`created`, `renamed`, `backfill`), `created_at`.
  - Trigger `venues_slug_history` (AFTER INSERT OR UPDATE OF slug). Backfilled from `venues`.
  - `scm_venue_writer` SELECT, INSERT; `scm_app` SELECT. Nobody may UPDATE or DELETE.
- `venue_pages` (projection, one row per venue that has been recomputed):
  - `venue_id` PK FK (cascade), `digest` (64 hex, CHECK), `content_changed_at`;
  - `indexable` boolean and `noindex_reasons` text[] (CHECK: known codes, and indexable exactly
    when empty);
  - `alternative_names` jsonb array (CHECK array, at most 5), `independent_sources` int >= 0;
  - `verified_facts` text[] (`field` or `field:key`), decided at recompute (trust bar);
  - placement: `placement_input` (64 hex, what the address and pin hash to now), `placed_input`
    (what the last placement used), `province_id` (CHECK format), `province_basis` (CHECK
    `address` | `location`, set exactly with a province), `ward_slug` and `ward_name` (both or
    neither, only with a province);
  - partial index on `venue_id` where `placed_input is distinct from placement_input` (the
    refresh's work list); index `(province_id, ward_slug)` where indexable (area lists and
    sitemaps); index `(province_id, venue_id)` where indexable (sitemap chunks).
  - `scm_venue_writer` SELECT, INSERT, UPDATE, DELETE (merged venues' rows are removed);
    `scm_app` SELECT.
- `seo_areas` (projection, rebuilt by `seo_pages_refresh`):
  - PK `(province_id, ward_slug)`, `ward_slug = ''` for a province (CHECK with `kind`);
  - `ward_name`, `venue_count`, `indexable_venue_count` (0..venue_count), pitch counts
    `pitches_5/7/11/other` (>= 0), `price_min_vnd` / `price_max_vnd` bigint integer VND
    (both or neither, min <= max) with `price_venues`, `price_verified_venues`;
  - `centroid_lat` / `centroid_lng` (both or neither, in range), `indexable`, `digest`,
    `content_changed_at`, `refreshed_at`.
  - `scm_venue_writer` all DML; `scm_app` SELECT.
- `outbox_pending.consumer` CHECK gains `seo_revalidate`; `domain_events.code` gains
  `venue.page_changed` and `venue.merged` (generated from the contract enum); `job_runs` /
  `scheduled_jobs` gain `seo_revalidate` and `seo_pages_refresh`.
- Grants: `scm_venue_writer` may now insert `seo_revalidate` rows through the trigger (policy).

## Consequences

- A venue page, an area page and every sitemap are one core call each; the web only renders.
- Venue URLs survive renames and merges; slugs are never reused by another venue.
- Ward pages exist only for venues with current-form addresses until a gazetteer exists; the
  real run below shows how many.
- Each recompute does one more read (facts and source counts of the venue) and one upsert.
- First deploy: every venue's first recompute writes a `venue.page_changed` event (once; dedupe
  key per digest), which the consumer drains in batches.

## Real run

`CRAWL_CACHE_DIR=… pnpm --filter @scm/worker crawl --area provinces --source osm_extract
--dry-run --seo` on the Geofabrik Vietnam extract of 2026-12-08, into PGlite:

- 2,052 live venues, every one with a slug (1,656 from generated labels) and one history row
  each; no slug clash needed more than the hash suffix.
- 396 venue pages indexable, 1,656 noindex, all `generated_single_source` (OSM alone, no name).
  No `thin` (every OSM venue has a pin) and no `possibly_closed`.
- By province (venues / indexable): ha-noi 590 / 135, ho-chi-minh-city 451 / 96, bac-ninh
  155 / 25, can-tho 40 / 16, hung-yen 44 / 15, hai-phong 41 / 14, khanh-hoa 52 / 12, ...;
  dien-bien, nghe-an, son-la and tuyen-quang have none indexable.
- Areas: 21 of 34 province pages indexable (>= 3 indexable venues); 7 ward pages, none
  indexable (OSM rarely carries a two-level address; wards wait for other sources or a
  gazetteer).
- Sitemaps: an index, `areas.xml` and 30 venue files (one per province with indexable venues).

Indexable pages grow as other sources (directories, web pages, operators) corroborate the
generated-label venues; nothing here needs a threshold change.

## Owner decisions (2026-12-11)

1. **Ward gazetteer:** use the official post-2025 list of administrative units (the National
   Assembly Standing Committee resolutions on the 2025 arrangement and the GSO code list). Licence:
   official legal documents are not protected by copyright in Vietnam (Intellectual Property Law,
   Art. 15), so the list may be stored and used as data; record that with the dataset. Done in a
   follow-up PR after this one, not here.
2. **URL segments:** keep `venues` and `pitches` (and province ids as they are). Starting values,
   one constant each in `seo/domain/paths.ts`; renaming later needs redirects from the old paths.
3. **Thresholds:** keep `minIndexableVenues = 3`, the 7-day rename cooldown and the trust bar as
   set in `SEO_PAGE_RULES`. Starting values, tuned from real pages.

## Open questions

1. The coverage report (ADR 0036) still places pins by the smallest box; it could switch to the
   extract's rule too (not changed here). Done in ADR 0046.
