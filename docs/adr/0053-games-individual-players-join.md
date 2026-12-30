# 0053. Games individual players join

- Status: Accepted (owner, 21 Dec 2026: Option B with the four decisions below)
- Date: 2026-12-21
- Relates to: [0021](0021-matches-cross-club-tenancy.md) (club-against-club matches),
  [0026](0026-deposit-commitment-art-328.md) (deposits), [0029](0029-domain-events-and-notification-delivery.md)
  (notifications), [0039](0039-player-card-and-peer-ratings.md) (player cards),
  [0052](0052-sports-and-game-formats-on-match-posts.md) (sports and formats)

## Context

A match post is a club-against-club agreement: a host club, one guest club, a deposit between the
two clubs (Civil Code Art. 328, ADR 0026), results and reputation per club, all scoped by
`club_id` under RLS. Players often look for something else:

- **Fixed sides**: a singles or doubles game (badminton, pickleball, tennis, table tennis), two
  sides of one or two players, not necessarily from any club.
- **Open session**: eight to ten badminton or pickleball players rotate on two courts; no sides,
  a price per person.
- **Fill-in**: a team has a game and is two players short (a midfielder and a forward).

All three have places that individual players take, leave and wait for. None of that fits a post
whose other side is exactly one club. The owner's match card already has variants for them (ADR
0051 gallery); this ADR proposes the data model behind them.

## What the model must cover

1. **Entity**: a game with places, an organiser, and the players who hold places.
2. **Join and leave**: request or instant join, the organiser accepting or removing, leaving
   before a cut-off, no-shows.
3. **Capacity**: total places, per side for fixed sides, per position for fill-ins.
4. **Waitlist**: an ordered queue that moves up when someone leaves.
5. **Per-person payment**: what each player owes the organiser, and whether it was paid.
6. **Notifications**: joined, accepted, moved up from the waitlist, removed, game changed or
   cancelled, payment reminder.
7. **Privacy and tenancy**: players are people, not clubs. A game may have no club at all.

## Options

### A. Extend `match_posts` with places (columns plus a players table hanging off the post)

Add capacity, filled count, waitlist and price columns to `match_posts`, and a
`match_post_players` table.

- For: one feed, one share link, one state machine to extend.
- Against: every rule of ADR 0021 to 0026 assumes two clubs (`guest_club_id`, the deposit
  payer, settlement, club reputation). Each would need an "unless it is a per-person game"
  branch, and RLS on `club_id` does not fit a game whose players belong to no club. This is the
  model the owner rejected in the scope correction.

### B. A separate `games` domain (recommended)

New tables, owned by an organiser (a user, optionally on behalf of a club):

- `games`: sport, format (`singles`, `doubles`, `open_session`, `fill_in`), organiser user id,
  optional club id, venue (same fields as match posts), start and end, level range, gender mix,
  amenities, `capacity`, `sides` (2 for fixed sides, null otherwise), `positions` (fill-in only),
  `price_per_person`, `join_mode` (`instant` or `request`), `leave_cutoff_hours`, visibility and
  share token, status (`draft`, `open`, `locked`, `played`, `cancelled`).
- `game_places`: one row per player and game: `user_id`, `side` (fixed sides), `position`
  (fill-in), `state` (`requested`, `confirmed`, `waitlisted`, `left`, `removed`, `no_show`),
  `queued_at` (waitlist order), `paid_at` and `payment_ref`. A unique constraint keeps one live
  row per player and game; capacity is checked with the game row locked (`for update`), like
  match acceptance today.
- `game_events`: append-only log (joined, accepted, left, moved up, removed, paid, changed,
  cancelled), the same pattern as match events, feeding notifications and the organiser's view.

Tenancy: RLS by game visibility and participation, not by `club_id`. The organiser reads and
writes the game; players read the games they hold a row in; anyone reads open public games
(the same rule as the open-match feed); the optional club sees games posted on its behalf.

Join and leave: `instant` confirms while places remain and waitlists after; `request` lets the
organiser accept. Leaving before `leave_cutoff_hours` is free; after it the place is marked late
and counts against the player's reliability (ADR 0039 has a per-player record to extend). A
place freed before the cut-off moves the first waitlisted player up and notifies them.

