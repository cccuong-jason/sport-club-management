# 0017. Match lifecycle: pure state machine, lazy deadlines, two-sided results

- Status: Accepted (Decided by owner, 3 Dec 2026)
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
- **Deadlines** (all in `MATCH_RULES`, decided by the owner on 3 Dec 2026):
  - accepting closes **3 h before kick-off**, with or without a deposit
    (`acceptCutoffBeforeStartHours`);
  - the deposit is due **within 24 h of acceptance** (`depositWindowHours`), and never later than
    3 h before kick-off;
  - a cancel of a confirmed match **within 24 h before kick-off** is a late cancel
    (`lateCancelDefaultHours`, the default of the per-match `lateCancelHours`);
  - a result **auto-confirms 48 h after the match** (`resultConfirmHours`), see below.
- **Lazy timeouts.** Expiry and auto-confirmation take effect the next time anyone touches the match
  (read, write or webhook), under the match row lock, with `now` passed in. A sweeper job can later
  call the same code; nothing depends on it running.
- **Results are two-sided.** The first report is a proposal; the same report from the other side
  confirms it; a different report replaces it and marks it disputed. An undisputed proposal is
  confirmed automatically 48 h after the match ends (or 48 h after the report, if it came later,
  so the other side always has the full window), so a no-show cannot block the outcome by staying
  silent. A
  disputed result waits for one side to accept the other's version (dispute resolution by staff is a
  follow-up).
- Errors carry a specific `problemCode` (`MatchError`) on top of the generic class
  (`conflict`/`forbidden`/`validation_failed`), which sets the HTTP status; the API returns the
  specific code in problem+json.

## Consequences

- Clients can switch on codes; all rules live in one tested function.
- A match nobody looks at stays in its last state in the database until touched; reports that list
  matches across clubs (none yet) must apply the same timeouts or run the sweeper first.
