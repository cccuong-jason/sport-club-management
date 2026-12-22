# 0057. Host reliability, the viewer's schedule and district labels

- Status: Accepted (owner approved card v5 and Home v5, 22 Dec 2026)
- Date: 2026-12-22
- Relates to: [0021](0021-matches-cross-club-tenancy.md) (who may read a match),
  [0023](0023-team-reputation.md) (reliability rates and fair play),
  [0026](0026-deposit-commitment-art-328.md) (no-fault waivers),
  [0039](0039-player-card-and-peer-ratings.md) (player card),
  [0052](0052-sports-and-game-formats-on-match-posts.md),
  [0053](0053-games-individual-players-join.md)

## Context

Card v5 replaces stars with a direct answer to "will this be called off at the last minute?".
Home v5 shows the viewer's next seven days. Both show a district next to the venue name. Core had
none of the three as a read.

The existing signals do not answer the first question. ADR 0023's reliability covers a club as
host **and** guest, counts only late cancellations and decays over time; fair play is opponents'
opinion. ADR 0039's record is about a player turning up, needs a player card (consent), and says
nothing about games the person organised.

## Decision

### 1. Host reliability: a separate, factual count

For the host club of a match post, and for the person organising a game, count what became of
the matches and games they were **committed** to:

| Outcome                                                              | Counts as                          |
| -------------------------------------------------------------------- | ---------------------------------- |
| Match played, or the guest did not turn up                           | kept                               |
| Match cancelled by the host after a guest accepted                   | cancelled (late: under 24 h)       |
| Host did not turn up                                                 | not kept                           |
| Same, but the guest accepted a weather or venue-closed waiver        | left out (as in ADR 0023)          |
| Guest cancelled, expired, voided, or no guest ever accepted          | left out                           |
| Game played with at least one other player                           | kept                               |
| Game cancelled while another player held a place                     | cancelled (late: under 24 h)       |
| Game nobody else had a place in                                      | left out                           |

- `hosted` is kept + cancelled + host no-shows; the on-time rate is kept / hosted.
- Reads expose only the compact `hostReliability`: `new` under 3 hosted, `never_cancelled`, or
  `rate` with a percentage **rounded down**, so a host who cancelled once never shows 100.
- All time, no decay: "never cancelled" has to be literally true.
- Late means under 24 h for everyone, not the post's own `lateCancelHours`, so hosts compare. The
  late count is computed in core (`HostRecord.lateCancelled`) and not on any read yet.
- A stated reason alone (weather) excuses nothing: the other side has to agree. Games have no
  such agreement, so every cancellation with players counts.
- Players the organiser removed after confirming them still count for a cancelled game: emptying
  the line-up first does not hide the cancellation.

It does not feed ADR 0023 or 0039, and they do not feed it.

### 2. Counted on read, by a role that can only count

Nothing is stored: the existing tables have every status and time needed (`match_posts.closed_at`,
`games.cancelled_at`, `settlement_waivers`), so there is no projection to backfill or repair. RLS
hides a club's finished matches from other clubs, so the count runs as the new role
**`scm_host_stats`** inside the caller's transaction, then switches back to `scm_app`. The role is
read-only with column grants: ids, statuses and times, no names, venues, money or player ids.
Migration 0058 creates it and its policies; there is no new table or column. One query per page
of results, on the existing `(club_id, starts_at)` and `(organiser_id, starts_at)` indexes.

### 3. The viewer's schedule

`GET /v1/me/schedule` (`getMySchedule` in core): matches with an opponent of every club the caller
is an active member of, and games they organise or have a place in, by start time. Default: seven
local days from the start of today; `from` / `to` page by date, at most 31 days. Statuses:
`confirmed`, `joined`, `cancelled`, and `pending` for what is not settled yet (a deposit still
due; a place requested, waitlisted or offered), so a waiting player is not told they are in. Club
matches are read one club at a time in that club's context (ADR 0021).

### 4. District label

`venue.district` on match posts, games and schedule items, and `district` on venue lists, venue
search and game pins. Read from the poster's address, else the directory venue's address, else
the ward its page was placed in (ADR 0047), else null. The district comes before the ward: it was
abolished in July 2025, but people still write and look for it. A part of an address without a
marker word is never used, because it could be a street. The vocabulary is data in
`packages/core/config/venue-district.vi.json`.

### Joinable games per day

Counted by the client from the open feed it already loads for its map box. The feed filters by
`from` / `to` and its items carry the format, district and host reliability. The server learns
nothing new about where the player is.

## Consequences

- Services that show matches or games (web, API) need `scm_host_stats`. `pnpm db:migrate` grants
  it to a single login; separate service logins need `pnpm db:bootstrap` before the new code runs.
- An organiser's record is visible to anyone who sees one of their open games, without a player
  card. It is about games they published under their name, holds no list of games, and says
  nothing about them as a player.
- If counting ever becomes slow for very active hosts, a projection can replace the query behind
  the same contract.
