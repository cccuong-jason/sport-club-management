# 0048. Source independence by organisation, sources on probation, OSM to directory matching

- Status: Accepted (owner decisions (a) to (c) of 11 Dec 2026; details delegated to Claude where noted)
- Date: 2026-12-11
- Builds on: [0014](0014-venue-truth-model.md) (independence), [0035](0035-crawler-vietnam-scope-and-keyless-sources.md)
  (source registry), [0037](0037-geocoding-and-entity-resolution.md) (geocoding, matcher), [0045](0045-crawl-only-verification-and-llm-judge.md)
  (corroboration, golden set)

## Context

ADR 0045 measured its verdicts on a golden set of 100 venues from a real Hanoi crawl. Three
findings drive this ADR:

1. **Sister sites counted twice.** The golden set's one corroborated venue (g001) was a futsal
   turf product page that one flooring company publishes on two domains (`bongban.com.vn`,
   `bongro.com.vn`): same path, same phone, same pin. Source independence keyed on the host
   (`web_page:<host>`) took the two domains as two witnesses.
2. **Common Crawl pages were wrong 37 times out of 37.** Every leading value whose newest
   statement came from a Common Crawl page and that could be labelled was wrong: news articles, a
   charity's school pitch projects, turf and boot shops, a hospital note. The other sources were
   right every time (thegioithethao 131/131, OpenStreetMap 61/61).
3. **Corroboration had no material.** Of the 2,363 pairs the matcher scored, 286 were
   OpenStreetMap against a directory listing; none merged automatically (278 distinct, 8 review).
   Directory listings had no pin (no geocoding in that run) and almost never a phone (1 of 51);
   most OSM pitches have no name (452 of 595). A venue cannot gain a second independent source if
   its two records are never joined.

## Decision

### 1. Organisation key in source independence (owner decision a)

Two sites one company runs count as **one** source. `groupIndependent` (ADR 0014) already joins
observations that share a source family or an evidence hash; it now also joins observations
whose source families belong to one **organisation** (`venue-truth/domain/organisations.ts`).
A site's organisation is the union of:

- **Its registrable domain**: subdomains of one domain are one site (`m.`, `www.`, `shop.`).
  Public suffixes (`com.vn`, `net.vn`, ...) and hosting platforms (`blogspot.com`,
  `business.site`, `mysapo.net`, ...) are handled so tenants of one platform stay apart.
- **Its brand label**: `bongda.com.vn` and `bongda.vn` are one brand (lazy union, so a brand
  only joins sites that appear).
- **Configured groups**: `venue_truth.corroboration.organisations.groups` in the config store
  (ADR 0044), for owners known by hand (domain lists, validated).
