# 0027. Discovery: a venue search read model, open-match discovery, opponent suggestions

- Status: Accepted
- Date: 2026-12-04

## Context

The screens players use most are reads: "pitches near me that are open tonight and trustworthy",
"open matches I can join", "teams at my level nearby". They must stay fast from one district to
the whole country, never leak club data, and explain themselves (why this venue first, why this
opponent). The sources already exist in other domains: venue truth (ADRs 0014-0017: `venues`,
`venue_facts`), matches (ADRs 0021-0024: `match_posts`, `team_reputations`).

The existing `GET /venues` (venue truth) filters on JSONB facts at query time and sorts by
distance only; it cannot answer "open at 19:00" or "price of the 19:00 slot" efficiently.

## Decision

### Data model

| Entity | Ownership | Cardinality | Written by | Read by |
| --- | --- | --- | --- | --- |
| `venue_search` | global read model (no `club_id`) | 1 per located venue | `refreshVenueSearch` as `scm_venue_writer` | public search as `scm_app` |
| `venue_search_prices` | global read model | 1 per price fact (0..~20 per venue) | same | same |
| `club_discovery_profiles` | club-owned (`club_id` PK, forced RLS) | 0..1 per club | club admins | own club; other clubs only when `discoverable`, and only as distances |
| `club_blocks` | club-owned (`club_id`, forced RLS) | 0..n per club, PK `(club_id, blocked_club_id)` | club admins | blocking club; the blocked club may read rows naming it (to exclude the blocker), never listed by the API |

- **Read models, not new truth.** `venue_search` and `venue_search_prices` are a projection of
  `venues` + `venue_facts` shaped for the hot query: geography point (GiST), folded ASCII name
  (`gin_trgm_ops`), pitch types as `text[]`, opening hours and each price slot as an
  `int4multirange` of local week minutes (Sunday 00:00 = 0, overnight spans and the Saturday ->
  Sunday wrap handled once, in code), cheapest price, completeness, freshness timestamp. They are
  rebuildable at any time from the source tables (`refreshVenueSearch(..., { all: true })`) and
  carry `source_updated_at` for incremental refresh. They are never updated by hand.
- **Keys.** No new surrogate keys: every row is keyed by its natural owner (`venue_id`,
  `(venue_id, fact_key)`, `club_id`, `(club_id, blocked_club_id)`), all UUIDs from the owning
  domain. Nothing sequential is exposed. Cursors are opaque.
- **Enums** are `text` + CHECK, mirrored by the contract's Zod enums (`VenueStatus`, `PitchType`,
  `MatchPitchType`); a unit test keeps the lists identical.
