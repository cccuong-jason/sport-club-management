# 0047. Former-ward mapping from the 2025 resolutions, OSM ward outlines for pins

- Status: Accepted (owner decisions of 2026-12-11; details by Claude)
- Date: 2026-12-11
- Amends: [0046](0046-ward-gazetteer-jsonb-decoding-and-one-pin-rule.md) (both open questions),
  [0043](0043-seo-venue-page-data.md) (ward placement, area page payload)
- Builds on: [0038](0038-dataset-sources-osm-extract-and-common-crawl.md) (the cached OSM
  extract), [0037](0037-geocoding-and-entity-resolution.md) (`isPreciseLocation`)

## Context

ADR 0046 made ward pages official but rare: the real run placed 7 of 2,052 venues in a ward,
because a ward was taken only from an address in the two-level form of July 2025. Most
addresses still name a former ward with its former district ("Phuong 7, Quan 3"), and most OSM
venues have a precise pin and no address. The owner decided (2026-12-11):

1. Build the former-to-current mapping by parsing the National Assembly Standing Committee
   resolutions (official text, not protected by copyright: IP Law Art. 15). Keep it as data with
   the resolution number on every row, check the counts per province against the official
   list, and put former units split between several new ones on a review list instead of
   guessing.
2. Not the state map publisher's layer. OSM boundaries (ODbL, attributed) where they exist for
   the new units; otherwise the address mapping.

## Decision

### The mapping (`packages/crawler/config/ward-mapping.json`)

- Source: the 34 resolutions 1654/NQ-UBTVQH15 to 1687/NQ-UBTVQH15 (16 June 2025, one per
  province), as published in the Official Gazette (congbao.chinhphu.vn; the file records each
  resolution's page). Article 1 of each states, clause by clause, which former units (whole, in
  part, or "the rest of" one already split) form each new unit, which units were renamed or left
  as they were, and how many units the province has afterwards.
- `scripts/build-ward-mapping.mjs --texts <dir>` parses `pdftotext -layout` output of the
  gazette PDFs. It handles the texts' variants and typos (missing or doubled words, words glued
  together by the PDF, a boundary adjustment clause, non-units such as a firing range) and
  writes names as `\u` escapes (the file is ASCII). The district a resolution writes after a run
  of names ("Phuong 1, 2, 3 and 5 (Quan 3)") qualifies every name in that run.
- Rows: `[resolution, province id, former kind, former name, former district or null,
  share (whole | part), current GSO code]`; 10,565 rows. Former kinds: ward, commune, town, special
  zone, and district (a whole district became one special zone).
- Validation, failing the build on any mismatch: per province, the count the resolution states
  = units formed by the parsed clauses = units matched in `wards.json` = units of the province
  in `wards.json`. All 34 reconcile (3,321 units). Every current unit is reached by at least one
  row. The later resolution 388/NQ-UBTVQH16 changed kinds in Bac Ninh only; names still match.
- Review list: 580 former units named in part (or in several clauses), with every candidate
  code. They are never used for placement.

### Lookup (`wardMapping`, crawler)

- By province and accent-folded name (numbers without leading zeros). A name that occurs once in
  the province answers alone. A name that occurs more than once needs the address's former
  district ("Q.3", "Quan 03" and "3" agree); a district that matches none of the qualified
  units leaves the one unqualified unit, if there is exactly one. Split units, unknown names and
  ambiguous names answer null.

### Outlines (`osm-extract/ward-boundaries.ts`, crawler)

- From the cached Geofabrik extract: `boundary=administrative`, `admin_level=6` relations named
  "Phuong", "Xa" or "Dac khu" (3,319 on the 2026-12-08 extract). Three passes (relations, member
  ways, nodes in typed arrays), rings joined by shared ends, simplified to 10 m, tested even-odd
  (holes and islands need no roles).
- Matched to `wards.json` by kind and folded name; between twins, the exact spelling, then the
  candidate whose province holds the outline's centre, then the extract's partition rule.
  Unmatched outlines and units with two outlines are dropped. Result: 3,304 of 3,321 units;
  3 unmatched, 6 units drawn twice.
- Kept as `ward-shapes-<extract md5>.json` (22 MB) in `CRAWL_CACHE_DIR`, built on first use
  (about 25 s, 650 MB peak) and again when the extract changes; older files are removed. Never
  committed: the repository holds no OSM database.
- `unitAt(point, margin)`: the unit whose outline holds the point at least `margin` metres from
  every edge, and only when no other outline holds it.

### Placement (worker `seoAreaClassifier`)

Province as before. The ward, always a current unit of the placed province:

1. **address**: the address in the two-level form names a unit of the official list (ADR 0046);
2. **boundary**: else an outline holds a precise pin (`isPreciseLocation`), with a margin of the
   pin's accuracy, at least 20 m (10 m of simplification and some of pin error);
3. **mapping**: else the address names a former unit that went whole into one new unit.

Nothing else: a split former ward or an imprecise pin gives the province only.

- `venue_pages.ward_basis` (`address` | `boundary` | `mapping`, migration 0051; existing wards
  backfilled as `address`) records which.
- `AreaClassifier.version` (`wards-v2+mapping-v1[+osm-<md5>]`): when it changes, every venue is
  placed again once (`placed_input` = sha256 of the input and the version, in SQL and in code).
  A new weekly extract therefore re-places venues once a week, which is cheap.
- The worker loads the outlines lazily (`seoClassifierLoader`): without a cache directory or
  before the first download, placement runs without tier 2; a failed build is logged
  (`seo_ward_outlines_failed`) and placement goes on without outlines.

### Attribution

- `AreaPage.boundaries` (additive, nullable): on a ward page with venues placed by an outline,
  the number of such venues and the OpenStreetMap notice, licence (ODbL-1.0) and link. Pages
  render it when the area page component is built. The indexing report counts wards by basis.

## Consequences

- Real run (below): ward pages for most venues instead of almost none. Outlines carry the most
  weight, since OSM venues rarely have an address.
- Ward assignment by outline is only as good as OSM's boundaries, which volunteers are still
  drawing for the 2025 units; a wrong outline places a venue in a neighbouring ward. The margin
  keeps pins near an edge out.
- Split former wards (580) stay unplaced by address. A venue with a precise pin still gets its
  ward from the outline.
- The mapping is static: a later resolution that merges or renames units needs the parser run
  on its text and a reviewed diff (and `wards.json` rebuilt first).

## Real run

`pnpm --filter @scm/worker crawl --area provinces --source osm_extract --dry-run --seo` on the
Geofabrik Vietnam extract of 2026-12-08: 2,052 venues. Before (ADR 0046): 7 venues with a
ward, 7 ward pages. After: **1,751 venues with a ward** (85 %), **569 ward pages** (28
indexable), in all 34 provinces. By basis: address 7, OSM outline 1,744, mapping 0. Only 34
OSM venues have an address at all; without outlines the mapping would place 8 of them, all of
which the outlines place too. The mapping matters for directory and web page sources, which
write addresses in the former form. Province pages, indexable venues and sitemap files are
unchanged (2,052 venues, 396 indexable, 21 of 34 provinces).

## Open questions

1. Review list: 580 split former units. Placing their addresses needs the part's description
   (streets, villages) that the resolutions do not give; the pin decides for now.
2. Ward pages are indexable only from 3 indexable venues (ADR 0043); most new ward pages are
   noindex until more venues have several sources.
