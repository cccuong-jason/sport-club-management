# 0015. Team reputation: Glicko-2 level, recency-weighted reliability, Bayesian fair play

- Status: Accepted
- Date: 2026-12-03

## Context

A club deciding whether to accept a match wants three answers about the other team: will they show
up, will they play fair, are they our level? Teams play a few matches a month at most, at irregular
intervals, against a sparse set of opponents. New teams have no history and must not look extreme.
And a club may not read other clubs' matches (ADR 0013), so reputation cannot be recomputed by the
reader from raw history.

## Decision

- **Incremental and public.** `team_reputations` holds running aggregates per club, updated in the
  same transaction that ends a match, readable by any signed-in user. Nobody needs another club's
  history to read or update it.
- **Reliability**: each confirmed match that ends adds an observation per side: showed, no-show,
  or late cancel (cancelling a confirmed match inside the late-cancel window). Rates are
  exponentially recency-weighted with a 120-day half-life, maintained as decayed weight sums so
  out-of-order arrivals give the same result. `lowSample` below 5 matches.
- **Fair play**: opponents rate 1..5 (plus tags) within 7 days. The score is a Bayesian average
  with a prior of 4.0 worth 5 ratings: one angry rating cannot sink a new team, many ratings
  dominate. `lowSample` below 3 ratings. A team that did not show up cannot rate.
- **Level: Glicko-2, not Elo.** Elo has one number and a fixed K: it cannot say "we are not sure
  yet", so new or long-inactive teams either move too little or swing too much. Glicko-2 tracks a
  rating deviation that starts high (350), shrinks with games and grows back with inactivity (one
  rating period per 30 idle days), and a volatility for erratic teams. That deviation is exactly the
  "minimum sample" signal we need (`provisional` while deviation > 110 or fewer than 5 rated
  matches). Each played match is processed as its own rating period, both teams from their
  pre-match ratings. The rating maps to the 1..5 level band used on posts. The implementation is
  checked against Glickman's published worked example.
- No-shows and cancellations do not change the level: they are not games.

## Consequences

- Reads are one row; writes are two rows per finished match, locked in a fixed order.
- Rebuilding from history (if a formula changes) needs a privileged job that replays finished
  matches in order; the formulas are pure functions in `packages/core/src/matches/domain/reputation.ts`.
- Disputed results do not count until someone confirms them.