- **Constraints in the database**: confidence and completeness in 0..1, price >= 0 with unit and
  pitch type all-or-nothing, pitch types a subset of the allowed values, `club_id <> blocked_club_id`,
  area label length. FKs cascade from `venues` and `clubs` (a deleted club takes its profile and
  blocks with it; a block's `created_by` survives user deletion as NULL).
- **Growth.** Vietnam has on the order of 10^4 pitches: `venue_search` stays around 10^4-10^5 rows,
  prices ~10x that. Profiles grow with clubs (10^4-10^5), blocks are sparse. None of these tables
  is append-only history, so no partitioning or retention is needed. `match_posts` grows with
  matches; discovery only touches its open, public, future slice.
- **Hot queries and their indexes (each justified):**
  - venue radius / box search: `venue_search_location_gist` (GiST on geography, `ST_DWithin` and `&&`);
  - venue name search: `venue_search_name_trgm` (GIN trigram; `LIKE '%q%'` and word similarity `<%`);
  - price of a slot: `venue_search_prices_pk (venue_id, fact_key)` drives the per-venue `EXISTS`;
  - open matches near a point: `match_posts_discovery_geo`, a partial expression GiST index on the
    pitch point for `status = 'open' and visibility = 'public'` (created in this domain's
    migration; the existing `match_posts_feed_idx (status, visibility, starts_at)` serves the
    time-window path);
  - opponent candidates: `club_discovery_profiles_home_gist`, partial on `discoverable`;
  - "who blocked me": `club_blocks_blocked_idx (blocked_club_id)` (the PK covers the other direction).
  No index on `venue_search.status` or `pitch_types`: they are low-selectivity filters applied after
  the geographic one.
- **Cross-domain reads.** Discovery is a query module: it reads other domains' public surfaces
  (`venues`, `venue_facts`, open public `match_posts`, `team_reputations`) under the same RLS any
  public reader has, and reuses their pure functions (`weeklyIntervals`, `simplifyText`,
  `levelBand`, `inflateDeviation`, `acceptBy`). It never writes another domain's tables. If the
  coupling hurts, the next step is an event (`venue.recomputed`, `match.opened`) feeding these
  projections.
- **Migrations**: `0014_discovery_extensions` (`pg_trgm`), `0015_discovery` (generated; the
  geography type unquoted as in ADR 0016), `0016_discovery_rls` (grants, forced RLS, policies, the
  partial `match_posts` index). All additive. In production, build `match_posts_discovery_geo`
  with `CREATE INDEX CONCURRENTLY` outside the migration transaction when the table is large.

### Venue search

- `GET /v1/discovery/venues`: near a point (radius 50 m .. 20 km, default 5 km) or inside a map
  box (at most 0.5 degrees per side, distances from its centre); filters: pitch type, `openAt`
  (an instant; reasoned about in Asia/Ho_Chi_Minh through the time zone database, so historical
  offsets are right too), price range of the slot covering `openAt` (any slot otherwise),
  `minTrust` (unverified < multi_source < verified, owner_claimed = verified), possibly_closed
  excluded unless `includePossiblyClosed`, and a name query.
- Unknown opening hours or prices do not match an `openAt` or price filter: we only claim "open"
  or "costs X" when a fact says so. Facts below confidence 0.1 feed nothing.
- **Name search** folds accents, case and punctuation on both sides with the same `simplifyText`
  the venue resolver uses (stored as `name_search`), so a query typed without accents finds the
  accented name. `pg_trgm` works on PGlite (contrib build), so the index is a real trigram index,
  not a prefix index; `unaccent` is not needed because folding happens in code.
- **Ranking** (`rankVenue`, pure, documented in code, mirrored in SQL with a parity test):
  `score = 0.40 distance + 0.30 trust + 0.15 freshness + 0.15 completeness`, each part 0..1:
  - distance `1 / (1 + d / 2000 m)`;
  - trust `0.6 x statusWeight + 0.4 x confidence` (verified/owner_claimed 1, multi_source 0.7,
    unverified 0.4, possibly_closed 0);
  - freshness `0.5 ^ (days since last verification or observation / 90)`, 0 when never;
  - completeness: share of address, contact, price, opening hours, pitch types, photo known.
  Property tests prove it monotonic: closer, more trusted, fresher or more complete is never
  worse, all else equal, and the score stays in 0..1. `sort=distance` is the alternative order.
- **Pagination**: keyset on `(score desc, venue_id)` or `(distance, venue_id)`. The cursor holds
  the last key, a fingerprint of the query (a cursor replayed on other filters is
  `invalid_cursor`) and the first page's clock, so freshness, and therefore the order, does not
  drift between pages.
- **Freshness of the read model**: incremental `refreshVenueSearch` (venues whose row is missing or
  older than the venue or one of its facts) after ingest batches and the daily recompute
  (`pnpm --filter @scm/core discovery:refresh`). Concurrent refreshes serialize per venue with a
  transaction-scoped advisory lock and upsert, so they converge on the same rows.

### Open-match discovery

- `GET /v1/discovery/matches` (anonymous) and `GET /v1/clubs/{clubId}/discovery/matches`
  (personalised): status `open`, visibility `public` (link-only posts are never listed), kick-off
  after the accept cut-off (`MATCH_RULES`, 3 h) and inside the window (default 14 days, at most
  30), optional point + radius (default 10 km, at most 30 km) and pitch type; soonest or nearest
  first, keyset pagination.
- For a club: never its own posts; never posts of a club it blocked or that blocked it.
- **Level compatibility** (`level=compatible`, the default for a club): the viewer's Glicko-2
  interval `rating +- 2 x deviation` (deviation grown for idle 30-day periods, as in ADR 0023) must
  reach the post's declared bands (`levelBand` edges) **and** overlap the host's own interval.
  A team with no rating has the initial 1500 +- 700 interval, so it fits everything until it has
  played. `level=any` keeps all posts and returns `levelFit` so the client can explain why.

### Opponent suggestions

- `GET /v1/clubs/{clubId}/discovery/opponents` needs the club's discovery profile (its home
  location; `discovery_profile_required` otherwise). Candidates: discoverable profiles of public
  clubs within the radius (default 10 km, at most 30 km), not blocked either way, playing the
  pitch type (or any). At most 200 nearest are scored.
