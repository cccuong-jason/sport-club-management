# 0039. Player card: reputation first, team skill from results, abuse-resistant peer ratings

- Status: Accepted (owner decisions of 9 Dec 2026; defaults delegated to Claude where noted)
- Date: 2026-12-09
- Builds on: [0021](0021-matches-cross-club-tenancy.md) (rows shared by two clubs),
  [0023](0023-team-reputation.md) (team reputation), [0024](0024-match-lifecycle.md) (two-sided
  results), [0029](0029-domain-events-and-notification-delivery.md) (outbox, quiet hours),
  [0031](0031-scheduler-ops-and-result-free-fees.md) (scheduler),
  [0034](0034-storage-portability-and-crawl-scale.md) (portable SQL, roles registry)

## Context

Players want a card they can share: "am I someone you can count on, and what am I good at?".
The owner decided (9 Dec 2026): the shareable card puts **reputation first**; skill is
secondary; only **strengths** are public; a player's full numbers are visible to that player
only. Delegated defaults: no goals/assists tracking for now, a minimal profile.

Until now a match only knew its two clubs (`match_participants` holds one row per side). Player
facts need to know which players took part, and those facts must be hard to invent: a club that
can list anyone as "played" could farm matches, skill and peer ratings for its friends.

Ratings of people are personal data (Vietnam's Personal Data Protection Law 2025, Decree
13/2023): they need consent, a way out (hide, export, delete), and the people who gave a rating
must stay anonymous to the person rated.

## Decision

### 1. Rosters: each captain lists, the other captain confirms

