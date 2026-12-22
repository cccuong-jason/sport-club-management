# Crawl verification golden set (ADR 0045)

The golden set measures how far the deterministic verdicts of crawl-only verification can be
trusted. It lives in `packages/core/config/crawl-verification-golden.json`; the test
`packages/core/test/crawl-verification/golden-eval.test.ts` recomputes every verdict from the
stored observations, prints the table below into the CI log and fails below the floors.

## Where the venues come from

1. A real dry-run crawl of Hanoi from the development host (in-memory database, nothing
   published):
   `pnpm --filter @scm/worker crawl --area ha-noi --sources osm_extract,thegioithethao,toplist,datsan247,commoncrawl --dry-run --dedupe --verify --judge --verify-dump evidence.jsonl --max-pages 60 --timeout-minutes 8`.
   `--verify-dump` writes one JSON line per live venue after the merges: its observations,
   its verdicts and the text of every stored snapshot it cites, filtered the way the LLM judge
   reads it (personal data masked, the part around the venue's name, at most 3,000
   characters; an OpenStreetMap extract cut to the venue's own objects).
2. A seeded sample (seed 41) of 100 venues, stratified. The plan was to stratify by verdict
   (30 with a `conflicting` fact, 30 with a `corroborated` one). In this crawl no venue had a
   second independent source after the automatic merges (see Results), so both strata were
   empty and the sample is stratified by source instead: 45 directory listings, every web
   page venue (up to 15), 25 named and 15 unnamed OpenStreetMap venues, topped up from
   OpenStreetMap.
3. Phone numbers are replaced by stable placeholders (`0900000001`, ...) in observations and
   texts: two equal numbers stay equal, so agreement is unchanged, and no real number enters
   the repository. Non-ASCII characters are escaped (no Vietnamese in code, ADR 0013).

## How values are labelled

Every distinct value a venue's sources state, per field and fact, gets one label, read only
from the stored snapshot texts of that venue (no outside lookup, no phone call):

- **correct**: a snapshot about this venue states the value, and no more specific or newer text
  about the same venue contradicts it.
- **wrong**: the text gives the value to something else (another venue on a list page, the
  directory's own hotline, the site operator's address), the extractor misread it (a monthly
  price taken as a slot price, a district taken as the name), or a text about the same venue
  contradicts it.
- **unknown**: the texts cannot settle it. Most coordinates are unknown: a pin cannot be
  checked from text. Unknown values are left out of precision and recall.

Each venue also gets `isVenue`: yes when the texts describe a place to play a supported sport
(ADR 0058; an OpenStreetMap `leisure=pitch` with `sport=soccer` counts), no when they describe
something else (a turf shop, a news item), unknown when unclear.

The labels were made by Claude (the agent that built this feature), reading the snapshot
texts venue by venue with the rules above, before looking at the measured numbers. They are
not a field survey. The owner or an operator should spot-check them; a changed label changes
the measured numbers, and the test then asks for the ADR to be updated with them.

## What is measured

- **Corroborated precision**: of the facts whose verdict is `corroborated`, the share whose
  leading value is labelled correct (unknown left out). The floor is the CI gate.
- **Corroborated recall**: of the facts whose leading value is labelled correct, the share that
  is `corroborated`. Bounded by the data: a fact one source states cannot be corroborated.
- **Single-source precision**, for comparison: how often a value that rests on one source is
  right.
- **Existence**: precision and recall of a corroborated existence against `isVenue`.
- **Conflicts**: the share of `conflicting` facts where some stated value is labelled wrong
  (precision), and the share of facts that mix a right and a wrong value that are flagged
  (recall).

## Results

Measured on 100 venues (45 directory listings, 15 web pages, 25 named and 15 unnamed
OpenStreetMap venues; 292 labelled values; `golden-v1`). Existence was labelled for 97 venues
(3 unclear), of which 83 are football venues.

| leading value | facts | correct | wrong | unknown | precision |
| --- | --- | --- | --- | --- | --- |
| corroborated | 4 | 0 | 4 | 0 | 0% |
| single_source | 258 | 192 | 24 | 42 | 88.9% |
| conflicting | 0 | - | - | - | - |
| stale | 9 | 0 | 9 | 0 | 0% |

| by source kind | facts | correct | wrong | unknown | precision |
| --- | --- | --- | --- | --- | --- |
| directory_site (thegioithethao, datsan247) | 133 | 131 | 0 | 2 | 100% |
| osm | 100 | 61 | 0 | 39 | 100% (pins unknown) |
| web_page (Common Crawl) | 38 | 0 | 37 | 1 | 0% |

| existence | venues | football venue | not | precision |
| --- | --- | --- | --- | --- |
| corroborated | 1 | 0 | 1 | 0% |
| single_source | 91 | 83 | 8 | 91.2% |
| stale | 5 | 0 | 5 | 0% |
| from directory listings | 44 | 44 | 0 | 100% |
| from OpenStreetMap | 39 | 39 | 0 | 100% |
| from web pages | 14 | 0 | 14 | 0% |

What this says:

- **Corroboration is untested by real data, and its one case was wrong.** After the automatic
  merges, 661 of the 662 Hanoi venues rested on one source family. The matcher holds
  OpenStreetMap / directory pairs for operator review (21 held), so the same pitch listed by
  both stays two venues (two of them are in the sample: g009/g080, g020/g079). The only
  corroborated venue is a futsal turf product page that one flooring company publishes on two
  of its own sites (`bongban.com.vn`, `bongro.com.vn`): two hosts, slightly different menus,
  so two families and two evidence hashes. All four of its corroborated facts are wrong.
  Corroborated precision cannot be gated on four facts from one venue; the test gates it once
  20 corroborated values are labelled.
- **Single-source values from listings are reliable; open-web pages are not.** Every value a
  directory listing or an OpenStreetMap object stated was right (coordinates aside), and every
  value taken from a web page found through Common Crawl was wrong: product pages, charity
  project posts, news articles, a hospital in another province. Their phones are the sites'
  hotlines, their "closed" statuses come from headlines.
- **`stale` marks junk here**: the five stale venues are news pages with old dates.
- **Conflicts did not occur**, so their precision and recall are not measured yet.

Recall of corroboration is 0% (no correct value was corroborated). The CI floors are 85% for
single-source values and for single-source existence.

## Multi-sport venues (ADR 0058)

Nine venues from zidosport.com (g101-g109, stratum `directory_multisport`) were added on
2026-12-23: detail pages drawn at random (seed 41) from the site's sitemap by sport word, covering
tennis, badminton, pickleball, table tennis, basketball, volleyball and football. Their facts per
sport are labelled like any other value. Coordinates are unknown, as before; opening hours of
00:00 to 23:59 are labelled unknown, because they look like a default for missing hours.

The site's parser reads the page's structured data and the labels were read from the same pages,
so 100% here says the parser does not misread. It does not say the listing is true on the ground.
The tables under Results are the first 100 venues; the current ones are in the CI log. Exa pages
are not in the set yet: a sample must be labelled before the source can leave probation.

## Origins, probation and organisations (ADR 0048)

Every observation in the fixture carries the registry source that produced it (`origin`:
`osm_extract`, `thegioithethao`, `datsan247`, `commoncrawl`). The eval prints two reports:

- **Every source**, with precision per registry source. Leading values by origin: thegioithethao
  131/131 correct, osm_extract 61/61 (39 unknown, mostly coordinates), commoncrawl 0/37.
- **Published**: sources below the gate on probation. A registry source with at least
  `minLabelledForOriginGate` (10) labelled values and precision below `originGatePrecision`
  (85%) is put on probation in this report, and the test fails unless the registry
  (`packages/crawler/config/sources.json`) has it on probation too. With Common Crawl on
  probation, 16 venues only it knows are unpublished (14 labelled not a venue, 2 unclear, none
  a real venue), and single-source precision of what is published is 192/192 (existence 83/83).

To take a source off probation, label a new sample of its pages (the method above), add it to
the fixture and change the registry when its precision reaches the gate.

The g001 pair (one company's turf page on two domains, the set's one corroborated venue) is now
one witness twice over: the pages are on probation, and the mirror rule (same path, shared
number) joins them as one organisation.

## The LLM judge

The fixture-recorded responses in the tests check the plumbing (quote validation,
observations, budget), not the model's accuracy. The model is measured on production data with
`judge --golden [--limit <n>]` (ADR 0045 amendment, `docs/engineering/deployment.md` 11.6): each
golden venue is found in the live database by its sources' references, the judge reads that
venue's stored snapshots in a dry run (nothing recorded), and its accepted answers are compared
with these labels. A `supported` answer on a value labelled wrong is a judge error (it should
have refused); a `contradicted` or `outdated` answer on a value labelled wrong is an error
caught. Venues the database no longer holds are listed as not found. Answers are cached, so
the evaluation can be resumed after the free tier's daily cap without paying twice.
