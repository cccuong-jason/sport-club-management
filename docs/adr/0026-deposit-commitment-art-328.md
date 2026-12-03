# 0026. Deposit commitment under Civil Code Art. 328

- Status: Accepted (decided by owner, 3 Dec 2026). **Legal review pending before real money.**
- Date: 2026-12-04
- Amends: [0022](0022-deposits-direct-to-payee.md) (the reciprocal `hostDeposit` is removed),
  [0024](0024-match-lifecycle.md) (the deadline sweeper now exists).

## Context

A "match hold deposit" is how amateur clubs make a booked match binding: the guest sends money to
the host, and whoever lets the match down loses something. ADR 0022 kept the money out of the
platform (each transfer goes from one club's bank account straight to the other's). It left three
things open: what each side owes when the match ends badly, how a refund that never comes is
tracked, and a second, opt-in deposit from the host to the guest (`hostDeposit`) that duplicated
what the law already provides.

Vietnamese civil law already has the instrument. Under the **Civil Code 2015, Art. 328**
(deposit), when the party that gave the deposit refuses to perform, the deposit goes to the party
that received it; when the party that received it refuses, it must return the deposit **plus an
amount equal to it**, unless the parties agreed otherwise. One deposit from the guest therefore
binds both sides. **Art. 330** (escrow, money held in a blocked account at a credit institution)
is a different instrument that needs a bank; we do not offer it.

The owner's rules (3 Dec 2026):

- The platform never holds money. The guest pays the host directly (VietQR); SePay only
  reconciles the host's own notifications.
- Guest no-show or late cancel: the guest forfeits the deposit (the host keeps it).
- Host no-show or late cancel: the host owes the deposit plus an equal amount ("double refund").
- A forfeit depends **only** on attendance or cancellation, never on the result. There is no
  platform cut, and nothing pays out based on who wins. **Penal Code 2015 Art. 321** (gambling)
  is the reason: money that changes hands on the outcome of a match is a wager. Results feed
  ratings only.
- The wording stays neutral: "match hold deposit", "refund", "double refund". Codes and states
  carry no betting slang; a unit test scans every code for it.

## Decision

### One deposit, two-sided commitment

`hostDeposit` is removed from the contract, core, API, schema (migration 0013) and tests. A match
with `depositAmount > 0` has exactly one deposit, paid by the guest to the host. Accepting such a
match requires the guest club to have a payment account set, because the host may have to pay a
refund back to it.

### Settlement plan (pure, `packages/core/src/matches/domain/settlement.ts`)

When a match reaches a terminal state, `planSettlement` maps it to the deposit outcome and the
obligations. With deposit `D` already paid:

| Terminal state                         | Fault | Deposit  | Obligation (host to guest) | Net to host |
| -------------------------------------- | ----- | -------- | -------------------------- | ----------- |
| played                                 | none  | refund   | refund `D`                 | 0           |
| cancelled in time (either side)        | none  | refund   | refund `D`                 | 0           |
| expired (accept cut-off or unpaid)     | none  | refund   | refund `D` (if paid)       | 0           |
| guest no-show / guest late cancel      | guest | forfeit  | none                       | +`D`        |
| host no-show / host late cancel        | host  | refund   | double refund `2D`         | -`D`        |
| any fault, then **waived**             | none  | refund   | refund `D`                 | 0           |

Money is conserved: what the guest paid minus what the host returns is the net in the last column.
That holds for every row (a property test runs 2,000 random cases). The score never enters the
function's inputs, and a property test proves that.

**Waivers.** One side proposes and the other accepts (`settlement_waivers`, one per match).
`mutual_agreement` waives the money only: a no-show stays on the reputation record. `weather` and
`venue_closed` are **no-fault**: the money is waived *and* the reliability record of the fault is
removed (exact subtraction of its decayed weight). A cancel with reason `weather` or
`venue_closed` proposes the matching waiver automatically; the other side still has to accept.
When a waiver is accepted, an open double refund is written off by the system, a forfeited deposit
becomes refunded, and a plain refund obligation is created. A disputed penalty cannot be waived
until the dispute ends.

