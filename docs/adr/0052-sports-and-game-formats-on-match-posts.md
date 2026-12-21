# 0052. Sports and game formats on match posts

- Status: Accepted (owner brief and scope correction of 21 Dec 2026: sport and format on match
  posts now, club against club only; games for individual players wait for ADR 0053)
- Date: 2026-12-21
- Amends: [0021](0021-matches-cross-club-tenancy.md) (a post says which sport and format it is),
  [0027](0027-discovery-read-side.md) (the open-match feed filters by them)

## Context

A match post (ADR 0021) was always football: it named a pitch size (5, 7, 11-a-side or futsal)
and waited for one other club to accept it. The player-first web (ADR 0051) is multi-sport, and
the owner's match card is chosen by what the player is looking for. Posts could not say which
sport they were, nor anything about the teams or what the game comes with.

A match post is strictly club against club: a host club, one guest club, two sides, a deposit
between the two clubs, results and reputation per club. Games individual players join (fixed
singles or doubles, open sessions paid per person, fill-ins for a team short of players) do not
fit that model. They are a new participation model, proposed in ADR 0053; the owner decides it
first. This ADR covers only what club-against-club posts need now.

## Decision

### Sports are rows

A new global table `sports` lists the sports a post can be for: `id`, `sort_order`, `formats`
(the formats the sport allows), `pitch_types` (the pitch sizes a post must name; empty when the
sport has none) and `active`. The migration seeds eight rows: football, futsal, volleyball,
basketball, badminton, pickleball, tennis and table tennis, each allowing `team_match`. A new
sport is a row plus its web label and icon, not a change in core. `match_posts.sport`
references it; the app role reads it (`listSports`) and only migrations write it.

The contract checks the shape of a sport id (`SportId`). The repository checks the row: the sport
exists and is active (`sport_not_supported`), allows the format (`format_not_supported`), and the
post names a pitch size exactly when the sport has them (`pitch_type_mismatch`). `pitch_type`
becomes nullable for that reason.

`clubs.sport` stays the existing Postgres enum for now; moving it onto the table is a separate
change.

### One format today

`match_posts.format` is `team_match`, the only value (a CHECK and the contract enum both say so).
The column and the `sports.formats` list exist so that the formats of ADR 0053 are new values
and sport rows, not a new table shape for every post.

### Small fields a team-match card needs

- `gender_mix` (`men`, `women`, `mixed`, optional): who the teams are.
- `amenities` (`roof`, `parking`, `shower`, `bibs`, `water`): what the host says this game comes
  with. Declared per post, not venue facts: venue truth (ADR 0014) knows parking and lighting
  only, and a host knows whether there are bibs and water tonight.
- `postedAt` on the public post (the row's `created_at`), so a card can mark a new post.
- `postState`, derived from the status and never stored: `open` (waiting for an opponent),
  `locked` (an opponent took it) or `cancelled` (cancelled, expired or voided).

### Existing rows and clients

Existing posts become `football` / `team_match`; a post on a futsal pitch becomes `futsal`. An
API client that sends neither field posts a football team match, as before. The public post
gains `sport`, `format`, `postState`, `genderMix`, `amenities` and `postedAt`; `pitchType` may be
null. The open-match feed takes `sport` and `format` filters.

Player cards (ADR 0039) rate football and futsal by pitch size. A played match without a pitch
size is skipped by the skill update and refuses a roster (`roster_not_supported`).

## Consequences

- The web match card shows real sport, gender mix, amenities, freshness and state for team
  matches in every sport (ADR 0051).
- Places, waitlists, positions and per-person prices are not stored anywhere yet. The component
  gallery shows those card variants from fixtures only; Games and Home show team matches.
- A new sport needs a migration that inserts its row, plus the web's label, colour and icon.
