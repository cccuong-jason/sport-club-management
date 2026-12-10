# 0046. Official ward list for SEO placement, jsonb decoded once, one province rule for pins

- Status: Accepted (owner decisions of 2026-12-11 recorded in ADR 0043; details by Claude)
- Date: 2026-12-11
- Amends: [0043](0043-seo-venue-page-data.md) (ward placement, its open question),
  [0044](0044-ops-portal-and-config-store.md) (one more config module),
  [0036](0036-crawl-coverage-change-detection-and-social-registry.md) (pin rule of the coverage
  report)
- Builds on: [0035](0035-crawler-vietnam-scope-and-keyless-sources.md) (34 provinces, address
  parser), [0038](0038-dataset-sources-osm-extract-and-common-crawl.md) (`provinceOf`)

## Context

Three loose ends from ADR 0043:

- **Wards.** Ward pages came from the ward an address writes, in whatever spelling. Nothing
  checked that the ward exists, two spellings of one ward made two pages, and the owner chose the
  source for a gazetteer: the official list of units since 1 July 2025 (the National Assembly
  Standing Committee resolutions and the GSO code list). Official legal documents are not
  protected by copyright in Vietnam (Intellectual Property Law, Art. 15).
- **All-digit venue names.** A venue named "7" broke its recompute ("Invalid time value"). Root
  cause: drizzle-orm's `jsonb` column runs `JSON.parse` on every string the driver returns, but
  postgres-js and PGlite both decode jsonb already. A stored JSON string that itself reads as
  JSON came back as another type: "7" as the number 7, "true" as a boolean, "[1]" as an array.
  The name then disagreed with itself and scoring produced an infinite date. Every jsonb column
  had the same flaw (phones written as "84..." would have come back as numbers too).
- **Two province rules for a pin.** SEO pages place a pin with the OSM extract's partition rule
  (`provinceOf`); the coverage report (ADR 0036) still used the smallest box containing the pin,
  which puts central Ho Chi Minh City in Dong Thap. One venue counted in two provinces.

## Decision

### The ward list (`packages/crawler/config/wards.json`)

- 3,321 rows `[GSO code, province id, kind, official name]`: 709 wards, 2,599 communes, 13
  special zones in the 34 provinces, as amended up to Resolution 388/NQ-UBTVQH16 (in force
  2026-09-20). Kinds: `ward`, `commune`, `special_zone`.
- Source: the GSO administrative unit service (danhmuchanhchinh.nso.gov.vn), which does not
  answer from our build host; taken from its MIT-licensed mirror
  `thanglequoc/vietnamese-provinces-database` v5.2.0 (commit 15723a5), whose pipeline reads that
  service. The file records source, mirror version, resolution, date and the licence note
  (official legal documents, IP Law Art. 15). `docs/third-party.md` lists it.
- `scripts/build-wards.mjs --gso <file> --version --as-of --resolution` rebuilds it from a
  hand-downloaded copy, maps GSO provinces onto `areas.json` ids (fails on any mismatch, count
  or duplicate) and writes names as JSON `\u` escapes, like `areas.json`: the file is ASCII and
  passes the no-Vietnamese check. A new resolution means rerunning the script and reviewing the
  diff.
- Not included: outlines (no pin-to-ward lookup) and the mapping from former wards to current
  ones (the resolutions state it in prose, per province). The mirror's GIS layer comes from
  the state map publisher, which is not a legal document; it stays out until the owner decides.

### Matching (`wardIndex`, crawler)

- By the accent-folded name inside the province. Where several units of a province fold alike
  (10 pairs, such as "Thanh An" and its accented twin in Ho Chi Minh City), only an accented
  spelling that equals one of them decides; an unaccented one matches neither. Never a guess.
- Without a province in the address, a ward name unique in the whole country places the venue
  (`basis = address`), unless the pin lies in another province (then the pin decides, no ward).

### SEO placement (worker `seoAreaClassifier`)

- The ward rule of ADR 0043 stands (current two-level form only: no former district, no former
  province, not a numbered ward), and the ward must now be in the official list. The page takes
  the **official name**, so all spellings of a ward share one page.
- `AreaPlacement.wardSlug` (optional) lets the classifier set the slug: units that fold alike
  get `<slug>-<GSO code>` (`thanh-an-27676`); all others keep the plain slug of ADR 0043, so
  existing ward URLs do not change.

### jsonb decoded once (`packages/core/src/db/json.ts`)

- A `jsonb` custom column (`JSON.stringify` to the driver, the driver's value as is back)
  replaces drizzle-orm's in every schema file. Same SQL type: no migration, drizzle-kit reports
  no change. Raw SQL reads were never affected.

### One pin rule

- The coverage classifier places a pin with `provinceOf`, as SEO pages and the crawl's area runs
  do: the box the pin lies deepest inside (its polygon when known), else the nearest box within
  30 km. A test keeps the two classifiers in agreement.

### SEO page rules in the config store

- `SEO_PAGE_RULES` (ADR 0043) is registered in the config store of ADR 0044 as module
  `seo_pages`, so it is versioned and visible in the ops portal (round-7 rule: the task merged
  later registers the other's schema; ADR 0044 merged after ADR 0043 without it). No live
  consumer yet: slugs, pages and sitemaps keep reading the code's defaults until they are wired
  to the store's reader.

## Consequences

- Ward pages carry official names and cannot be made up by a typo. Ward pages for wards that are
  not in the list disappear at the next refresh (the venue stays on its province page).
- The real run (below) shows the list is not the bottleneck: OSM rarely writes a current-form
  ward. Placing the many addresses still written with a former district needs the former-to-
  current mapping or ward outlines (open questions).
- A venue named "7", "true" or "[1]" now round-trips; the property test of ADR 0043 includes
  bare numbers again.
- Coverage numbers per province can move where boxes overlap (Ho Chi Minh City, Dong Thap, Tay
  Ninh and other border areas): they now agree with the crawl and the SEO pages.

## Real run

`pnpm --filter @scm/worker crawl --area provinces --source osm_extract --dry-run --seo` on the
Geofabrik Vietnam extract of 2026-12-08, as in ADR 0043: 2,052 venues, 396 indexable, 21 of 34
province pages indexable, unchanged. Ward pages: 7 (Bac Ninh 5, Hung Yen 1, Thanh Hoa 1), all
seven wards found in the official list, none indexable yet.

## Open questions

Both answered by [ADR 0047](0047-ward-mapping-from-resolutions-and-osm-ward-outlines.md)
(mapping parsed from the resolutions; OSM outlines, not the state map publisher's layer).

1. Former-to-current ward mapping: parse the 34 provincial resolutions (prose) or wait for a
   structured official table. It would let addresses with a former district name a ward.
2. Ward outlines for placement by pin: the state map publisher's layer (sapnhap.bando.com.vn,
   via the same mirror) has unclear terms; OSM boundaries are ODbL but incomplete for the 2025
   units.
