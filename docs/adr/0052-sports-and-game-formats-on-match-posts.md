# 0052. Sports and game formats on match posts

- Status: Accepted (owner brief of 21 Dec 2026: a component-first match card per sport and format;
  the core change lands as its own PR before the UI)
- Date: 2026-12-21
- Amends: [0021](0021-matches-cross-club-tenancy.md) (a post now says which sport and format it is),
  [0027](0027-discovery-read-side.md) (the open-match feed filters by them)

## Context

A match post (ADR 0021) was always football: it named a pitch size (5, 7, 11-a-side or futsal)
and waited for one other club to accept it. The player-first web (ADR 0051) is multi-sport, and
the owner's approved match card changes with what the player is looking for, not only with the
sport. The same badminton evening can be a fixed doubles game (two sides of two) or an open
session of ten players who rotate; a football team can look for an opponent or for two extra
players. None of that could be stored: no sport, no format, no count of places, no positions, no
gender mix, no per-person price, nothing about what the game comes with.

## Decision

### Sports are rows

A new global table `sports` lists the sports a post can be for: `id`, `sort_order`, `formats`
(the formats the sport allows), `pitch_types` (the pitch sizes a post must name; empty when the
sport has none) and `positions` (whether a fill-in post may name missing field positions), plus
`active`. The migration seeds eight rows: football, futsal, volleyball, basketball, badminton,
pickleball, tennis, table tennis. A new sport is a row and a label in the messages files, not a
code change in core. `match_posts.sport` references it. The app role reads it (`listSports`);
only migrations write it.

The contract checks only the shape of a sport id (`SportId`). The repository checks the row: the
sport exists and is active (`sport_not_supported`), allows the format (`format_not_supported`),
the post names a pitch size exactly when the sport has them (`pitch_type_mismatch`), and only a
sport with positions takes a positions list (`positions_not_supported`). `pitch_type` becomes
nullable for that reason.

`clubs.sport` stays the existing Postgres enum for now; moving it onto the table is a separate
change (it would touch every club page).

### Formats

`match_posts.format` is one of:

- `team_match`: one team waits for another team. The only format a club can accept; the deposit,
  settlement and reputation machinery (ADR 0021 to 0026) stays as it is.
- `singles`, `doubles`: fixed sides, capacity 2 or 4.
- `open_session`: a group without sides (badminton or pickleball for 8 to 10, rotating).
- `fill_in`: a team needs extra players for its own game.

The formats other than `team_match` count places: `capacity` (players wanted in total, 1 to 40),
`slots_filled` (set by the host, its own players included) and `waitlist` (the host keeps one when
full). They are paid per person to the host (`price_per_person`, with `fee_split = host_pays`) and
carry no club deposit, since no club accepts them. A club that tries gets `format_not_acceptable`.
How a single player joins one of these posts is not built yet; it is the next slice.

A fill-in post may list `needed_positions` (`gk`, `df`, `mf`, `fw`, repeats allowed), never more
than its open places. `gender_mix` (`men`, `women`, `mixed`) and `amenities` (`roof`, `parking`,
`shower`, `bibs`, `water`) are optional and declared by the host for that game. They are not
venue facts: the venue truth model (ADR 0014) knows parking and lighting only, and a host knows
whether there are bibs and water tonight.

Rules that hold for every sport live in the contract (`formatIssues`, run by `MatchPostInput`)
and again as CHECK constraints, so a row that breaks them cannot exist whoever writes it.

### Slot state is derived

`slotState()` (pure, `@scm/core/domain`) gives `open`, `almost_full`, `full`, `waitlist`,
`locked` or `cancelled` from status, format and counts; it is never stored. A cancelled, expired
or voided post is `cancelled`; a post whose opponent or roster is settled is `locked`; an open
team match is `open`; a post with capacity is `full` (or `waitlist`) at zero places left and
`almost_full` when at most a fifth of its places is left, from five places up.

### Existing rows and clients

Existing posts become `football` / `team_match`; a post on a futsal pitch becomes `futsal`. An
API client that sends neither `sport` nor `format` posts a football team match, as before. The
public post (`MatchPostPublic`) gains `sport`, `format`, the place fields, `slotState`,
`neededPositions`, `genderMix`, `pricePerPerson`, `amenities` and `postedAt`; `pitchType` may be
null. The open-match feed takes `sport` and `format` filters.

Player cards (ADR 0039) rate football and futsal by pitch size. A played match without a pitch
size is skipped by the skill update and refuses a roster (`roster_not_supported`).

## Consequences

- The web can draw a card per format from real data (ADR 0051): places, positions, gender mix,
  price per person and amenities come from the post.
- Nothing yet lets a single player take a place: `slots_filled` is what the host says. A join
  flow (requests, a roster of players, a waitlist queue) will replace the counter with rows.
- Trust badges that need data the post does not have (a paid deposit on an open post, a host's
  years on the platform) stay out of the card until that data exists.
- A new sport needs a migration that inserts its row and the web's label and icon.
