# 0021. Crawl sources: what we fetch, how politely, and what we keep

- Status: Accepted
- Date: 2026-12-03

## Context

Venue facts come from public sources with different terms: OpenStreetMap (ODbL, a shared free
Overpass service), Google Places (paid, terms limit storage), venue websites (robots.txt), and
social networks and directories (terms that mostly forbid automated access).

## Decision

- **Identity.** Requests use a generic User-Agent, `<brand id>-crawler/<version>`, with an
  optional `+<url>` (`CRAWLER_CONTACT_URL`) that the owner chooses. It never contains a person's
  name, email or account.
- **Pacing.** Minimum spacing per host, shared across workers (`crawl_host_slots`): 10 s for
  Overpass, 2 s default, 150 ms for the Places API. Waits longer than 60 s give the job back to
  the queue (`rate_limited`). Every request has a timeout and a size cap.
- **osm.** One Overpass query per area (`leisure=pitch|sports_centre` with
  `sport~soccer|futsal`, `out center meta`), mapped without an LLM (`osm-v1`). Editor identities
  (`user`, `uid`, `changeset`) are removed before the response is stored. `observedAt` is the
  element's last edit. Unnamed pitches are skipped. Attribution: OSM data is ODbL; anything we
  publish from it must credit OpenStreetMap contributors (UI work, later).
- **google_places.** Places API (New): text search per grid cell and keyword (ids only, field
  mask `places.id,nextPageToken`, up to 3 pages), then place details with a field mask. Without
  `GOOGLE_PLACES_API_KEY` the source is disabled with `source_not_configured`. Review text and
  authors are dropped before storage; only review dates and ratings are kept, used as recency
  signals ("open" observed at the newest review date, confidence 0.5 within 90 days, 0.3 within
  a year). Google's terms limit storing Places content (place ids may be kept; most other fields
  may be cached briefly only). The venue truth service, not the crawler, decides what is kept and
  for how long; this needs the owner's review before Places runs in production.
- **web_page.** Seed URLs per area and websites found on Places. robots.txt is honoured unless
  `CRAWLER_RESPECT_ROBOTS=false` (a missing or forbidden robots.txt allows; a server error retries).
  Only HTML and plain text pages; images that look like price boards are fetched with the page
  (JPEG/PNG/WebP). `publishedAt` comes from page metadata when present.
- **facebook_page, tiktok, directory_site.** Stubs that report `source_not_implemented`. Each
  needs its own decision first (official APIs, partnerships or manual entry; terms forbid
  scraping), recorded in a new ADR before any code.
- **Snapshots** are evidence for audits and re-extraction, stored privately: local disk under
  `.data/crawl` (`CRAWL_STORAGE_DIR`) or a separate private R2 bucket (`CRAWL_R2_*`), never the
  public uploads bucket. Keys are content addressed.
- **Areas** (`config/areas.json`) are bounding boxes (optionally polygons) split into grid cells
  for Places search; the current boxes are approximate and marked so. Search keywords and the
  normalizer vocabulary are config JSON (`config/keywords.vi.json`, `config/vocabulary.vi.json`),
  stored as ASCII with escapes per ADR 0013 (on its branch).

## Consequences

- From the development host, Overpass answers HTTP 406 to every request, including its status
  endpoint; the run then ends `failed` with `upstream_rejected`. The OSM fixtures are hand-built
  in Overpass's response format. `OVERPASS_URL` can point at another Overpass instance the owner
  chooses; the crawler does not rotate User-Agents or mirrors to get past a refusal.
- Adding a source is an adapter (`discover`, `fetch`, `map`) plus fixture tests.
