# 0071. Ratings and levels for each sport

- Status: Proposed, nothing of it is built. The skills of each sport need the owner's yes first.
- Date: 2026-12-30
- Would change: ADR 0039 (the player card); builds on ADR 0070 (positions and counts for each sport)

## Context

Six skills (pace, shooting, passing, dribbling, defending, stamina) and one level describe every player. They are football's. A match of any
sport can be rated today with these six, and its result moves the one level. So a volleyball player would be rated for "shooting", and a
badminton result would move a football level. The card hides this for now (ADR 0070): other sports show no skills and no level.

## Proposal

### Skills live in configuration

- `config/player-skills.json`: for each sport 5 or 6 skill ids in their order on the card. Labels are message keys. A sport without an entry
  cannot be rated. An id is never reused for something else; a skill can be retired (no new ratings, history kept).
- The contract replaces the fixed enum by `{ sport, skill }`, checked against that list.

### Data

| Today | Then |
| --- | --- |
| `player_ratings`: one column for each of the six skills | `player_ratings` (match, rater, ratee, sport) and `player_rating_scores` (rating, skill, score 1..5) |
| `player_rating_residuals`, `player_attribute_stats`: key (user, attribute) | key (user, sport, attribute) |
| `player_skill_ratings`: key user | key (user, sport); `player_skill_matches` gets the sport |
| `player_reputations`: all sports | stays the total; `player_sport_reputations` exists already |

- The sport of a rating is the sport of its **match**, set by the server, never by the rater.
- The rules (weights, thresholds, minimum numbers of raters, anonymity, public strengths) stay ADR 0039's and hold **within one sport**. The
  mean a player is pulled towards is that of the same sport.
- A level is updated only by matches of its sport. For sports played one against one or two against two the same model runs with teams of one
  or two; whether `beta` needs its own value for each sport is checked on real results before it is shown.
- A percentile and a public level need the minimum of established players **of that sport** in the province. New sports will show "not enough
  ratings yet" for a while, which is true.

### Moving what is there

1. New tables beside the old ones; the job writes both.
2. Each old rating gets the sport of its match. Football matches: all six scores move as they are.
3. **Futsal matches** were rated with the same six words, which fit futsal. Proposed: they move to futsal, and the football card is computed
   again without them. Some football numbers will change, so players are told once.
4. **Ratings from matches of other sports** used football's words. They are not translated into other skills: they stay stored and in the
   data export, and count nowhere.
5. Levels are rebuilt for each sport by replaying the matches in their order (`player_skill_matches.seq`).
6. Reads switch over once a comparison finds no difference for people who played football only. The old columns go in a later release.

### Draft of the skills, for the owner to change

| Sport | Skills |
| --- | --- |
| Football | pace, shooting, passing, dribbling, defending, stamina (as today) |
| Futsal | ball control, passing, finishing, dribbling, pressing, stamina |
| Basketball | shooting, ball handling, passing, rebounding, defence, stamina |
| Volleyball | serve, reception, setting, attack, block, floor defence |
| Badminton | smash, net play, clears and drops, defence, footwork, stamina |
| Tennis | serve, forehand, backhand, net play, footwork, stamina |
| Pickleball | serve and return, dinking, third shot, volley, footwork, placement |
| Table tennis | serve, receive, forehand, backhand, spin, footwork |

A volleyball libero does not serve or block: a rater can leave a skill out, and a skill nobody scored has no corner (ADR 0070).
The Vietnamese terms are not here (ADR 0013); they are with the owner for review and will be messages.

## Questions for the owner

- Do these skills fit, sport by sport? Which sport goes first?
- Futsal: a card of its own (step 3), or part of football for good?
- Singles and doubles: one level for a racket sport, or one for each?

## Consequences

- About three releases: tables and both writes, the switch of the reads, the end of the old columns.
- The rating form asks for different things by sport, so it loads its labels from the match's sport.
