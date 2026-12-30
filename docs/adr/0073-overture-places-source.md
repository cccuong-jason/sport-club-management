# 0073. Overture Places as a venue source, on probation

- Status: Accepted (owner approved the import 31 Dec 2026; the source ships switched off)
- Date: 2026-12-31
- Builds on: [0035](0035-crawler-vietnam-scope-and-keyless-sources.md) (Vietnam only, source
  registry), [0038](0038-dataset-sources-osm-extract-and-common-crawl.md) (dataset sources),
  [0046](0046-ward-gazetteer-jsonb-decoding-and-one-pin-rule.md) and [0047](0047-ward-mapping-from-resolutions-and-osm-ward-outlines.md) (wards and
  their outlines), [0048](0048-source-independence-probation-and-matcher-recall.md) (independence,
  probation), [0058](0058-multi-sport-venues-exa-and-extraction-v2.md) (sports)

## Context

OpenStreetMap knows many pitches in Vietnam but few of their names, phones and websites. Overture
Maps publishes a monthly open dataset of places as GeoParquet in a public bucket. It has names and
phones for many small venues, and it also has shops, clubs, classes, duplicates and closed places.

## Decision

### 1. A dataset source, off by default

Registry row `overture` (adapter `overture`, `robotsPolicy: dataset_download`, `trust: probation`,
`enabled: false`). The shape is `osm_extract`'s: the release is read once, each province gets one run
and one stored document per release, and every observation points at that document. A record that
leaves the release is `not_seen` (kept, never deleted). A record that is still in the release but
that we stopped keeping, for example because its confidence fell, is not `not_seen`.

`overture_refresh` runs on the 25th of each month at 03:00 and does nothing while the row is off.
Overture publishes in the third week of a month and keeps a release for at most 60 days.

### 2. Reading only Vietnam

- The public STAC catalog names the newest release and the box of each part file. No credentials.
- Of the parts that touch a ward outline we read the footer by byte range, then the row groups
  whose own box touches an outline, and of those only the columns we use. E-mail addresses are not
  requested at all.
- Limits: 1 GiB per release, 20 minutes, two row groups in memory at once, no group over 100,000
  rows, one reader at a time (lock file). Only the catalog's and the bucket's host are ever asked.
- Measured on release 2026-12-16.0: 226 MB read for 2.0 million records in about 2 minutes. With
  the Node heap capped at 384 MB it completes at 568 MB resident, 349 MB of it the ward outlines
  that were already loaded.
- The result is one JSON file (about 1.4 MB) in `CRAWL_CACHE_DIR/overture`. The file of the
  release before it is deleted. Of dropped records only the id and a count per reason are kept.

New dependency: `hyparquet` 1.35.3 (MIT, no dependencies). Zstandard comes from Node itself
(`zlib.zstdDecompressSync`, Node 22.15 or newer; the worker image has 22.23). Without it the source fails
with `zstd_unsupported`.

### 3. What is a venue

`packages/crawler/config/overture.json` holds the words (Vietnamese and English) and category ids;
`classify.ts` holds the order of the questions:

1. The name says it is something else (shop, builder, federation, golf...): dropped with that reason.
2. The name says a sport and a place to play it: a venue. The category does not decide, because the
   categories of small places are often wrong. In a shop or food category the name must start
   with it, since "Phone shop - Pitch X" says what it is next to.
3. The name says a sport only: a venue when the category is a court, a field, a stadium or a sports
   facility. Football and futsal always need the word for a place: teams and classes carry the
   sport's name too.
4. The name says a place only: a venue when the category is the court or field of one sport.
5. Anything else is `unsure`, and unsure is not a venue.

A name that starts with a trade (a seller of artificial grass, a firm that says which pitch it is
next to) is dropped with that reason. A record whose address says that its own map is wrong is held
back (`pin_wrong`): the pin decides ward and matching. Comparing the district of the address with
the ward of the pin was looked at and not built: the resolutions behind our ward mapping name the
former district for only 968 of 10,565 units.

Records under 0.6 confidence, marked permanently closed, or outside every ward outline are dropped. The
province and ward come from the outlines (ADR 0047), never from a box. Without the outlines the
source does not run (`outlines_missing`), so `osm_extract` has to run once first.

### 4. Licences

Overture states the licence of each record source, and every record carries its own list. Read on
31 Dec 2026 at docs.overturemaps.org/attribution/ and docs.overturemaps.org/guides/places/:

| Record source | Licence | In our Vietnam read |
| --- | --- | --- |
| Meta, Microsoft, PinMeTo, Uberall, OpenTravel, DAC, Krick, RenderSEO, BrightQuery, Birdeye | CDLA-Permissive-2.0 | Meta almost only |
| Foursquare | Apache-2.0, with a NOTICE file | a few |
| AllThePlaces | CC0-1.0 | none kept so far |

- A record is dropped when any of its sources, those of a single property included, has another
  licence or none (`licence`). The allowed list is config.
- CDLA-Permissive-2.0 allows use, change and sharing. Whoever shares the data itself must make the
  agreement text available; it puts no terms on results made with the data. Apache-2.0 asks to keep
  the notices and to say that the data was changed.
- **Attribution line:** "Overture Maps Foundation", linked to
  <https://docs.overturemaps.org/attribution/>, which names every source with its licence. It stands
  on every venue page that uses the source (`SOURCE_LICENCES`). The stored documents keep each
  record's sources and licences.