- After a match is `played` (its result confirmed, ADR 0024), each side's admin submits a
  **roster**: the club's active members who were part of the squad, each with an attendance of
  `played`, `no_show` (said they would come, did not) or `late_cancel` (withdrew inside the
  match's late-cancel window).
- The **other** side's admin confirms it or disputes it with a reason code
  (`player_not_present`, `player_missing`, `wrong_attendance`, `other`). A disputed roster goes
  back to its captain, who resubmits (the version goes up); confirmation applies to the version
  on screen (`version` in the request, `roster_version_changed` otherwise).
- An undisputed roster is confirmed automatically **48 h** after submission (like results, ADR
  0024: a silent opponent cannot block everyone's record). The confirmation records `opponent` or
  `auto`.
- Anti-padding limits (`PLAYER_CARD_RULES.roster`): `played` entries between the format minimum
  and the format maximum (5-a-side and futsal 4..12, 7-a-side 5..16, 11-a-side 8..25); a player
  appears at most once per match (on one side only); submission window 7 days after the match.
- **Only entries of a confirmed roster count anywhere** (reputation, skill, peer ratings,
  conduct reports, prompts).

### 2. Layer 1, verified reputation (always on a public card)

A rebuildable projection per player (`player_reputations`), recomputed from confirmed facts
whenever a player's facts change: matches played, show-up rate (`played / (played + no_show +
late_cancel)`, `lowSample` under 5), no-shows, late cancels, fair-play reports upheld, member
since (account creation), current and best show-up streaks, current and best punctual streaks (a
check-in, ADR 0024, no later than 5 minutes after kick-off). Badges are **rules in a config
file** (`packages/core/config/player-badges.json`: matches played 10/50/100, never missed with a
minimum of 10, punctual streaks of 5/20, a clean fair-play record with a minimum of 20); the
badge id is a message key (`PlayerCard.badges.<id>`).

Fair-play reports: the opposing captain may report a confirmed participant within 7 days (reason
codes, no free text). The report is **upheld** when the reported player's own captain accepts it
or an operator upholds it; an operator may reject it. Nothing is upheld by silence.

### 3. Layer 2, level from results: Weng-Lin team ratings (not TrueSkill, not Elo)

- **Model.** Each player has a skill `mu` and an uncertainty `sigma` (start 25 and 25/3). A
  match is a two-team Bradley-Terry comparison (Weng and Lin, "A Bayesian Approximation Method
  for Online Ranking", JMLR 12, 2011, algorithm 1, the full-pairing Bradley-Terry model): team
  strength from its players, a closed-form update of every player's `mu` and `sigma`, draws as a
  half point, dynamics `tau` = 25/300 per match.
- **Why not TrueSkill.** TrueSkill is a Microsoft patent and trademark; Weng-Lin gives the same
  kind of team update (per-player uncertainty that shrinks with games, team composition
  matters) in closed form, with no factor graph, from a published paper whose reference
  implementation (openskill) is MIT-licensed. We write the update ourselves (about 80 lines) and
  check it with property tests, so there is no dependency.
- **Why not Elo for teams.** One number and a fixed K cannot say "not sure yet"; new players
  either barely move or swing wildly, and there is no honest "minimum sample" signal. `sigma` is
  that signal.
- **Why not reuse the team Glicko-2 (ADR 0023).** Glicko-2 rates one entity per side; here the
  same player moves between clubs and pickup squads, so team strength must come from its players.
- **Roster size does not buy strength.** Amateur squads bring substitutes; summing every listed
  player would make a 12-man squad look stronger than a 7-man squad in a 7-a-side game. Team
  strength is the players' sum scaled to the format size (`N / n`), and the update is the exact
  Bayesian update for that scaled sum (it reduces to Weng-Lin when `n = N`).
- **Only clean facts.** A match updates skills once (append-only `player_skill_matches` log
  gives the order, so a rebuild replays the same order) and only when both rosters are
  confirmed and the result was confirmed **by a side**, not automatically (owner rule: both
  sides confirmed). Scores do not matter, only win/draw/loss: running up the score earns
  nothing. No money is ever tied to it (Penal Code Art. 321, ADR 0031).
- **Level band** 1..5 from `mu` (edges 20/24/28/32, so a new player is band 3, the middle of
  the post levels); provisional while `sigma > 5`.
- **Public only when a strength.** The job computes each active player's percentile among active
  players of the same home province (active: rated within 180 days; established: `sigma <= 5`).
  The band is public when the player is established, the province has at least 10 such players,
  and the player is at or above the **60th percentile** (all three in config). Otherwise it is
  shown to the player only.

### 4. Layer 3, peer skill ratings

- **Who.** After both rosters are confirmed, a confirmed participant may rate up to **3
  opponents** and up to **3 teammates** of that match, each on any of pace, shooting, passing,
  dribbling, defending, stamina (1..5), for **72 h** from the moment the second roster was
  confirmed. Both rater and ratee must have a player card (consent, section 6). One rating per
  rater, ratee and match: a second submission within the window replaces the first (idempotent
  upsert; the caps are counted under a lock on the rater's roster entry, so concurrent requests
  cannot exceed them).
- **Aggregation** (`aggregateAttributes`, a pure function of the whole rating set; the job
  writes the `player_attribute_stats` projection):
  1. base weight: opponent 1.0, teammate 0.4; a rater with fewer than 3 confirmed matches at
     the time of rating counts half;
  2. **rater credibility** from agreement with consensus: the mean absolute deviation of the
     rater's scores from the leave-one-out consensus of each ratee (itself shrunk to the fixed
     neutral prior 3, not the population mean, which contains every score), shrunk towards a prior
     deviation (so a rater with two ratings is neither trusted nor distrusted much), mapped to a
     weight in [0.25, 1]. The credibility used for ratee X is computed **without** the rater's
     ratings of X, so a score never changes any weight that bears on X: with the penalties of
     step 3 unchanged, raising one score never lowers that value (a property test checks it;
     a score that pushes a pair over the "high" line can of course trigger step 3);
  3. **reciprocal inflation**: for each pair of players, the number of matches where each rated
     the other high (mean >= 4) is counted; from 2 mutual high matches on, both directions are
     multiplied by 0.5 per extra match (floor 0.1). A rater whose high ratings go mostly (> 60%,
     at least 3 partners) to people who rate them high back is down-weighted again (groups);
  4. repeated ratings of the same ratee by the same rater combine into one with weight
     `mean weight * sqrt(n)` (a teammate of 50 matches is not 50 independent opinions);
  5. **Bayesian shrinkage** to the population mean of the attribute with a prior worth 5
     ratings: `(5 * prior + sum w*s) / (5 + sum w)`.
- **Visibility.** An attribute is *established* at >= 8 weighted ratings from >= 3 distinct
  rater teams (clubs). The public card shows at most the **top 3 established attributes whose
  shrunk mean is >= 3.5 and >= 0.25 above the population mean**, each with the evidence line
  "from N ratings by M teams". Weak attributes, raw ratings and raters never leave the server;
  the database itself only lets a card reader see rows flagged `public_strength` (RLS, section
  7), so a bug in the card code cannot leak a weak attribute.
- **Own view.** The player sees an attribute's value once at least 3 distinct people rated it
  (below that a value could reveal one person's rating); otherwise only the counts.

### 5. Post-match prompt

When the second roster is confirmed, every `played` participant gets a `player.rating_invite`
domain event (one per player, dedupe key per match and player) through the outbox; the
notification rule sends it to that user only (`user_param`), category `matches`, not time
critical (quiet hours hold it), expiring when the rating window closes. Inbox and web push per
the user's preferences (ADR 0029/0030).

### 6. Privacy (PDP law 2025, Decree 13)

- **Consent.** A player card exists only after the player accepts the card terms
  (`PlayerCard.consent.*` message keys, versioned, `PLAYER_CARD_TERMS_VERSION`). Consent and
  withdrawal are appended to `player_consent_events` (proof of consent). Without a card a
  player is never rated, gets no skill row and no reputation row (they still appear on rosters,
  which are club records); a later card rebuilds reputation from confirmed facts, and skill
  starts fresh.
- **Private by default.** `visibility = private`; making it public creates a random share slug
  (64 bits, base32); hiding it again makes the slug answer 404 at once (the next publish may
  keep or rotate the slug).
- **Export** (`GET /v1/me/player-profile/export`): profile, consent history, all projections,
  own roster entries, ratings the player gave, and only aggregates of ratings received (to keep
  raters anonymous; Decree 13 allows limiting access that would harm others).
- **Delete** (`DELETE /v1/me/player-profile`): in one transaction, ratings the player gave are
  folded into anonymised per-ratee aggregates (`player_rating_residuals`: weight, weighted sum,
  count and the set of rater clubs; no rater, match or time) and deleted; ratings the player
  received, projections, skill and the profile are deleted; roster entries and conduct reports
  keep the club's record but lose the person (user id and display name set to null); the
  withdrawal is logged. Residuals enter later aggregations as fixed pseudo-ratings.

### 7. Access (roles, RLS)

- New role **`scm_player_stats`** (api and worker): reads confirmed match facts across clubs
  (rosters, entries, the match columns it needs, results, check-in times, account creation
  times), writes the projections, applies skill updates, auto-confirms nothing itself (rosters
  are auto-confirmed through the club code path in the host club's context, like the match
  sweeper), runs export and deletion. It never serves a request that a club or user context
  could serve.
- `scm_app`:
  - profiles, consent events and own projections: `user_id = app_user_id()`;
  - a public card is read with the transaction setting `app.card_slug` (like the share token,
    ADR 0021): the profile row where `visibility = 'public' and share_slug = app_card_slug()`,
    its reputation, its skill row only when `band_public`, and attribute rows only when
    `public_strength`;
  - rosters, entries and conduct reports are shared match rows (host or guest, composite FK to
    the match, ADR 0021); the DTO hides the other side's user ids (ratings and reports address
    an entry id, not a person);
  - `player_ratings`: the rater only (`rater_user_id = app_user_id() and rater_club_id =
    app_club_id()`); nobody else, not the ratee, not the clubs;
  - display names and "has a card" for roster and rating screens come from
    `player_directory` (user id, display name; written with the profile, deleted with it),
    readable by the card holder's clubmates and by clubs that shared a roster with them. A
    `SECURITY DEFINER` function was rejected: on Supabase the migration owner is not a
    superuser, so FORCE RLS applies to the definer as well.
- Work queue `player_stats_queue` (scm_app may only insert): roster confirmations enqueue the
  match and its players, ratings enqueue one `ratings` item, upheld reports the player. The
  scheduler job `player_stats_refresh` (every 5 minutes) auto-confirms due rosters, drains the
  queue (claimed with `FOR UPDATE SKIP LOCKED`, so two runs never process one item) and
  refreshes percentiles. Requests do not drain: peer-rating aggregation is global, so draining
  in a request would re-aggregate every rating on every rating; projections follow writes
  within one job period instead.
- `scm_player_stats` reads other domains through column grants only (`match_posts` id, clubs,
  status, times, pitch type; `match_results` outcome, scores, confirmation; `checkins` times;
  `users` id and creation time), never e-mail, phone, names or share tokens. Its only UPDATE
  grants are the columns erasure anonymises plus one column each on `player_profiles` and
  `player_stats_queue` (row locks need an UPDATE privilege).

### Data model

| Table | Kind | Key | Notes |
| ----- | ---- | --- | ----- |
| `player_directory` | user-owned, readable by clubmates and co-participants | `user_id` | display name only |
| `player_profiles` | user-owned | `user_id` | display name (2..40, no real name needed), positions `text[]` subset of GK/DEF/MID/FWD, preferred foot (optional), home province (area id), visibility + unique share slug (`public` needs a slug), terms version, consent time |
| `player_consent_events` | append-only log | UUIDv7 | purpose, `granted`/`withdrawn`, terms version, time |
| `match_rosters` | shared match row | UUIDv7, unique `(match_id, side)` | status `submitted`/`disputed`/`confirmed`, version, dispute reason, confirmed by `opponent`/`auto`; partial index for the auto-confirm scan |
| `match_roster_entries` | shared match row | UUIDv7, unique `(match_id, user_id)` | side, club, user (null after erasure), display name snapshot, attendance; FK `(match_id, side)` to its roster |
| `player_conduct_reports` | shared match row | UUIDv7, unique `(roster_entry_id, reporter_club_id)` | reason code, `open`/`upheld`/`rejected`, resolved by `club`/`operator` |
| `player_ratings` | rater-owned | UUIDv7, unique `(match_id, rater_user_id, ratee_user_id)` | relation, six nullable 1..5 scores (at least one), rater's confirmed matches at rating time |
| `player_rating_residuals` | anonymised aggregate | `(ratee_user_id, attribute)` | weight, weighted sum, count, rater clubs |
| `player_reputations` | projection | `user_id` | layer 1 counters and streaks |
| `player_skill_ratings` | projection | `user_id` | mu, sigma, rated matches, last rated, province percentile, `band_public` |
| `player_skill_matches` | append-only log | `match_id` | order in which matches updated skills (rebuild replays it) |
| `player_attribute_stats` | projection | `(user_id, attribute)` | shrunk mean, weight, ratings, teams, `established`, `public_strength` |
| `player_stats_queue` | work queue | UUIDv7, unique `(kind, subject_id)` | `player`, `match` or `ratings` |

Rules kept from earlier ADRs: text + CHECK instead of enums, `timestamptz`, DB constraints for
every invariant the code relies on (attendance values, score ranges, `public` needs a slug,
confirmed needs a confirmer, one roster per side), forward-only additive migrations
(0039 tables, 0040 roles/RLS/grants/function/job CHECK), indexes only where a query needs them
(entries by user, ratings by ratee and by rater, the auto-confirm scan, the queue order).

## Consequences

- Clubs must enter rosters for players to gain anything; a player whose captain never submits
  has no record of that match. That is deliberate (no invented facts) and the prompt to rate
  only arrives once both captains did their part.
- Peer ratings are recomputed globally by the job (credibility and reciprocity depend on
  everyone's ratings). This is linear in the number of ratings; at a few million ratings it
  should become incremental per connected component.
- A rebuild (`rebuildPlayerStats`) replays skill in log order and recomputes every projection;
  it gives the same numbers as the incremental path, which a test checks.
- Deleting a card loses the person's history for good; a new card starts from facts that still
  name them (none, after erasure).
- Roster limits per format, players who played (absentees count separately, at most 10):
  5-a-side and futsal 4..12, 7-a-side 5..16, 11-a-side 8..25. Rosters can be submitted for 7
  days after the match ends; a disputed roster can be resubmitted or confirmed as it stands.
- The skill update counts a team as `N / n` times the sum of its `n` listed players in an
  `N`-a-side format: listing substitutes neither strengthens a team nor multiplies its update.

## Owner decisions after review

- **Accepted (owner, 9 Dec 2026):** an undisputed roster is confirmed automatically after 48 h,
  and teammate ratings count with weight 0.4. No code change.

## Open questions for the owner

- Thresholds: 60th percentile, `sigma <= 5`, 10 players per province, 8 weighted ratings from 3
  teams, strength >= 3.5 and +0.25 over the mean. All in `PLAYER_CARD_RULES`.
- Whether 3 teammates per match is the right cap.
- The card image waits for the visual style (`PlayerCardImageRenderer`, `og.imageUrl` is null).
- Legal review of the consent text keys before launch.
