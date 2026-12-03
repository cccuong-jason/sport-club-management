import { z } from 'zod'
import { Id, MoneyVnd, PositiveMoneyVnd } from './common'

/*
 * Matches between two clubs (Phase 2): a host club posts a match, another club
 * accepts it, both sides commit deposits paid directly to the other side's bank
 * account (VietQR), and the result feeds each team's reputation.
 * The platform never holds money (ADR 0022).
 */

export const MatchStatus = z.enum([
  'draft',
  'open',
  'pending_deposit',
  'confirmed',
  'played',
  'cancelled_by_host',
  'cancelled_by_guest',
  'no_show_host',
  'no_show_guest',
  'expired',
])
export type MatchStatus = z.infer<typeof MatchStatus>

/** public: listed in the open-match feed. unlisted: reachable only through the share link. */
export const MatchVisibility = z.enum(['public', 'unlisted'])
export type MatchVisibility = z.infer<typeof MatchVisibility>

export const MatchPitchType = z.enum(['five_a_side', 'seven_a_side', 'eleven_a_side', 'futsal'])
export type MatchPitchType = z.infer<typeof MatchPitchType>

/** Who pays the pitch fee. loser_pays splits evenly on a draw. */
export const FeeSplitRule = z.enum(['split_even', 'host_pays', 'guest_pays', 'loser_pays'])
export type FeeSplitRule = z.infer<typeof FeeSplitRule>

/** Self-declared playing level, 1 (casual) to 5 (strong). */
export const LevelBand = z.number().int().min(1).max(5)
export type LevelBand = z.infer<typeof LevelBand>

export const MatchSide = z.enum(['host', 'guest'])
export type MatchSide = z.infer<typeof MatchSide>

export const DepositStatus = z.enum(['pending', 'paid', 'refunded', 'forfeited', 'waived'])
export type DepositStatus = z.infer<typeof DepositStatus>

/** Final outcome of a confirmed match, agreed by both sides (or auto-confirmed). */
export const MatchOutcome = z.enum(['played', 'no_show_host', 'no_show_guest'])
export type MatchOutcome = z.infer<typeof MatchOutcome>

export const FairPlayTag = z.enum([
  'on_time',
  'respectful',
  'clean_play',
  'good_organizer',
  'late',
  'rough_play',
  'verbal_abuse',
  'disputed_result',
  'unpaid_fees',
])
export type FairPlayTag = z.infer<typeof FairPlayTag>

/** Stable machine codes for every refusal of a match operation (problem+json `code`). */
export const MatchProblemCode = z.enum([
  'match_not_open',
  'match_not_draft',
  'match_not_confirmed',
  'match_already_started',
  'match_not_started',
  'match_finished',
  'accept_window_closed',
  'own_match',
  'not_a_participant',
  'not_host',
  'deposit_deadline_passed',
  'deposit_not_pending',
  'not_deposit_payee',
  'payment_account_required',
  'result_already_proposed',
  'no_result_to_confirm',
  'cannot_confirm_own_result',
  'rating_window_closed',
  'already_rated',
  'checkin_window_closed',
  'checkin_too_far',
  'checkin_inaccurate',
  'already_checked_in',
  'webhook_unauthorized',
  'invalid_transition',
])
export type MatchProblemCode = z.infer<typeof MatchProblemCode>

// ---------------------------------------------------------------------------
// Inputs

const Latitude = z.number().min(-90).max(90)
const Longitude = z.number().min(-180).max(180)
export const GeoPoint = z.object({ lat: Latitude, lng: Longitude })
export type GeoPoint = z.infer<typeof GeoPoint>

/**
 * A receiving bank account. bankBin is the 6-digit NAPAS acquirer id; the
 * account name is ASCII uppercase as banks print it (no accents).
 */
export const BankAccount = z.object({
  bankBin: z.string().regex(/^\d{6}$/, 'Expected a 6-digit bank BIN'),
  accountNumber: z.string().regex(/^[0-9A-Za-z]{4,19}$/, 'Expected 4-19 letters or digits'),
  accountName: z
    .string()
    .trim()
    .min(2)
    .max(50)
    .regex(/^[A-Z0-9 .-]+$/, 'Uppercase ASCII letters, digits, spaces'),
})
export type BankAccount = z.infer<typeof BankAccount>