- **Joining with OpenStreetMap (ODbL).** Overture says its Places hold no OpenStreetMap data and that
  joining them to it is permitted, and that the result may have to carry the ODbL if it is a
  derivative database. ODbL 4.4 asks that a derivative database used in public is offered under the
  ODbL, and 4.6 that we offer the database or the changes on request. OSMF's guideline on layers
  treats records of one kind of feature that were matched or completed by comparison with OSM as
  such a database. Our venues are matched and merged with OSM, and that was true before this source. So we
  assume the merged venue data falls under share-alike. The permissive licences above do not
  prevent that. We keep every fact with its source, so the OSM-derived part can be separated and
  offered. This is our reading and not legal advice; the owner should have it checked.

### 5. Personal data

A phone number is kept only as the published contact of a venue we keep. We ask for no e-mail
addresses. People also write their own name, number and adverts into the texts of a place, so
(`overture/contact.ts`, words in `config/overture.json` under `text`):

- An address that holds a phone number, an e-mail address, a link, a contact word, a person's title
  (coach, teacher, Mr) or an offer of lessons is dropped whole, never trimmed: what is left could
  still name the person. Only the kind of thing it held is kept.
- A name that holds any of these holds the record back (`contact_in_name`).
- A phone number that any record's name or address ties to a person is taken off every place.
- A website or social page with a phone number, an e-mail address or a person's title in it is
  dropped. A social link is kept only when it is a page: profiles, groups, events and posts are not.
- Ids and categories are kept only when they look like one.

All of it happens when the release is read, before anything is stored, so the cached file, the stored
documents, the observations and the sample never hold such a text. The rules know titles and
contact words, not names: a person's name without either stays unseen. A venue's number may still
belong to a private person who runs it, as with every directory. Retention and removal are the
same as for the other sources (ADR 0034), and Overture is not a contact source for claim codes
(ADR 0030).

### 6. One origin, and only a filler

- Every Overture record is one family, `overture`, whoever is behind it. Next to a Facebook page it
  joins that page's family, because Meta is behind nearly all records. It never makes two Facebook
  pages one.
- `fillOnlySources: ['overture']` in the truth config: where any other source states a fact,
  Overture's value counts only when it agrees, and then as support for the value already there. It
  never replaces a value, not even its spelling, and never turns one into a conflict. Where nobody
  else states a fact, Overture's value fills it. Being listed again each month is no sign of
  activity next to other sources.
- Matching with existing venues is the existing matcher (ADR 0037, 0048), unchanged.

### 7. Probation

As in ADR 0048: a venue only Overture knows is stored, not published. On a venue others know,
its facts are stored and add nothing yet, the fills included. Two leaks were closed for this:

- The alternative names of a venue page no longer include names from a source on probation. This applies to
  every source on probation, Common Crawl too.
- A venue page neither credits nor counts a kind of source that is on probation altogether. For
  this `scm_app` may read `candidate_source` and `trust` of `crawl_sources` and nothing else of it.

The owner judges a random sample of 100 kept places (fixed seed). When it passes, a change of
`trust` to `trusted` in `config/sources.json` (a PR; `trust` is not a switch in the portal) lets the next
nightly recompute publish the venues.

To start the import on probation: `osm_extract` has run once, switch `overture` on in the ops portal and
restart the worker (it reads the registry when it starts). The next 25th does the first import,
or `crawl --area provinces --source overture` does it at once.

## How to try it

```
CRAWL_CACHE_DIR=... pnpm --filter @scm/worker crawl --area provinces \
  --sources osm_extract,overture --dry-run --sample /path/outside/the/repo/sample.csv
```

A dry run uses an in-memory database, so nothing is written to ours. It prints counts per province
and sport, what the matcher answered, drops by reason, and which gaps would be filled. "Matched" means matched
against the sources in the same dry run, not against the production database. The sample has no
phone column and an empty verdict column.

## Consequences

- Real names and phones for venues of seven sports, mostly in the large cities. How many of
  the numbers still work is unknown.
- The rules prefer missing a venue over adding a shop. Clubs filed under "sports league" and most
  football places without the word for a pitch are left out.
- Changing the rules reads the release again: the cache key holds a hash of the config and the sport
  words, and a version to raise when the code changes (`OVERTURE_RULES_VERSION`).
- Overture ids are meant to be stable but change when records are matched again. Such a venue is
  `not_seen` under the old id, and the matcher joins the new one by name, place or phone.
- Going back from `trusted` to `probation` hides the venues only Overture knows, but values it filled on
  other venues stay: `venue_facts` rows are replaced, never deleted (as for every source, ADR 0048).
- Observations are append-only and carry the release date, so each month adds the kept facts
  again.
- One venue often has several records, with pins kilometres apart. The matcher joins pins within
  400 m and never merges precise pins further apart, so 44 pairs of one release became two venues.
  While the release is read, records with one name in one province are one place when they have the
  same address, or share a number and have no second address or pins within 3 km
  (`overture/duplicates.ts`). The one that says more is kept, and we cannot tell whose pin is right.
  An address behind a name is cut when the record's own address repeats it.
- With `venue_dedupe` on, the pairs that are left meet the same matcher as all others; doubtful pairs go
  to the review queue.