### Obligations (`settlement_obligations`)

Each obligation has a debtor, a creditor, a match, a kind (`refund` | `double_refund`), a reason,
an amount (integer VND), a reference code (`RF` + 8 Crockford symbols + check), a due time (72 h
after the match closed or the waiver was accepted; `MATCH_RULES.obligationDueHours`), and a status:

```
pending --confirm_receipt(creditor)----------------------------> paid_confirmed
pending --mark_paid(debtor, bank ref?)--> pending (reported)
pending --open_dispute(reason)--> disputed --resolve(paid|unpaid|written_off)--> ...
pending --write_off(creditor | operator | system)--------------> written_off
pending --mark_overdue(system, at due time)--> pending (overdue)
```

- The **creditor** confirms receipt. The **debtor** may mark the obligation paid, with an optional
  bank reference; that is a claim, not a settlement.
- **Disputes** carry a reason code: `not_received` (creditor, only after the debtor reported
  payment), `already_paid` (debtor), `amount_incorrect`, `outcome_contested`, `other`. Each side
  may only concede: the debtor may resolve as `unpaid`, the creditor as `paid` or `written_off`;
  an operator (internal token, `POST /internal/obligations/{id}/resolve`) may choose any outcome.
  A dispute **freezes** reputation effects until it is resolved.
- Every command is idempotent: replaying it returns the same state and version, with no new event.

### Reputation

`TeamReputation.settlement` reports `overdue`, `flagged`, `settled` and `settledLate`. They are
kept **separate from the no-show rate**: an unpaid debt is a strong negative of its own and is not
blended into reliability.

- **Flagged:** the club has an obligation that is pending, past due (stamped overdue by the
  sweeper or lazily) and not reported paid. A dispute removes the flag while it lasts.
- **Paying late** clears the flag but keeps the record (`settledLate`).
- Counters move incrementally through `settlementReputationDelta`. A random-sequence property test
  checks that the counters always equal a recount of the projection.

### Events (`match_events`)

Every change emits a domain event code with params: four from the sweeper
(`match_acceptance_closed`, `match_deposit_expired`, `match_result_auto_confirmed`,
`settlement_obligation_overdue`) and nine from settlement (created, marked paid, receipt
confirmed, dispute opened/resolved, written off, waiver proposed/accepted/declined). The table is
append-only: no UPDATE, DELETE or TRUNCATE grant, and a trigger refuses UPDATE even from the
owner. An obligation equals the fold of its events (`foldObligation`), and an integration test
rebuilds every obligation from the log and compares it with the row.

### Deadline sweeper (`apps/worker`, `packages/core/src/matches/sweeper.ts`)

pg-boss jobs. `match-sweep-scan` runs every minute (`MATCH_SWEEP_CRON`, time zone
Asia/Ho_Chi_Minh) and enqueues one job per due item on four queues:

| Queue                         | Due when                                                   | Event                           |
| ----------------------------- | ---------------------------------------------------------- | ------------------------------- |
| `match-close-acceptance`      | draft/open and kick-off ≤ now + 3 h                        | `match_acceptance_closed`       |
| `match-expire-unpaid-deposit` | pending deposit and `deposit_due_at` ≤ now                 | `match_deposit_expired`         |
| `match-auto-confirm-result`   | undisputed proposal, 48 h after the later of end and report | `match_result_auto_confirmed`   |
| `settlement-mark-overdue`     | pending, not reported paid, `due_at` ≤ now                 | `settlement_obligation_overdue` |

- **Two steps, no cross-club reads.** The scan runs as `scm_match_system`, which can read only
  ids, statuses and deadline columns (column grants). Each item then runs as `scm_app` in the host
  club's context, with the row locked, through the same code as user requests (`applyTimeouts`,
  `applyObligationCommand`).
- **Idempotent under retries.** Jobs carry a singleton key per item. An item that is no longer due
  (retried, or already handled lazily by a request) changes nothing and emits nothing. Concurrent
  handlers produce exactly one effect.
- Lazy timeouts (ADR 0024) still apply. The sweeper makes deadlines take effect when nobody looks;
  both paths record the same events.
