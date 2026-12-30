# 0067. Areas by their real outline, and directions from our own router

- Status: Proposed (owner asked for both, 26 Dec 2026)
- Date: 2026-12-26
- Builds on: ADR 0038 (the cached OSM extract), 0046 and 0047 (the ward list and OSM's ward outlines), 0055 (the map)
- Amends: ADR 0055, "Location privacy"

## Context

The Games map framed an area as a box, so a list "in" a ward also held games across the street. It showed no way to
a pitch: a link opened Google Maps. The owner wants the ward itself on the map, and the way from the player to the
pitch, without sending anybody's position to another company.

## Decision

### Outlines

- **Source.** Every ward, commune and special zone of July 2025 comes from OpenStreetMap's boundary relations in the
  Geofabrik extract the worker already keeps. A **province is put together from its own units**: the edges exactly one
  of them uses. The extract's province relations run far out to sea and are not read.
- **No guessed shapes.** A unit OSM has not drawn has no outline: the API answers `null`, and a client frames the place.
  In the extract of 9 Dec 2026 two of 3,321 have none: Hoang Sa (20333) and Hung Long (27628). Hung Long is a gap that
  all its neighbours have drawn around, and only one province there misses a unit, so the gap counts as Ho Chi Minh
  City's land; the commune itself still has no outline, because nothing in OSM names it.
- **Units of one name.** Five pairs of units share a name and stand in both provinces' boxes. They go to the province
  whose uniquely named units they share the longest border with. That also corrected four units the older rule had
  swapped or left out.
- **Neighbours fit exactly.** Borders are cut into arcs on OSM's own node ids, wherever the set of areas along them
  changes, and each arc is simplified once (8 m for units, 60 m for provinces). Checked on the whole country: no edge
  belongs to three units, and every inland province joins into one ring without slivers. The same arcs give each
  unit's neighbours, longest border first, and the faint lines around it.
- **Size** (gzip): units 4.4 KB in the middle, provinces 7.7 KB, at most 30 KB (Quang Ninh). Two units miss the aim of
  15 KB: 11914 (20 KB) and 25378 (16 KB). Ha Long's smallest rocks are left out, largest islands first.
- **Frame.** An area's box to look at leaves out far islands under 5% of its land, so Con Dao does not turn Ho Chi Minh
  City into a dot. The outline keeps them. Phu Quoc and Truong Sa stay in their provinces' outlines.

### Stored in Postgres

One table, `map_areas`: a row for each of the 3,355 areas by GSO code, its outline a PostGIS geometry (nullable). The
worker's job `area_outlines_refresh` looks every hour and rebuilds it, in one transaction, when the cached extract is
another one (about 40 s and 1.6 GB in the worker, once a month). Before the first download the names are there without
outlines.

An object store was the other choice. Postgres won: the web and the API already read it, it is backed up, a self-hosted
machine needs no bucket, readers never see half a version, and the same geometry answers "which games are inside".
Outlines are not committed to the repository.

### Reading them

| Endpoint | Answer |
| --- | --- |
| `GET /v1/map/areas[?province=]` | the 34 provinces, or the units of one: names, frame, small drawing |
| `GET /v1/map/areas/{code}[?v=]` | outline, faint lines, neighbours; cached for good when `v` is its version |
| `POST /v1/map/routes` | the way to a game or venue |

The web app has the same three under `/api/map/`. All are public with the budgets of the other public reads. Codes are
two or five digits; anything else is refused before a read. The game and match-post searches take `area`, a code: only
what stands inside the outline, not its box.

### Directions: Valhalla on our own machine

An optional service in the self-host stack, off by default (`selfhost/router.sh on`), pinned by digest, no host port,
with memory and CPU limits and a health check. It builds from the extract the worker already has.

| | Valhalla 3.9.3 | OSRM |
| --- | --- | --- |
| Motorbike | `motor_scooter` profile, built in | car, bicycle and foot profiles; ours to write and keep |
| Memory to serve Vietnam | about 140 MB (graph mapped from disk) | whole graph in memory, or mapped with slower answers |
| Building | 2 to 3 minutes, peak 5.4 GB counting mapped files | not measured |
| Disk, image | 0.4 GB graph, 249 MB compressed image | not measured |
| Street names | OSM's, in Vietnamese | the same |
| Licence | MIT | BSD-2-Clause |

Valhalla's numbers were measured here on the real extract; OSRM's column is from its documentation. The motorbike
profile decided it: most players come by motorbike, and Vietnam keeps motorbikes off some roads and on others.

- An answer holds metres, the line, and up to six main roads in order. Pieces under 4% of the way (at least 100 m) and
  unnamed ones count with the road before them, so the metres still add up. **No minutes**: we cannot stand behind them
  (amended by ADR 0075 for the meeting point, which says "about").
- The caller names a game or a venue; the server looks its position up, by the caller's own right to see it. So this is
  no open router for other people's trips.
- Without a router, or when it takes longer than 3 s, the answer is 503 `router_unavailable`. The app then has no line
  and keeps "Open Google Maps".

### The player's position (owner decision, 26 Dec 2026)

ADR 0055 kept the position on the device. Directions need it, so it may now go to **our own server**, under all of these:

- only when the player taps "Directions"; nothing is sent before that. A page opened on a link to the way
  (`/games?to=`) waits for a tap too;
- rounded in the browser to 3 decimals (about 110 m). The server **refuses** finer positions instead of rounding them,
  so a client that forgets is noticed at once;
- in a request body, never in an address, because access logs and Valhalla's own log hold addresses;
- used for that one answer: not in a query, a cache, a log, an error or a table. The Sentry SDKs on both servers are
  told to take no request bodies (their default was to take them);
- without a position the way starts at the middle of the picked area, and the screen says so.

Google Maps gets the destination only.

### On the Games page

- **The chosen area is in the address**, by its GSO code: `/games?area=27043`. It replaces the box, can be shared, and
  says nothing about the player. Old `?box=` links work as before; an unknown code opens the usual map. Choosing an
  area is a step the browser's Back undoes; a filter or a moved map is not.
- **The map** dims everything outside, draws the border in the brand's red on white and the neighbours' borders
  faintly, and frames the area clear of the search field and the sheet. The border is said in words too, with the
  neighbours' names. Numbered quarters ("khu pho") are off the map: there are thousands and nobody searches by them.
- **The list** is the games inside the outline, wherever the map is moved. A ward shows them as rows, a city keeps the
  sport cards. An area without games says so and leads to its city.
- **The picker** draws every ward by its own shape, those with games first. All 34 provinces can be chosen.
- **Credits**: one line of our own names OpenFreeMap, OpenMapTiles and OpenStreetMap with links, always open, under
  the markers. It replaces MapLibre's folding button on this map (ADR 0055).
- **Directions** open over the list, from the place or from the game's page (`/games?to=<game>`, only with a router).
  The browser's Back closes them. The ball stands beside the end of the line, on the side that hides least of it. "At the venue" shows what the organiser picked for the game and nothing else.
- All of it is in the map's lazy chunks or drawn on the server; `/games` stays inside its 240 KB.

### OpenStreetMap's licence

The outlines and the road graph are databases derived from OSM (ODbL 1.0). They stay in a table and files of their own,
apart from club data. Every answer carries "© OpenStreetMap contributors" with the licence, and the map shows it. ODbL's
share-alike covers the derived database: whoever asks for our outlines gets them under ODbL. The public endpoints and
the build code in this repository are how we meet that.

## Consequences

- The worker needs about 1.6 GB for under a minute when the extract changes, inside its present limit. That work runs in
  its main process, so other jobs wait for it.
- With the router on, the stack may use 0.25 CPU and 512 MB more than the 4 CPUs and 12 GB of ADR 0049, and a build
  1.5 CPUs and 6 GB for a few minutes. Building is a command, not a timer: the owner picks the moment.
- Roads change slowly; a new graph every few months is enough.
- Hoang Sa has no outline in our source. Da Nang is drawn without it, which is a sensitive omission: the owner decides
  whether to add the official outline from another source.
