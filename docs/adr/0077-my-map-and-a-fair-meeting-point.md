# 0077. My map, and a fair meeting point

- Status: Accepted (owner approved both, 31 Dec 2026)
- Date: 2026-12-31
- Builds on: [0039](0039-player-card-and-peer-ratings.md) and [0053](0053-games-individual-players-join.md) (what counts as
  played), [0048](0048-source-independence-probation-and-matcher-recall.md) (venues on probation),
  [0067](0067-areas-by-their-real-outline-and-directions-from-our-own-router.md) (ward outlines, our router)
- Amends: ADR 0067, "No minutes" (for the meeting point only)

## Context

The owner approved two ideas from a prototype. **My map** fills the wards a player really played in. **A fair meeting
point** finds, for two to four people, the venue where the one who travels longest travels least.

Both touch where people live. A ward map shows somebody's neighbourhood, and the meeting point asks where each friend
sets out from.

## Decision: my map

- **What counts** is what the player card counts: a confirmed place in a game that was played, or `played` on a
  confirmed roster of a match that was played. A sign-up, a no-show and a cancelled game do not count. A roster the
  other club has not confirmed yet does not count either, so the map and the card never disagree.
- **The ward is where the venue stands**: the directory venue's position (the canonical one after a merge), else the
  position kept on the game, looked up in the outlines of `map_areas`. In every province.
- **Games without a ward** (no position, outside every outline, or no outlines loaded yet) are counted apart, never
  dropped. A club's own events have a free-text place and no venue; they are not club matches here and do not count.
- **Counted when read.** Nothing new is stored, so there is nothing to export, erase or go stale.
- **One function**, `loadPlayedWards(tx, userId)`, for the map and for the card design that needs ten wards. It runs as
  `scm_player_stats`, the role that already reads one person's matches across clubs, including clubs they left.
  Migration 0077 adds column grants only: positions and venue names of games and matches, positions of venues, outlines.
- **Private.** `GET /v1/me/wards` and `GET /v1/me/played-games?ward=` answer the caller about the caller, with
  `private, no-store`. No route, link or parameter names another person. There is nothing to share yet.

## Decision: a fair meeting point

`POST /v1/map/meeting-points` takes a sport and two to four starting places, without names.

- **Fair** means the longest trip is the shortest, then the lowest total. Trips are compared in whole minutes, as people
  read them: with seconds two venues would never tie and the total would never count. Three proposals, best first.
- **Venues**: those of the sport the public may see. The live row is checked, not only the search read model, so a venue
  that went on probation, was merged or may have closed is never proposed.
- **The work is bounded.** Venues are sorted by straight distance. Twelve go to the router: the best six, and the best six
  others at least 1.5 km from those picked, so that one river does not decide for all. That is one request to Valhalla
  (`sources_to_targets`), at most 48 trips, 3 s, and 20 answers a minute for a caller. People more than 80 km apart are
  refused (`too_far_apart`).
- **Minutes** come from our router alone. ADR 0067 showed none because we could not stand behind them; the owner now wants
  them, said as "about". Valhalla's own motorbike speed (45 km/h) gave 8 minutes for 5.4 km across Ho Chi Minh City, an
  average of 40 km/h that nobody rides there. We cap it at 25 km/h, which averages 24: 13 minutes for the same trip.
  That number is a judgement, not a measurement; traffic is not known.
- **Without a router**, or when it is slow or finds no way, the answer says `by: distance` and holds straight distances
  and no minutes.

| Trips asked (measured on the Vietnam graph of 9 Dec 2026) | CPU |
| --- | --- |
| 4 people, 24 venues | 0.4 s |
| 4 people, 12 venues | 0.2 s, about 0.9 s on the router's quarter of a CPU |

### Where people set out from

- A ward by its code, or a place picked on the map, rounded by the client to **two decimals** (about a kilometre). The
  server refuses finer ones. The device's position is not used.
- In a request body only. Not stored, logged, cached or put in an error; the answer is `no-store`.
- A picked place is in no database query either: venues are read by whole cells of a quarter of a degree and measured in
  the process. A ward's code is looked up to find a point on its land, as for anybody who opens that ward.

## Decision: the screens

- **Where they are.** My map is `/games/mine/map`, reached from My games: it is the past of the same list. The meeting
  point is `/venues/meet`, reached from Venues: its answer is a venue. Neither is a new entry in the main menu.
- **A plain map.** MapLibre draws our own outlines on one colour, without tiles. No tile host learns which wards
  somebody looks at, and nothing competes with the fills. An area's small drawing (ADR 0067) and its frame give its
  shape on the map, so no new endpoint and no larger download are needed. Zoom stops where the drawings turn coarse.
- **The list is the control.** Every ward, person and proposal is in a list beside the map; the map adds nothing to it. A
  shirt can be dragged, moved by arrow keys a hundredth of a degree at a time, or given a ward from the list.
- **A chosen ward is in no address.** Its games come through a server action.
- **Names on the shirts** stay in the page's memory and are not sent. Without one, a person is the colour of a shirt.
- **A game at the proposed venue**: `/games/new?venue=<id>` fills in the directory's venue. The server reads its place from
  the directory again; another name in the form lets go of it.

## Consequences

- Before the first OSM extract is processed every game is "without a ward". Code that awards something for wards must not
  take it away when the count falls.
- Mobile clients have both features from the API as they are.
- The router on the owner's machine must be on (ADR 0067) for minutes. Its graph already answers this request.
- Migrations 0075 and 0076 belong to a branch that was open at the same time. Drizzle applies by timestamp, not by number: an
  earlier one merged after this one must get a new timestamp, or a database that has this one skips it.
- Changing `CITY_SPEED_KMH` changes minutes everywhere at once; hardly the order.
- The web has no page for one venue. "See the venue" is the card itself (name, ward, status) and a link to directions.
