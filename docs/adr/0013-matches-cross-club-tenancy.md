# 0013. Matches: rows shared by exactly two clubs

- Status: Accepted
- Date: 2026-12-03

## Context

Every table so far belongs to one club, and RLS allows a row only when `club_id = app_club_id()`
(ADR 0006). A match between two clubs is different: the host owns the post, but once another club
accepts it, both clubs must read and update the match, its deposits, its result and its fair-play
ratings, and no third club may see any of it. Before acceptance the post must be readable by
whoever holds its share link, or by everyone if it is listed publicly.

## Decision

- `match_posts.club_id` is the host. `guest_club_id` is set when a club accepts.
- Policies on `match_posts` (`drizzle/0003_matches_rls.sql`):
  - host: all operations where `club_id = app_club_id()`;
  - guest: select and update where `guest_club_id = app_club_id()`;
  - open post: select where `status = 'open'` and (`visibility = 'public'` or
    `share_token = app_share_token()`); the token is a transaction-local setting
    (`app.share_token`) set only by the accept and share-link code paths;
  - accept: update an open, unclaimed post whose token was presented, and only to make the acting
    club its guest.
- A `BEFORE UPDATE` trigger makes the parties immutable: the host never changes, and the guest is set
  once, by the accepting club itself (policies cannot compare old and new values).
- Shared child tables (`match_participants`, `deposits`, `match_results`, `fair_play_ratings`)
  carry `host_club_id` and `guest_club_id` and reference the match through a composite foreign key
  `(match_id, host_club_id, guest_club_id) -> match_posts (id, club_id, guest_club_id)`. Their one
  policy is "host or guest is the current club". The foreign key means a club can only create rows
  for a real match it is part of, with the real parties; RLS means it can only see them if it is
  one of those parties.
- Personal data stays single-tenant: `checkins` (player locations) are tenant rows of the player's
  club; the opponent sees neither names nor coordinates.
- Names of the other side are snapshotted on the participant rows: a private club's name is not
  readable through `clubs` by its opponent.
- `team_reputations` is public read (it is what makes a post trustworthy). A club may write its own
  row or the row of a club it has a match with; it is only ever written when a match ends.
- Repositories still filter by club in SQL (`club_id = ctx OR guest_club_id = ctx`); RLS is the
  second wall. Payment webhooks run in the receiving club's context after the provider key is
  checked (`withClubSystem`), with the same policies as that club's members.
- These tables are not in `CLUB_OWNED_TABLES` (their visibility is not plain tenancy). They are
  listed in `MATCH_TENANT_TABLES` and `MATCH_SHARED_TABLES` and covered by
  `test/matches-isolation.int.test.ts`, which follows the same rules as the main isolation suite:
  one case per exported repository function, raw-SQL RLS probes, and a fingerprint proving the
  other clubs' rows are unchanged.

## Consequences

- A third club cannot read a match, even by guessing ids; it sees an open post only with its link
  (or when listed), and only the public projection (no bank details).
- Adding a table to the matches domain means choosing one of the three kinds and adding it to the
  matching list and policy.
- Accepting is race-safe: the row is locked, and the losing club no longer sees the post.