Payment: per-person prices are paid directly to the organiser (VietQR to the organiser's
account, as deposits are paid to the host club today; the platform never holds money, [ADR 0022](0022-deposits-direct-to-payee.md)).
Paid is marked by the organiser, or matched by the SePay webhook when the organiser connects one.
No deposit and no Art. 328 penalty in the first version: a late leave affects reliability only.

Notifications: new event codes in the outbox (ADR 0029): `game.joined`, `game.request_accepted`,
`game.waitlist_moved_up`, `game.removed`, `game.changed`, `game.cancelled`,
`game.payment_reminder`. Channels as for match notifications (web push, SMS for the urgent
ones).

Feed: the open-game feed lists match posts and games together (one read model or a union in
the discovery query), so the web shows one list with the card variant chosen by format.

- For: club-against-club rules stay untouched; players need no club; RLS matches who can see
  what; each format's capacity rules live in one place.
- Against: a second state machine and a second set of screens; the feed has to merge two
  sources.

### C. Club-mediated games: model everything as club matches with ad-hoc clubs

Create a throwaway "club" per session or per side and reuse match posts.

- For: no new domain.
- Against: fake clubs pollute discovery, reputation and the club list; per-person payment and
  waitlists still do not exist. Not recommended.

## Recommendation

Option B, built in two steps:

1. **Fill-in and open sessions** (the most frequent asks): `games`, `game_places` with
   capacity and waitlist, instant join, leave cut-off, organiser-marked payment, the
   notifications above, and the feed merge. The gallery's ticket and lineup variants become
   real.
2. **Fixed sides** (singles, doubles): sides on places, side-balanced joining, results per side
   and the player-card link for racket sports.

## Decision

Option B, approved by the owner on 21 Dec 2026 with these decisions:

1. **Instant join by default.** The organiser can switch a game to request mode (approval), at
   creation or later.
2. **A late leave costs reliability only.** Leaving after `leave_cutoff_hours` marks the place
   late and counts as a late cancellation on the player's reliability record (ADR 0039). No
   per-player deposit and no Art. 328 penalty in this version.
