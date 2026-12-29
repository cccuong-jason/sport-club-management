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
- Attribution (OpenFreeMap, OpenMapTiles, OpenStreetMap) is always on the map (above the date
  strip or the sheet; on the Games map one open line of our own since ADR 0067).

### Pins, clusters and the popup

- **One pin per place** (`searchOpenMatchPins`, `GET /v1/discovery/match-pins`): a directory
  venue (`v:<venueId>`), else the post's own position rounded to 4 decimals (`p:<lat>,<lng>`).
  It carries the count of open games, the count per sport, the soonest game and whether any game
  there fits the viewer club's level. Pins and the list share one set of filters
  (`openPostConditions`), so they always agree.
- **Look: visual system v5** (owner, 23 Dec 2026; DESIGN.md section 9; it replaces the
  Floodlight night objects of 21 Dec). Sharp and flat: no rounding, glow or text shadow, Barlow
  Condensed labels and numerals, colour for status only. The basemap is neutral greys in both
  themes. The map keeps the calm rules (DESIGN.md 5.1): no outlines on its controls, markers or
  popup; the popup is a small cut card built from the match card's parts and, like the cards
  (card v3), shows no money. MapLibre's own controls and attribution are squared in CSS.
- The pin is a solid foreground block with the 3 px bar of the most frequent sport (on a tie,
  the next game's), its icon and the count; a **green check square** when a game fits the
  viewer's level. As on the card list (ADR 0051), a club whose level is still provisional sees
  no fit claims at all.
- **Pulse = closing soon.** The plan asked for a pulse when a game starts within 2 hours, but a
  team match can only be taken until 3 hours before kick-off (`MATCH_RULES`), so no listed game
  ever starts within 2 hours. The pin pulses instead while its next game's accept cut-off is
  less than 2 hours away. In v5 the cue is an amber blinking square on the pin (still under
  `prefers-reduced-motion`).
- **Clusters: no two markers overlap, at any zoom** (owner, 21 Dec 2026; the interaction
  pattern of a "pin cluster" component, rebuilt in our stack with CSS transitions and our own
  glyphs). Each marker takes its drawn box (a pin 68 x 42 px from its tip, a cluster pill as wide
  as its discs and digits) plus an 8 px gap; any two that touch merge, and the pass repeats until
  none do. It runs per whole zoom step (the smallest scale in the step, so zooming in only moves
  markers apart), not per pan. There is no zoom cut-off: places on one block stay a cluster up
  to the max zoom.
- **A cluster is a block like a pin**: up to three stacked sport tiles (the cluster's top sports
  by games, each with its bar), then the total. The same check and amber squares when a place in
  it fits the viewer or closes soon. Its label is "N games at M places".
- **Clicking a cluster** zooms to the first zoom that tells its places apart, when that is below
  the max zoom. Otherwise (one block) it **fans out**: the pill becomes a close button and the
  places spring out on a circle (74 px; 84 px with 44 px tiles on phones), the first at the top,
  24 ms apart with a slight overshoot, on thin spokes. Each place is a square sport tile with its count
  when above one; hovering or focusing one shows a chip (kick-off block, name, trust, games) under
  the circle, or above the list sheet and the map attribution on phones (inside the safe area). Clicking a disc opens that place's popup and its
  cards in the list. Past seven places the fan shows six and a "More places" pager.
- The fan closes on Esc, a click on the empty map, and any move or zoom; Esc and the close
  button hand focus back to the cluster. The cluster button has `aria-expanded` and
  `aria-controls`; the discs are buttons labelled like pins, and the arrow keys, Home and End
  move between them. MapLibre's keyboard handler sees key events on the map container before
  React, so the fan listens natively and stops the keys it uses. With reduced motion the fan
  opens at once: no spring, no stagger.
- The **popup** is a compact scoreboard of the place's next game (host, kick-off; no money, like the cards)
  and "N games here", with a button that moves focus to the place's first card. The map pans so
  the popup clears the search field, chips and sheet.

### Games individual players join on the same map (ADR 0053, owner, 21 Dec 2026)

- **Both kinds, one pin per place.** The page reads the match-post pins and the game pins
  (`searchOpenGamePins`, `GET /v1/discovery/game-pins`) with the same box, sport and day, and
  merges them on the server by place key (`mergePins` in `lib/games-map.ts`): counts and sports
  added, the soonest next game (a game first at the same minute, as in the open feed). The two
  cores build the key the same way, so a game and a match post at one pitch are one pin.
- **The list** holds both, soonest first: team matches as match cards, games as their ticket
  card (`fromGame`, which links to `/games/<id>`). Each source gives one page; when a source
  has more than its page, the list stops at that source's last kick-off so it never skips a game
  (`mergeList`). Games with no position join "Not on the map". Core gains `searchOpenGames`
  (box, or `placement: 'unplaced'`; contract `OpenGameQuery`), read directly by the web page; no
  new API route (mobile clients have the open feed and the game pins).
- **Ticket mark.** A place with games paid per player shows a small ticket glyph after its count
  (Material `confirmation_number`); its label says how many, and a legend in the
  list's filters sheet (server-rendered) names only the marks on the map now. Games have no club level
  to compare, so they never light the fit ring.
- **Popup for a game:** the ticket mark instead of the host's crest, the kick-off block, the
  places left in the slot, and the format (no price, like the cards), and a link to the game's page.
- **Closing soon for a game** is its kick-off: players can join until it starts.
- **"Create game"** opens `/games/new` (a game individual players join); it linked to Teams
  before there was a web create flow.

### Team posts for captains only (owner rules, card v4 and 23 Dec 2026)

- Match posts between teams show only to a viewer who runs a team (`captainOf`: the active club
  when they are its admin, else the first club they run). Everyone sees the games individual
  players join.
- A captain gets three views, as `.chip`s at the top of the list: **All** (the default: both
  kinds, one pin per place), **Per person** (`for=me`: games individual players join) and
  **Team** (`for=team`: match posts their team could take). Team posts are read with the
  captain's `ClubContext`, and their cards offer to take the match for that team. Anyone else
  gets the games to join whatever the URL says, and no switch.
- `/games` stays the map; this replaces #51's list page and its tabs. Home's links to `/games`
  and `/games?for=team` keep working.
- The viewer's own games stay on the map and in the list, in their place (owner decision on
  #55, 23 Dec 2026): a game they hold a place in shows "You're in" and the way to its page; a
  game they organise shows no join action.
- A game the viewer holds a place in (in, offered, waiting, asked) stays until kick-off even
  once the organiser locks it, the same rule as #55's Games feed (owner, 23 Dec 2026). The open
  search no longer lists it, so the page adds it from the viewer's own games: to the list and a
  pin when it is in the box, to "not on the map" when it has no position, within the filters
  and the 14 days. Nobody else sees a locked game.

### Layout and state

- **The URL holds the state**: `box=minLat,minLng,maxLat,maxLng`, `sport`, `day`, `for`. The page is a
  server component: it reads the URL, loads the pins and the list (the ADR 0051 `MatchCard`,
  unchanged), and renders both, so the list works without JavaScript and a view can be shared.
  The map island changes the URL with soft navigations (`router.replace`); the map itself stays
  mounted.
- The server loads the view box grown by a quarter on each side (at most 2 degrees a side, the
  API limit), so short pans need no new request. Panning past it shows "Search this area";
  after a place search or "near me" the map searches by itself. Wider than 2 degrees, the status
  says "Zoom in to see games".
- **Nothing covers a pin** (owner polish, 23 Dec 2026). The search field, "near me" and (desktop)
  "create" are one flat bar; the sport chips sit under it. The camera's top padding is that band
  plus a pin's height (and, on phones, a strip for the status), its bottom padding the phone's
  peeking sheet, so the map frames its box in the space left clear. The view, and so the URL's
  `box`, is that clear space, so a reload frames the same view; the first view (no `box`) is
  1.6 times wider than tall, like the clear space, so arriving does not search again. The status
  is not a pill over the map: at rest the list header already counts what is in view, so it is
  only announced; "Searching", "Zoom in" and "Search this area" show in the side list's header on
  a desktop and in the reserved strip under the chips on a phone.
- Panning filters the list to what is in view without a request (cards outside are hidden), and
  hovering or focusing a card lights its pin and the other way round. The list is plain
  server-rendered rows (`li[data-row]` with the place's pin key and position); the map's own
  chunk keeps them in step (`list-sync.ts`), since none of it means anything before the map is
  up. That, the search box, the status, the filters sheet, the sheet's handle and "near
  me" are all lazy chunks, so the page's first load holds the list and the shell only (the
  240 KB budget).
- **Games with no position** (free-text pitch) cannot be pinned. They are listed after the
  map's games under "Not on the map", whatever the map shows (`placement=unplaced` on the
  open-match query), and the header counts them.