- Tests use a fake clock at every boundary: 1 ms before, exactly at, and a retry at each deadline.

All deadlines are durations (hours from an instant), so they do not depend on a time zone. Times
are stored as `timestamptz` (UTC). The only local-time rule is the cron schedule, which runs in
Asia/Ho_Chi_Minh.

### Escrow later, through a licensed partner

If clubs ask for the platform to hold deposits, the funds must sit with a licensed intermediary,
never with us. Candidates:

- **Ngan Luong** "payment hold" (funds held until release);
- **Bao Kim** collection and payment support.

**payOS and SePay are not escrow**: payOS creates payment links into the merchant's own account,
and SePay reads the account's own bank notifications. Neither holds funds for a third party.

## Data model

| Entity                   | Owner                                       | Cardinality                                                     | Written by                                              | Read by                                             |
| ------------------------ | ------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------- | --------------------------------------------------- |
| `settlement_obligations` | shared by the two parties of the match      | 0..n per match, **at most one open** (pending or disputed)      | match close, waiver accept, the six commands, sweeper   | match view, obligation list per club (debtor/creditor), sweeper scan |
| `settlement_waivers`     | shared by the two parties                   | 0..1 per match (re-proposed in place after a decline)           | propose, answer, cancel with weather/venue_closed       | match view                                          |
| `match_events`           | shared by the parties (guest nullable before acceptance) | 0..n per match; 0..n per obligation                  | every state change (append-only)                        | match event list, rebuild/audit                     |
| `team_reputations` (+3 counters) | the club                            | 1 per club                                                      | settlement deltas in the same transaction               | reputation view                                     |
| `match_posts.cancel_reason` | shared                                   | 1 per match, only on cancelled states (CHECK)                   | cancel                                                  | match view                                          |

- **Keys:** UUIDv7 generated in code (time-ordered, good B-tree locality). Shared rows reference
  their match through `(match_id, host_club_id, guest_club_id)`, so a row cannot point at another
  pair of clubs. Debtor and creditor must be those two clubs and differ (CHECK).
- **Enums:** `text` + CHECK (no pg enums, so values can be added without a type migration).
  Each set is mirrored by a Zod enum, and a parity test compares the two.
- **Money:** `bigint` VND, `amount > 0`, read as a safe integer.
- **Constraints carry the state machine:** a dispute reason exactly when disputed; a time when
  paid; `settled_late` only when paid; a bank reference only after a debtor report; versions ≥ 1;
  non-negative reputation counters with `settled_late ≤ settled`; JSONB `params` must be an
  object. JSONB is used only for event params, which are open per event code.
- **Concurrency:** commands lock the obligation (or match) row, then update with a version guard.
  The partial unique index `settlement_obligations_open_key` is the last wall against a second
  open obligation. Reference code collisions retry inside a savepoint, at most five times, and
  only on the reference key.
- **Security:** forced RLS with a parties policy (`app_club_id()` is the host or the guest) on all
  three tables. `match_events` INSERT also checks that the host and guest match the match row.
  The `scm_match_system` role sees only deadline columns.

**Growth and hot queries.** At most one or two obligations per deposit match, and about 3 to 10
events per match: about 10^5 events a year at 10k matches/year.

| Query                               | Index                                                                  |
| ----------------------------------- | ---------------------------------------------------------------------- |
| a club's debts by status and due    | `settlement_obligations_debtor_idx (debtor_club_id, status, due_at)`    |
| a club's credits by status          | `settlement_obligations_creditor_idx (creditor_club_id, status)`        |
| the overdue scan                    | partial `settlement_obligations_overdue_sweep_idx (due_at)` where pending, not overdue, not reported |
| a match's events in order           | `match_events_match_idx (match_id, at)`                                 |
| an obligation's history             | partial `match_events_obligation_idx` where obligation_id is not null   |
| the acceptance and deposit scans    | partial `match_posts_accept_sweep_idx`, `match_posts_deposit_sweep_idx` |
| the auto-confirm scan               | partial `match_results_auto_confirm_idx`                                |