export const MatchPostInput = z
  .object({
    /** Venue from the venue directory, when known. */
    venueId: Id.nullish(),
    venueName: z.string().trim().min(2).max(120),
    venueAddress: z.string().trim().max(200).nullish(),
    /** Pitch location, enables check-in distance validation. */
    venueLocation: GeoPoint.nullish(),
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
    pitchType: MatchPitchType,
    levelMin: LevelBand,
    levelMax: LevelBand,
    feeSplit: FeeSplitRule,
    /** Total pitch rental, split by feeSplit. */
    pitchFee: PositiveMoneyVnd.nullish(),
    /** Deposit each committing side pays; 0 means no deposit. */
    depositAmount: MoneyVnd,
    /**
     * The guest always pays its deposit to the host (owner decision, ADR 0022). When true the
     * host also pays a deposit, to the guest's account.
     */
    hostDeposit: z.boolean().default(false),
    /**
     * Cancelling within this many hours of kick-off forfeits the canceller's deposit.
     * Default 24 = core `MATCH_RULES.lateCancelDefaultHours` (owner decision, ADR 0024).
     */
    lateCancelHours: z.number().int().min(0).max(72).default(24),
    visibility: MatchVisibility.default('unlisted'),
    note: z.string().trim().max(500).nullish(),
  })
  .refine((v) => Date.parse(v.endsAt) > Date.parse(v.startsAt), {
    message: 'endsAt must be after startsAt',
    path: ['endsAt'],
  })
  .refine((v) => Date.parse(v.endsAt) - Date.parse(v.startsAt) <= 6 * 3600_000, {
    message: 'A match lasts at most 6 hours',
    path: ['endsAt'],
  })
  .refine((v) => v.levelMin <= v.levelMax, {
    message: 'levelMin must not exceed levelMax',
    path: ['levelMax'],
  })
  .refine((v) => !v.hostDeposit || v.depositAmount > 0, {
    message: 'hostDeposit needs a depositAmount',
    path: ['hostDeposit'],
  })
export type MatchPostInput = z.input<typeof MatchPostInput>

export const AcceptMatchInput = z.object({ shareToken: z.string().min(16).max(64) })
export type AcceptMatchInput = z.infer<typeof AcceptMatchInput>

const Score = z.number().int().min(0).max(99)

export const MatchResultInput = z
  .object({
    outcome: MatchOutcome,
    hostScore: Score.nullish(),
    guestScore: Score.nullish(),
  })
  .refine(
    (v) =>
      v.outcome === 'played'
        ? v.hostScore != null && v.guestScore != null
        : v.hostScore == null && v.guestScore == null,
    { message: 'Scores are required for a played match and absent for a no-show' },
  )
export type MatchResultInput = z.infer<typeof MatchResultInput>

export const FairPlayInput = z.object({
  score: z.number().int().min(1).max(5),
  tags: z
    .array(FairPlayTag)
    .max(5)
    .default([])
    .refine((t) => new Set(t).size === t.length, 'Tags must be unique'),
})
export type FairPlayInput = z.input<typeof FairPlayInput>

export const CheckinInput = z.object({
  lat: Latitude,
  lng: Longitude,
  /** Reported GPS accuracy radius in metres. */
  accuracyM: z.number().min(0).max(10_000),
})
export type CheckinInput = z.infer<typeof CheckinInput>

// ---------------------------------------------------------------------------
// Outputs

/** Timestamps travel as ISO 8601 strings (UTC). */
const TimestampOut = z.iso.datetime({ offset: true })

export const MatchVenue = z.object({
  venueId: Id.nullable(),
  name: z.string(),
  address: z.string().nullable(),
  location: GeoPoint.nullable(),
})

/** What anyone holding the share link sees. No bank details, no people. */
export const MatchPostPublic = z.object({
  id: Id,
  shareToken: z.string(),
  status: MatchStatus,
  hostClubId: Id,
  hostClubName: z.string(),
  venue: MatchVenue,
  startsAt: TimestampOut,
  endsAt: TimestampOut,
  pitchType: MatchPitchType,
  levelMin: LevelBand,
  levelMax: LevelBand,
  feeSplit: FeeSplitRule,
  pitchFee: MoneyVnd.nullable(),
  depositAmount: MoneyVnd,
  hostDeposit: z.boolean(),
  lateCancelHours: z.number().int(),
  visibility: MatchVisibility,
  note: z.string().nullable(),
  /** Last moment another club can accept. */
  acceptBy: TimestampOut,
})
export type MatchPostPublic = z.input<typeof MatchPostPublic>

export const DepositView = z.object({
  id: Id,
  payerSide: MatchSide,
  payerClubId: Id,
  payeeClubId: Id,
  amount: PositiveMoneyVnd,
  status: DepositStatus,
  referenceCode: z.string(),
  dueAt: TimestampOut,
  paidAt: TimestampOut.nullable(),
  /** Bank details and QR, shown to club admins only. */
  payee: BankAccount.nullable(),
  /** EMVCo VietQR payload to render as a QR code; only while pending, for the payer's admins. */
  vietQr: z.string().nullable(),
})
export type DepositView = z.input<typeof DepositView>