- **A shared site phone** (`source_site_links`, rebuilt at the start of every daily recompute):
  a number on at least `sitePhoneMinVenues` (2) venues of a site **and** on at least
  `sitePhoneMinShare` (half) of that site's venues is the site's own number (a hotline, not a
  venue's). Two sites with the same site number are one organisation. A venue's number listed on
  a directory and on the venue's own site is not a site number of the directory (the share rule),
  so a directory and a venue are never joined by it. Only a hash of the number is stored.
- **Mirrored pages** (per venue, at scoring time): two web pages with the same non-root path and a
  shared number are one publication. Directory pages are left out: independent directories
  slugify venue names the same way.

The organisation key can only remove witnesses, never add them (a property test checks it).
`ruleVersion` of corroboration verdicts is now `corroboration-v2`.

### 2. Sources on probation (owner decision b)

A registry source (ADR 0035) has a `trust`: `trusted` (default) or `probation`. Every
observation now records the registry source that produced it (`observations.origin`; for a page
found by one source and fetched by another, the source that found it, so a live refetch of an
archived page is still the archive's). Observations of a source on probation:

- are kept and shown to operators, but are left out of scoring, corroboration and verdicts next
  to any other source;
- never publish a venue: a venue only probation sources know gets `venues.publishable = false`,
  no verdicts, no search row (ADR 0027), no SEO page, sitemap entry or area count (ADR 0043).
  Venues are kept so a later trusted listing joins them.

A source on probation also offers no live refetch to the frontier (its finds would spend other
hosts' politeness budget on pages that do not count).

**Common Crawl is on probation** (`packages/crawler/config/sources.json`). The golden-set eval
(CI) reports precision per registry source and fails if a source below the 85% gate
(`floors.originGatePrecision`, with at least 10 labelled values) is not on probation in the
registry. It leaves probation only by a registry change after a new labelled sample of its pages
reaches the gate.

**Tighter filter** for the Common Crawl index (measured on the 113 pages the Hanoi run's index
scan kept, and on the golden set's 20 Common Crawl pages):

- `cho-thue-san` alone no longer matches (it also rents stages, gondolas and flats);
- excluded slug words and phrases for news sections, projects, products, construction, lighting,
  carpets and hotels (`khach-san` held `san-bong` in a hotel's name);
- a long number in the last path segment marks an article or a classified ad (`article`);
- host patterns for football news sites, news portals, turf sellers and sports brands, and a
  host list for three turf and equipment sellers whose pages describe the pitches they built.

| | kept before | kept after |
| --- | --- | --- |
| Hanoi run index hits | 113 | 6 (a school's pitch, a hospital's pitch, a hotel's pitch twice, two local lists) |
| Golden-set Common Crawl pages | 20 | 1 (the hospital page, labelled unclear) |

With nothing left to measure, the source stays on probation until a new sample is labelled.

### 3. OSM to directory matching (owner decision c)

Matcher `er-v2` (ADR 0037 numbers, config store module `entity_resolution`):

- **Pitch count** (new feature `pitchCount`): counts both sides state as 2 or more agree
  (+1) or are at least 2 apart (-1); one apart (15 listed, 14 mapped) is a counting difference
  and says nothing. A count of 1 says nothing either: OpenStreetMap counts each mapped pitch.
- **Neighbouring pitch sizes are not a mismatch** (new feature `pitchTypesAdjacent`):
  OpenStreetMap's size is estimated from the outline's area, so a 7-a-side pitch drawn a little
  large reads as 11. Disjoint sizes one class apart (5 and 7, 7 and 11) no longer cost -1.5; on
  the real sample this term held back three pairs with equal names and pins 0 to 36 m apart.
- **A coarse pin within reach counts for** (+1.5) when the names are a strong distinctive match
  (similarity >= 0.85, no generic-only name, no number conflict) or a number or website is
  shared. Before, a coarse (ward-level) pin could only count against. Further steps are
  unchanged and negative.
- **New veto `no_geography`**: a pair without two pins merges automatically only on a shared
  number or website, never on names alone; it goes to review.
- Directory addresses are geocoded (ADR 0037) before dedupe, so their pins exist; the pin is
  coarse (ward) or precise (street, house) by the geocoder's level.

Every pair below the auto-merge band stays in the review queue as before.

Measured (CI, `test/fixtures/venue-match-eval.json`, now 835 pairs with three OSM to directory
categories added; the 735 earlier pairs are byte for byte the same):

| | er-v1 | er-v2 |
| --- | --- | --- |
| auto-merge pairs | 198 | 222 |
| auto-merge precision | 1.000 | 1.000 |
| auto-merge recall | 0.609 | 0.683 |
| OSM to directory, same venue (40): auto / review / distinct | 4 / 36 / 0 | 19 / 21 / 0 |
| same name, different venue (30): auto | 0 | 0 |

The real sample and the venues that gain a second independent source are in section 4.

### 4. Real sample (hand-labelled)

A Hanoi dry run (10 Dec 2026, `osm_extract`, `thegioithethao`, `toplist`, `datsan247`, 698
candidates: 595 OSM venues, 102 thegioithethao listings, 1 datsan247) with directory addresses
geocoded by the public Nominatim (15 s spacing, no email): 60 during the run, the 47 the run's
request budget deferred afterwards with the same client and cache. Blocking gave 3,510 pairs,
1,071 of them OSM against a directory listing.

**The sample** (`test/fixtures/venue-match-real-sample.json`, CI test
`test/venue-resolution/real-sample.test.ts`): every OSM to directory pair either version did not
call distinct or whose names are at least 0.6 similar, 26 pairs, labelled by Claude reading
names, street addresses, wards, pins and pitch counts: 17 same, 6 different, 3 unsure (kept,
not scored). Most directory listings have no number, so names and places are all there is.

| | er-v1 | er-v2 |
| --- | --- | --- |
| auto-merge pairs | 0 | 5 |
| auto-merge precision | - | 1.000 (5 of 5) |
| auto-merge recall | 0 | 0.294 |
| review or auto-merge recall | 0.824 | 0.882 |
| pairs labelled different that merge | 0 | 0 |

The sample is small: Hanoi's directory has about a hundred listings, and five auto-merges bound
precision only loosely. Two missed pairs (Gamuda Gardens) are geocoder errors: the address landed
24 km away in a ward of the same name.

**Venues that gain a second independent source** on this crawl: **5** with er-v2, against **0**
with er-v1 on the same data (OSM and thegioithethao joined automatically). 12 more pairs wait in
the review queue (10 labelled same, 2 unsure); approved, they would bring it to 15 to 17.

## Data model

Migrations 0052 (generated) and 0053 (grants, RLS), forward-only and additive:

- `observations.origin text null`: registry id of the crawl source (null for first-party and
  older observations: never on probation).
- `venues.publishable boolean not null default true`.
- `crawl_sources.trust text not null default 'trusted'` (`trusted` or `probation`).
- `source_site_links (site_a, site_b, reason, phone_hash, refreshed_at)`: written by
  `scm_venue_writer` (select, insert, delete), read by `scm_ops_reader`, nothing for `scm_app`;
  RLS forced. `scm_venue_writer` may read `crawl_sources.trust`.

## Consequences

- Corroboration is harder to get and means more: sister sites, subdomains, platform-hosted
  copies and mirrored pages are one witness.
- Probation is a registry switch, not a code change: the next daily recompute applies it to
  every venue (publication and verdicts), and a source can be put on probation the day its
  precision drops.
- Venues only Common Crawl knows are not on public pages until a trusted source lists them.
- The matcher joins more OSM and directory records automatically; precision on the synthetic
  set is unchanged. Real pairs between the bands still need an operator.
- A stored `entity_resolution` config of version `er-v1` still loads: the new terms take their
  defaults.

## Owner actions and open questions

- Common Crawl leaves probation only after a new labelled sample of its pages reaches 85%. Until
  then it adds discovery leads for operators, not public facts.
- Organisation groups known by hand (chains with several domains) can be added in the config
  store; none are configured.
- Price-board images (owner decision d) wait for an extraction key.