3. **Games without any club from day one.** The organiser is a user; a club is optional (a club
   admin may open a game on the club's behalf).
4. **Confirm window after a move-up.** A player moved up from the waitlist holds the place for
   2 hours to confirm it, or 30 minutes when the game starts within 6 hours (never past
   kick-off). Unconfirmed in time, the place lapses and passes to the next in line. The
   scheduler sweep (`game_sweep`, every minute) applies this; it is idempotent.

## As built (step 1: fill-in and open sessions)

- **Tables** (`packages/core/src/db/games-schema.ts`, migrations 0056 and 0057): `games`,
  `game_places`, `game_events` (append-only), `organiser_payment_accounts` and
  `game_bank_transactions`. A game has no draft state: it opens when created
  (`open`, `locked`, `played`, `cancelled`).
- **Place states**: `requested`, `confirmed`, `waitlisted`, `offered` (moved up, waiting for
  the player's confirmation until `offer_expires_at`) are live; `left`, `removed`, `declined`
  (a refused request), `lapsed` (an offer not confirmed in time) and `no_show` are final. A
  partial unique index keeps one live place per player and game.
- **Capacity**: places count in slots: one slot (`*`) for open sessions and plain fill-ins, one
  per position for a fill-in that asks for positions, one per side for singles and doubles
  (step 2). The counters (`confirmed_count`, `offered_count`, `waitlist_count`,
  `request_count`, `slot_taken`) live on the game row and change only with that row locked
  (`for update`), so parallel joins never take more places than there are. An offered place
  holds its slot: it is not free for the next joiner.
- **Move-up** runs whenever a place is freed (a leave, a removal, a lapsed offer, an unlock),
  before kick-off, in queue order per slot. A request accepted while the game is full joins the
  waitlist.
- **Tenancy** (RLS, ADR 0021's two walls): the organiser reads and writes the game; anyone reads
  public open games; the share token opens an unlisted game; people who ever held a place read
  the game through `games.member_ids` (append-only; it keeps policies on `game_places` from
  reading `game_places`); the club reads games opened on its behalf. Players read and write
  their own place; the line-up of a game is visible to the organiser and to live players only;
  a player's paid status is the organiser's to see. Guard triggers limit what a non-organiser
  may change: the counters and their own place (leave, confirm an offer), plus moving another
  player from waitlisted to offered. A new role, `scm_game_system`, runs the sweep and the
  organiser webhook.
- **Payments**: a priced game snapshots the organiser's receiving account
  (`organiser_payment_accounts`, set under My account); each confirmed place gets a `GP`
  reference (ADR 0022 format) and a VietQR to the organiser's own account. The platform holds
  nothing. Paid is marked by the organiser, or by the organiser's own SePay webhook
  (`/v1/webhooks/sepay/organisers/{userId}`) when exactly one unpaid place carries the
  reference and the exact amount. The sweep reminds unpaid players 24 hours before kick-off,
  once per place.
- **Reliability**: a late leave of a game that was not cancelled is a late cancellation; a
  no-show marked by the organiser (after kick-off, until 48 hours after the end) is a no-show; a
  confirmed place in a played game is a game played. Games have no check-in, so they never
  count towards the punctuality streak.
- **Notifications**: the seven event codes above go through the outbox. Recipients are people,
  not clubs: a game notification has no `club_id` (the inbox shows a person's own notifications
  in every club and outside any club), and the dispatcher only addresses the organiser and people
  who hold or held a place in the game. Channels: in-app and web push; no SMS (see open
  questions).
- **Feed and map**: `GET /v1/discovery/feed` lists open match posts and open public games in
  one keyset-paged list (soonest first; an item is `{ kind: 'match' }` or `{ kind: 'game' }` so
  the card picks its variant). `GET /v1/discovery/game-pins` aggregates open games per place for
  the map (ADR 0054), with the same pin fields and keys as the match-post pins (ADR 0055), so the
  map can add both counts.
- **What a visitor reads of the host** (owner, 31 Dec 2026): the given name only, and no note at all when it holds a phone number, a link, an
  email address or another way to contact somebody. One rule, `packages/core/src/domain/visitor.ts`, applied in core to every
  read without a session: the feed, one public game, the open match posts, a match post behind its share link, and so the landing page.
  Whoever reads must say `audience: 'signed_in'` to get the rest; forgetting it shows less. Signed-in people see what they saw before. A public
  address answers a token holder as it answers anybody, so its cache holds nothing else; signed-in answers have their own
  addresses, `private` or `no-store`. A number written in words gets through, and so does one typed as the venue's name or address.
- **One public game** (added 31 Dec 2026, for the mobile app): `GET /v1/discovery/games/{gameId}` answers
  `{ game }` in the feed's shape without signing in, for a public game in any status. An unknown and an unlisted
  game get the same 404, also when the caller is its organiser: a token only gives its own request budget. It shares
  the feed's budget and `Cache-Control`. **A cancelled game can be shown as it was** for as long as that header allows:
  up to 60 s in a shared cache and 120 s more while it revalidates, plus 30 s in the client. That is accepted, as in the feed: joining
  is decided from the current state, and the people in the game read `/v1/games/{gameId}`, which is never cached. The 404
  is `no-store`.

## Open questions

- SMS for game messages: the owner's critical list (ADR 0030) has no game keys, so a move-up
  offer and a cancellation go by push only. A move-up 30 minutes before kick-off is the case
  where an SMS fallback would help.
- Step 2 (fixed sides): add `singles` and `doubles` to the racket sports' formats, per-side
  results and the player-card link.

## Consequences

- New migrations, a new repository with its own isolation tests (player A cannot read or change
  player B's places in a private game), new API routes and web flows (join, leave, organiser
  view).
- `slotState` (open, almost full, full, waitlist, locked, cancelled) becomes real for games; the
  card's badges for places, waitlist and per-person price light up from data.
- Match posts keep their meaning: a team waiting for a team.