- Filters are server-rendered links (sport chips, a 14-day date strip on desktop) and a day
  select in the filters sheet; the island turns a click into a soft navigation that changes that
  one filter and keeps the view.
- **The list's header** is one line, "N games · <day>", with a filters button (its name counts
  the filters on). The filters sheet is a native modal `dialog` (focus kept inside, Esc closes it
  and returns focus): the day picker, the list's notes (more than 50, games not on the map) and
  the legend.
- **Phones**: full-screen map and a bottom sheet with three stops (peek, half, full). Peeking, it
  shows the header and one compact cut card: the place nearest the player when they shared
  their position (on the client only, like the dot), else the one whose next game starts
  soonest in view; tapping it opens the list at that place. It is its own lazy chunk. The handle
  is a button: Enter steps up, arrows move a stop, `aria-expanded` says whether it is open;
  focusing a game in the list of a peeking sheet opens it; an empty result opens it to half so the way
  out (zoom out, other days, other sports, create) is visible.
- **Search field**: cities as quick picks, then wards (the ADR 0046 ward list, accent-insensitive)
  and directory venues near the map centre (`GET /v1/discovery/places`, and
  `/api/games/places` for the web). No free-text game search.

### Location privacy (PDP, Decree 13)

> **Amended by ADR 0067 (26 Dec 2026):** for directions, and only when the player taps "Directions", the position goes to
> our own server, rounded to 3 decimals on the device, in a request body, and is kept nowhere. The rest below still holds.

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
- New contract surface: `OpenMatchPin*`, `MapPlace*`, `DISCOVERY_LIMITS.matchMaxBoxDeg`, the
  `placement` filter, and `OpenGameQuery` / `OpenGameList` for the map's game list. ADR 0053's
  game pins share the base shape, so the map merges both.
- The Games page runs seven discovery reads per view (pins, list and unplaced list for each kind,
  plus the viewer's level). They run in parallel; a combined pin read is the follow-up if it
  shows up in latency.
- E2E stubs the tile host; the screenshots in the PR use the live tiles.