**Partitioning plan.** None now. `match_events` is the only table that grows without bound. Past
about 50M rows, or when VACUUM on it becomes noticeable, it should be range-partitioned by month on
`at` (UUIDv7 ids keep ordering within a partition). The append-only rule makes old partitions
read-only and cheap to archive. Obligations stay unpartitioned: they are bounded by matches.

**Migrations (forward-only, expand → contract).** 0011 adds the tables, columns and indexes
(expand). 0012 adds the roles, grants, RLS and the append-only trigger. 0013 drops `host_deposit`
and its constraint (contract), after every reader had stopped using it in the same release; no
backfill was needed because no production deposits exist. A test runs every migration from zero on
PGlite and compares tables, columns, types, nullability, enums, keys, foreign keys, CHECKs and
indexes against the Drizzle schema.

## Consequences

- One deposit commits both sides, as the Civil Code intends. The product never moves money, and
  never makes money depend on who wins.
- A host that does not refund is visible (`flagged`), and stays on record even after paying late.
  Honest disagreements do not damage either side while they are disputed.
- The worker must run for deadlines to apply without user traffic. In production, the worker's
  login role must be allowed to `SET ROLE scm_app` and `scm_match_system`.

## Legal review (pending before real money)

Not legal advice: this section records the design intent and the questions for counsel.

- **Civil Code 2015, Art. 328** (deposit) is the basis of the forfeit and the double refund.
  **Art. 330** (escrow at a credit institution) is not used.
- **Decree 52/2024/ND-CP** (non-cash payments):
  - **Art. 3(17)** defines collection and payment support services as receiving and processing
    electronic data, computing collection/payment results and making payment to the parties.
  - **Art. 8(7), 8(8)** are prohibited acts relevant to accounts and payment services.
  - **Art. 22** covers the intermediary payment service licence.

  The platform receives no funds and makes no payment. It generates QR codes and reads a payee's
  own notifications.
- **Decree 340/2025/ND-CP, Art. 31(6)** (administrative penalties in money and banking): the
  sanction exposure if the design were judged an unlicensed intermediary service.
- **Penal Code 2015, Art. 321** (gambling): why a forfeit never depends on the result.
- The wording of Decree 52 Art. 8(7), 8(8) and 22 and Decree 340 Art. 31(6) is cited as given in
  the owner's brief. We could not check it against the primary text; counsel should confirm it.

Questions for the lawyer:

1. Does reconciling a club's own bank notifications (SePay webhook, reference + amount matching)
   count as "processing electronic data" for collection under Decree 52 Art. 3(17)?
2. Is the double refund enforceable between amateur clubs and individuals, who are often informal
   groups with no legal entity? Who is the contracting party?
3. How are forfeits and double refunds received by individuals taxed (personal income tax), and
   does the club or the receiving admin carry it?
4. Did the 2026 amendments change Decree 52's scope? Search results show a 2026 consolidated State
   Bank text that may be Decree 52 as amended; we have not checked it.

## Follow-ups

- **`loser_pays` pitch-fee split** (existing, ADR 0024): the pitch fee share depends on the score.
  It is not a deposit, and no money passes through us. Still, it ties a payment to the result,
  which conflicts with the owner's "nothing pays based on who wins" and with the Art. 321
  reasoning. **Owner decision needed:** remove it, or keep it and record why it is not a wager.
- A deposit paid after the match expired needs a refund obligation. Today the payee sees the
  transaction as unmatched.
- Netting a refund against the guest's share of the pitch fee (one transfer instead of two).
- Confirmed matches that never get a result report stay `confirmed`. They need a rule: for
  example, auto-close as played after N days, or ask both sides.
- Operator dispute resolution moves to Clerk roles with the operator UI (like ADR 0015).
- Gaps in existing tables, for a later expand/contract pass:
  - Older tables use v4 `defaultRandom()` keys and pg enums (`match_status`, `pitch_type`, venue
    enums), unlike the text + CHECK rule here.
  - `match_posts.deposit_amount` has no upper bound.
  - `team_reputations` has no version column.
  - `deposits` and `bank_transactions` have no event log.
- Due window (72 h), sweep cadence (1 min) and the strength of the `flagged` signal are starting
  values for the owner to tune.
