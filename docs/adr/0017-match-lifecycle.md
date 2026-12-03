# 0017. Match lifecycle: pure state machine, lazy deadlines, two-sided results

- Status: Accepted
- Date: 2026-12-03

## Context

A match goes from draft to a terminal state through actions of the host, the guest, other clubs
and the clock (deposit deadlines, result confirmation). There is no worker process yet. Both sides
must agree on what happened, and a team that did not show up has no reason to confirm its own
no-show.

## Decision

- **One pure function decides every transition** (`decide(facts, actor, command, now)` in
  `packages/core/src/matches/domain/state-machine.ts`): `draft -> open -> pending_deposit ->
  confirmed -> played | no_show_host | no_show_guest`, cancellation by either side, and `expired`.
  It returns the next status or a stable problem code (`match_not_open`, `deposit_deadline_passed`,
  ...). Tests cover every status x actor x command combination.
- **Deadlines** (all in `MATCH_RULES`): accepting closes 3 h before kick-off when a deposit is
  required (1 h otherwise); deposits are due 24 h after acceptance but no later than 3 h before
  kick-off; a cancel of a confirmed match within `lateCancelHours` (default 24) of kick-off is late.
- **Lazy timeouts.** Expiry and auto-confirmation take effect the next time anyone touches the match
  (read, write or webhook), under the match row lock, with `now` passed in. A sweeper job can later
  call the same code; nothing depends on it running.
- **Results are two-sided.** The first report is a proposal; the same report from the other side
  confirms it; a different report replaces it and marks it disputed. An undisputed proposal is
  confirmed automatically after 48 h, so a no-show cannot block the outcome by staying silent. A
  disputed result waits for one side to accept the other's version (dispute resolution by staff is a
  follow-up).
- Errors carry a specific `problemCode` (`MatchError`) on top of the generic class
  (`conflict`/`forbidden`/`validation_failed`), which sets the HTTP status; the API returns the
  specific code in problem+json.

## Consequences

- Clients can switch on codes; all rules live in one tested function.
- A match nobody looks at stays in its last state in the database until touched; reports that list
  matches across clubs (none yet) must apply the same timeouts or run the sweeper first.