export const MatchResultView = z.object({
  outcome: MatchOutcome,
  hostScore: z.number().int().nullable(),
  guestScore: z.number().int().nullable(),
  proposedBy: MatchSide,
  proposedAt: TimestampOut,
  confirmedAt: TimestampOut.nullable(),
  /** auto: confirmed after the confirmation window passed without an answer. */
  confirmedBy: z.enum(['host', 'guest', 'auto']).nullable(),
  disputed: z.boolean(),
})
export type MatchResultView = z.input<typeof MatchResultView>

export const FeeShares = z.object({ host: MoneyVnd, guest: MoneyVnd })

/** A match as one of its two participant clubs sees it. */
export const MatchView = MatchPostPublic.extend({
  viewerSide: MatchSide,
  guestClubId: Id.nullable(),
  guestClubName: z.string().nullable(),
  acceptedAt: TimestampOut.nullable(),
  depositDueAt: TimestampOut.nullable(),
  /** From this moment a cancellation forfeits the canceller's deposit. */
  lateCancelFrom: TimestampOut,
  closedAt: TimestampOut.nullable(),
  deposits: z.array(DepositView),
  result: MatchResultView.nullable(),
  /** Pitch fee per side once the outcome is known (or for rules that do not depend on it). */
  feeShares: FeeShares.nullable(),
  /** Number of the viewer's own players who checked in. */
  myCheckins: z.number().int(),
})
export type MatchView = z.input<typeof MatchView>

export const MatchList = z.object({ items: z.array(MatchView) })
export const MatchPostList = z.object({ items: z.array(MatchPostPublic) })

export const CheckinView = z.object({
  id: Id,
  at: TimestampOut,
  /** Distance to the pitch, when its location is known. */
  distanceM: z.number().int().nullable(),
})
export type CheckinView = z.input<typeof CheckinView>

export const FairPlayView = z.object({
  id: Id,
  score: z.number().int(),
  tags: z.array(FairPlayTag),
})

export const DepositList = z.object({ items: z.array(DepositView) })

export const PaymentAccountView = BankAccount.extend({
  /** Whether a SePay webhook key has been issued. */
  sepayConnected: z.boolean(),
})
export type PaymentAccountView = z.input<typeof PaymentAccountView>

/** The key is shown once; only its hash is stored. */
export const WebhookKeyIssued = z.object({
  provider: z.literal('sepay'),
  webhookPath: z.string(),
  apiKey: z.string(),
})

export const BankTransactionMatchStatus = z.enum(['matched', 'unmatched', 'ignored'])
export const BankTransactionView = z.object({
  id: Id,
  provider: z.string(),
  providerTxId: z.string(),
  direction: z.enum(['in', 'out']),
  amount: MoneyVnd,
  content: z.string(),
  occurredAt: TimestampOut,
  matchStatus: BankTransactionMatchStatus,
  reason: z.string().nullable(),
})
export const BankTransactionList = z.object({ items: z.array(BankTransactionView) })

/**
 * SePay webhook body (https://docs.sepay.vn). Unknown fields are ignored.
 * transferAmount is in VND.
 */
export const SepayWebhookBody = z.object({
  id: z.union([z.number().int(), z.string().min(1)]),
  gateway: z.string().nullish(),
  transactionDate: z.string(),
  accountNumber: z.string().nullish(),
  subAccount: z.string().nullish(),
  code: z.string().nullish(),
  content: z.string().nullish(),
  transferType: z.enum(['in', 'out']),
  transferAmount: z.number().int().nonnegative(),
  accumulated: z.number().nullish(),
  referenceCode: z.string().nullish(),
  description: z.string().nullish(),
})
export type SepayWebhookBody = z.infer<typeof SepayWebhookBody>

export const WebhookAck = z.object({ success: z.literal(true) })

/**
 * A team's reputation, built from both sides of its matches. Rates are
 * recency-weighted; flags say when a number rests on too few matches to trust.
 */
export const TeamReputation = z.object({
  clubId: Id,
  reliability: z.object({
    /** Confirmed matches that reached an outcome (played, no-show or late cancel). */
    matches: z.number().int(),
    noShows: z.number().int(),
    lateCancels: z.number().int(),
    /** Recency-weighted share of commitments the team did not show up for (0..1). */
    noShowRate: z.number().min(0).max(1).nullable(),
    lateCancelRate: z.number().min(0).max(1).nullable(),
    lowSample: z.boolean(),
  }),
  fairPlay: z.object({
    /** Bayesian average on 1..5; new teams start near the prior. */
    score: z.number().min(1).max(5),
    ratings: z.number().int(),
    lowSample: z.boolean(),
  }),
  level: z.object({
    /** Glicko-2 rating (1500 = average), deviation and the matching level band. */
    rating: z.number(),
    deviation: z.number(),
    band: LevelBand,
    ratedMatches: z.number().int(),
    provisional: z.boolean(),
  }),
  updatedAt: TimestampOut.nullable(),
})
export type TeamReputation = z.input<typeof TeamReputation>
