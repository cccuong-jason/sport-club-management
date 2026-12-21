# 0054. Map-first Games page (plan)

- Status: Proposed (owner decision of 21 Dec 2026 on the direction; to be built as the slice
  after the match-card gallery, not in PR #51 or #52)
- Date: 2026-12-21
- Relates to: [0027](0027-discovery-read-side.md) (discovery),
  [0051](0051-player-first-shell-and-multi-sport-brand.md) (player-first web),
  [0052](0052-sports-and-game-formats-on-match-posts.md), [0053](0053-games-individual-players-join.md)

## Context

Players pick a game by place first: "what is on near me tonight". The Games page today is a card
list sorted by kick-off. The owner wants it map-first.

## Decision

### Screen

- Desktop: split view, map and card list kept in sync (moving the map refilters the list,
  hovering or focusing a card highlights its pin).
- Mobile: full-screen map with a draggable bottom sheet holding the list (peek, half, full).
- Pins are clustered per venue: the sport icon and the number of open games there. Tapping a pin
  highlights and scrolls to its cards; a venue with several sports shows the most frequent
  sport's icon and the total.
- The match cards are the ADR 0051 cards, unchanged; the map is a second way into the same list.
- Keyboard and screen-reader users get the list as the primary control; the map is an
  enhancement (pins are buttons with labels, the list never depends on the map).

### Location and privacy (PDP, Decree 13)

- The browser's geolocation, only after the player agrees in the browser's own prompt, and only
  on the client: the position is rounded (about 1 km, three decimals) before it is put in the
  query, and it is never stored server-side or in analytics.
- When it is refused or unavailable: an area picker (province, then district or ward, from the
  official ward list of ADR 0046) sets the map instead.

### Map stack

- **MapLibre GL JS** (BSD-3-Clause), loaded only on the Games page as a client island, so the
  other pages keep their bundle budgets.
- **Tiles: OpenFreeMap** to start (free, no key, OpenStreetMap data with attribution shown).
- **Later option: Protomaps PMTiles** for Vietnam hosted on our Cloudflare R2 (one static file,
  range requests through the edge Worker), when traffic or control calls for it.
- **Never `tile.openstreetmap.org`** for production traffic (its usage policy forbids it).
- Attribution ("(c) OpenStreetMap contributors" and the tile provider) is always visible.

### Data and API it needs

1. **Bounding-box open-game search**: `OpenMatchQuery` accepts a point and radius today; add the
   box corners (`minLat`, `minLng`, `maxLat`, `maxLng`) with the same rules and codes as venue
   search (`invalid_bbox`, `bbox_too_large`), keeping sport, format, level and time filters.
2. **Per-venue aggregation**: one row per pin for the box: venue id (or the rounded position of
   a free-text venue), position, venue name and trust status, count of open games, counts per
   sport, the soonest kick-off. A new discovery read and its API route, so the map does not
   page through every post to draw pins. Built as `searchOpenMatchPins`
   (`GET /v1/discovery/match-pins`, ADR 0055) for team match posts.
3. **Posts without a position**: a post with a free-text venue and no location cannot be
   pinned; it stays in the list under "no location yet". Encouraging hosts to pick a directory
   venue (which has a position) fixes most of these.
4. **Games for individual players** (ADR 0053), once built, join the same pins and list. Their
   pins are `searchOpenGamePins` (`GET /v1/discovery/game-pins`), with the same base fields as
   the match pins.
5. **Area picker data**: provinces, districts and wards with a centre and bounds (the ADR 0046
   ward list plus OSM outlines already carry them).

## Consequences

- One new client dependency (MapLibre, about 200 KB gzip, Games page only) and a tile provider
  dependency (OpenFreeMap, no key). The bundle baseline for `/games` will rise; it gets its own
  budget line.
- Two new discovery reads with tests (box search, pin aggregation), both on the existing RLS
  rules for public open posts.
- No server-side storage of player positions anywhere.