- `evaluateOpponent` (pure, property-tested for monotonicity) drops clubs whose rating interval
  does not overlap (`level_mismatch`), teams with >= 5 matches and a no-show rate above 25%
  (`unreliable`), and clubs idle for more than 180 days (`inactive`); then scores
  `0.35 level + 0.25 distance + 0.25 reliability + 0.15 activity` and explains with reason codes:
  `level_match` (intervals overlap, gap <= 150, candidate not provisional), `nearby` (<= 5 km),
  `reliable` (>= 5 matches, no-show <= 10%, late cancel <= 15%), `recently_active` (<= 30 days).
- Activity is the newest of the team's last match end and last rating (`team_reputations`), its
  profile update and its newest open public post: all public signals, no private club data.
- Distances are rounded to 100 m; home coordinates never leave the database.

### API behaviour

- Problem codes (`DiscoveryProblemCode`): `invalid_location`, `radius_too_large`, `invalid_bbox`,
  `bbox_too_large`, `invalid_time_window`, `time_window_too_large`, `invalid_price_range`,
  `query_too_short`, `invalid_cursor`, `discovery_profile_required`, `cannot_block_self`,
  `rate_limited`. Query schemas check types only; core checks the semantics so each refusal has
  its own code. A new generic `too_many_requests` (429) joins `ErrorCode`.
- **Rate limits** per caller: 60 searches a minute per address when anonymous, 120 per user when
  signed in (a valid token on a public route earns the user budget). `RateLimit-*` headers always,
  `Retry-After` on 429. The limiter is an interface; the in-memory fixed window is per process.
- **Caching**: public searches `public, max-age=30, s-maxage=60, stale-while-revalidate=120` with a
  weak ETag and 304 on `If-None-Match`; personalised searches `private, max-age=15`,
  `Vary: authorization`; profile and block routes `no-store`.
- Blocks are idempotent (`PUT` twice keeps the first block, `DELETE` twice is 204); two
  simultaneous blocks produce one row (PK + `on conflict do nothing`).

## Consequences

- Search reads one narrow table and its price slots; on PGlite with 20,000 venues every query in
  the perf test (all filters, name search, map box, ten keyset pages) answers in well under 100 ms
  (budget 1.5 s). A GIN index only gets chosen once its pending list is flushed (`VACUUM`),
  which autovacuum does in production.
- The read model lags the venue domain until the next refresh. Until a scheduler exists (the
  venue recompute has none yet either), run `discovery:refresh` after ingest and recompute.
- `GET /venues` (venue truth) and `GET /v1/discovery/venues` overlap; the old list can be retired
  once clients move.
- The in-memory rate limiter does not share budgets across API instances; a shared store is a
  follow-up before running more than one instance.
- Follow-ups and gaps (existing tables are not refactored here):
  - unpaid obligations are not a public signal yet (deposits are visible to the two parties
    only); a counter in `team_reputations`, maintained by the matches domain, would let
    suggestions use it;
  - `match_posts` and `team_reputations` use Postgres enums and `defaultRandom()` (UUIDv4) keys;
    `venues` too. New discovery tables need no surrogate keys, so the UUIDv7 rule has nothing to
    apply to here;
  - inbound blocks are readable by the blocked club through SQL (needed for exclusion); the API
    never exposes them, but a `SECURITY DEFINER` helper owned by a non-superuser role would hide
    them completely;
  - ranking weights are starting values (`DEFAULT_DISCOVERY_CONFIG`), to be tuned with click data.
