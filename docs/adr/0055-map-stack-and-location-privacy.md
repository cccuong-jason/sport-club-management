# 0055. Games map: map stack, pins and location privacy

- Status: Proposed (built in the PR stacked on #51; owner review)
- Date: 2026-12-21
- Relates to: [0054](0054-map-first-games-page.md) (the plan this implements),
  [0027](0027-discovery-read-side.md) (discovery reads), [0046](0046-ward-gazetteer-jsonb-decoding-and-one-pin-rule.md)
  (ward list), [0051](0051-player-first-shell-and-multi-sport-brand.md) (match cards),
  [0053](0053-games-individual-players-join.md) (games for individual players)

## Context

ADR 0054 set the direction for a map-first Games page: split view on desktop, bottom sheet on
phones, pins per venue, MapLibre on OpenFreeMap, location only on the client. This ADR records
how it was built, the choices the plan left open, and where the build differs from the plan.

## Decision

### Map stack

- **MapLibre GL JS 6.23.0**, pinned exactly (BSD-3-Clause; its dependencies are listed in
  `docs/third-party.md`). It loads only on `/games`, as a `React.lazy` island after hydration
  (`components/games-map/MapCanvas.tsx`); its web worker is a separate asset
  (`setWorkerUrl`). `/games` first-load JS stays within the app budget (239.8 of 240 KB), so it
  needs no budget line of its own; the map chunk (about 270 KB gzip, plus the worker) loads
  after the page is usable.
- **Tiles: OpenFreeMap** vector tiles (`tiles.openfreemap.org/planet`, OpenMapTiles schema, no
  key) and its glyphs. **Never `tile.openstreetmap.org`.** A unit test fails if the style names
  any host other than OpenFreeMap.
- **Our own style** (`lib/map-style.ts`), built at runtime from `--map-*` tokens in
  `styles/tokens.css` (light and dark), so the map follows the theme without colour literals:
  land, water, parks, buildings, roads and boundaries in muted tones, labels for places, roads
  and water, no POIs, so the sport-coloured pins carry the colour. Labels read `name` (OSM's
  Vietnamese names); English readers get `name:en` where it exists. The style is rebuilt when
  the theme class on `<html>` changes.
- Attribution (OpenFreeMap, OpenMapTiles, OpenStreetMap) is always on the map (compact control,
  above the date strip or the sheet).

### Pins, clusters and the popup

- **One pin per place** (`searchOpenMatchPins`, `GET /v1/discovery/match-pins`): a directory
  venue (`v:<venueId>`), else the post's own position rounded to 4 decimals (`p:<lat>,<lng>`).
  It carries the count of open games, the count per sport, the soonest game and whether any game
  there fits the viewer club's level. Pins and the list share one set of filters
  (`openPostConditions`), so they always agree.
- **Floodlight look** (owner, 21 Dec 2026; DESIGN.md section 9): the basemap is page surface and
  follows the theme (dark is the night stadium); pins, clusters and the popup are night objects
  in both themes, like the match cards.
- The pin shows the sport colour and icon of the most frequent sport and the count (LED digits);
  a **lime ring** when a game fits the viewer's level. As on the card list (ADR 0051), a club whose level
  is still provisional sees no fit claims at all.
- **Pulse = closing soon.** The plan asked for a pulse when a game starts within 2 hours, but a
  team match can only be taken until 3 hours before kick-off (`MATCH_RULES`), so no listed game
  ever starts within 2 hours. The pin pulses instead while its next game's accept cut-off is
  less than 2 hours away. There is no pulse under `prefers-reduced-motion`.
- **Clusters** below zoom 13: greedy screen-space grouping (60 px, MapLibre's 512 px tiles),
  recomputed per zoom step, not per pan. A cluster shows the total and up to four sport dots;
  clicking it zooms to its places.
- The **popup** is a compact scoreboard of the place's next game (host, kick-off, fee per team)
  and "N games here", with a button that moves focus to the place's first card. The map pans so
  the popup clears the search field, chips and sheet.

### Layout and state

- **The URL holds the state**: `box=minLat,minLng,maxLat,maxLng`, `sport`, `day`. The page is a
  server component: it reads the URL, loads the pins and the list (the ADR 0051 `MatchCard`,
  unchanged), and renders both, so the list works without JavaScript and a view can be shared.
  The map island changes the URL with soft navigations (`router.replace`); the map itself stays
  mounted.
- The server loads the view box grown by a quarter on each side (at most 2 degrees a side, the
  API limit), so short pans need no new request. Panning past it shows "Search this area";
  after a place search or "near me" the map searches by itself. Wider than 2 degrees, the pill
  says "Zoom in to see games".
- Panning filters the list to what is in view without a request (cards outside are hidden), and
  hovering or focusing a card lights its pin and the other way round.
- **Games with no position** (free-text pitch) cannot be pinned. They are listed after the
  map's games under "Not on the map", whatever the map shows (`placement=unplaced` on the
  open-match query), and the header counts them.
- Filters are server-rendered links (sport chips, a 14-day date strip on desktop, a day select
  on phones); the island turns a click into a soft navigation that changes that one filter and
  keeps the view.
- **Phones**: full-screen map and a bottom sheet with three stops (peek, half, full). The handle
  is a button: Enter steps up, arrows move a stop, `aria-expanded` says whether it is open;
  focusing a game inside a peeking sheet opens it; an empty result opens it to half so the way
  out (zoom out, other days, other sports, create) is visible.
- **Search field**: cities as quick picks, then wards (the ADR 0046 ward list, accent-insensitive)
  and directory venues near the map centre (`GET /v1/discovery/places`, and
  `/api/games/places` for the web). No free-text game search.

### Location privacy (PDP, Decree 13)

- **Only when asked.** Geolocation runs only when the player taps "Near me" or the locate
  button, and only then does the browser prompt. It is never requested on page load.
- **Rounded on the client, twice.** The position is rounded to 3 decimals (about 110 m) for the
  "you are here" dot, which lives only in the browser's memory. The map centres on the
  position rounded to **2 decimals (about 1.1 km)**; that coarse point is the only thing that
  can reach a URL or a query (ADR 0054 called 3 decimals "about 1 km"; it is about 110 m, so the
  build rounds to 2 for anything that leaves the browser).
- **Never stored or logged by us.** The server sees only a map box, like any other view; it
  does not keep it. Place search sends the map centre rounded to 2 decimals.
- **Not in analytics or error reports.** The view box is in the URL, and PostHog captures URLs
  (`capture_pageview: 'history_change'`). The browser SDKs now drop `box`, `lat` and `lng` from
  every event before it is sent (`lib/url-privacy.ts`: PostHog `before_send` plus its own URL
  masking, Sentry `beforeSend`, `beforeSendTransaction` and `beforeBreadcrumb`). Server-side
  access logs (Caddy, the edge Worker) still see request URLs; they hold no position finer than
  the coarse view a player chose to look at.
- **Fallbacks.** Refused or unavailable: a message and the place picker (cities, wards, venues)
  open instead. The first view is the club's home area from its discovery profile (rounded to
  2 decimals) when the viewer has a club with one, else central Ho Chi Minh City.

## Consequences

- `maplibre-gl` is a new client dependency with 24 transitive packages (all permissive); OpenFreeMap
  is an external service with no key and no SLA. Moving to self-hosted Protomaps PMTiles (the
  ADR 0054 option) changes `MAP_TILES_URL`, `MAP_GLYPHS_URL` and `MAP_HOSTS` only.
- `/games` is at the edge of its bundle budget: client code added to the shell or the layout will
  push it over. The map island, the cluster code and the popup are already outside first load.
- New contract surface: `OpenMatchPin*`, `MapPlace*`, `DISCOVERY_LIMITS.matchMaxBoxDeg` and the
  `placement` filter; ADR 0053 games will add their own pins with the same base shape, so the map
  can merge both.
- E2E stubs the tile host; the screenshots in the PR use the live tiles.
