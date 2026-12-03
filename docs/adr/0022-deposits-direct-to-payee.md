# 0022. Deposits are paid directly to the other side; we only read notifications

- Status: Accepted (Decided by owner, 3 Dec 2026). Legal review required before real money.
- Date: 2026-12-03
- Amended by: [0026](0026-deposit-commitment-art-328.md) (the reciprocal `hostDeposit` is removed;
  outcomes follow Civil Code Art. 328 with refund obligations)

## Context

Matches need commitment: a club that does not show up should lose something. The usual practice in
amateur football is a deposit transferred to the organiser. Holding that money ourselves would
make the platform a payment intermediary. In Vietnam, payment intermediary services (collection and
payment support, e-wallets, switching) need a State Bank licence under Decree 52/2024/ND-CP on
non-cash payments. We do not want, and cannot get at this stage, such a licence.

> **Legal review required before real money.** No real deposit may flow through the product
> until a lawyer has reviewed this design against Decree 52/2024/ND-CP. The owner's decision
> below does not waive this.

## Owner decision (3 Dec 2026)

- **The guest team pays the deposit to the host team**, by direct bank transfer. The platform
  holds no money at any point. (The opt-in reciprocal deposit `hostDeposit` was removed by ADR
  0026: under Civil Code Art. 328 one deposit binds both sides.)

## Decision

- **The platform never receives, holds, pools or moves money.** Each deposit is a bank transfer from
  the payer club straight to the other club's own account. Default: the guest pays the host (who
  booked the pitch). There is no platform account
  in the flow, and no balance or wallet in the data model.
- We generate a **VietQR** (EMVCo merchant-presented QR, NAPAS profile, `QRIBFTTA`) with the
  payee's BIN and account, the exact amount and a reference code. It is a convenience for the payer's
  banking app; the transfer happens between the two banks.
- **Reference codes** (`DP` + 8 random Crockford base-32 symbols + a Luhn mod 32 check, 11
  characters): ASCII only, short enough for every bank's transfer content and the 25-character QR
  purpose field, case-insensitive, look-alike letters read as digits, single typos detected, unique
  in the database with a retry.
- **Reconciliation** reads notifications about the payee's own account through a
  `PaymentProvider`. The first adapter is **SePay**: the club connects its own SePay account and sets
  a webhook to `/v1/webhooks/sepay/{clubId}` with an API key we issue (stored as a SHA-256 hash, shown
  once, compared in constant time). Notifications are stored once per provider transaction id
  (idempotent under retries), with a hash of the raw body.
- A transaction settles a deposit only when exactly one **pending** deposit of that payee matches
  its reference code **and** exact amount (and the account, when reported). Everything else (no
  code, unknown code, wrong amount, deposit no longer pending, outgoing) is stored as `unmatched` or
  `ignored` for the payee to review. Money is never assigned on a guess.
- Without a provider, the payee confirms receipt by hand (`confirmDepositReceived`).
- At the end of a match each deposit gets an outcome: **refund** (the payee returns it), **forfeit**
  (the payee, who is the other side, keeps it: no-show, or a cancel inside the late-cancel window of
  a confirmed match) or **waive** (it was never paid). The platform records the outcome; the payee
  makes any refund from their own account.

## Consequences

- No licence, no custody, no chargebacks, no float: the legal and operational surface stays small.
- Refunds depend on the payee's good faith. ADR 0026 tracks every refund as an obligation the
  creditor confirms, and an unpaid one past due flags the debtor's reputation.
- **Legal review required before real money** (not waived by the owner decision): this ADR
  records the design intent (direct payee-to-payee transfers, the platform only generating QR
  codes and reading the payee's own notifications), not a legal opinion on Decree 52/2024/ND-CP.
  The SePay relationship is between the club and SePay.
- SePay's HMAC signature mode and other providers (Casso, bank Open APIs) are further adapters
  behind the same interface.
