import { z } from 'zod'
import { Id, MoneyVnd, PositiveMoneyVnd } from './common'
import { BankAccount, MatchSide } from './match-parties'
import { CancelReason, SettlementObligationView, SettlementWaiverView } from './settlement'

export { BankAccount, MatchSide } from './match-parties'

/*
 * Matches between two clubs (Phase 2): a host club posts a match, another club
 * accepts it and pays the match hold deposit directly to the host's bank
 * account (VietQR), and the result feeds each team's reputation. What either
 * side owes afterwards follows Civil Code Art. 328 (settlement.ts, ADR 0026).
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
  /** An operator voided a disputed result (ADR 0041): no fault, no rating, deposit refunded. */
  'voided',
])
export type MatchStatus = z.infer<typeof MatchStatus>

/** public: listed in the open-match feed. unlisted: reachable only through the share link. */
export const MatchVisibility = z.enum(['public', 'unlisted'])
export type MatchVisibility = z.infer<typeof MatchVisibility>

export const MatchPitchType = z.enum(['five_a_side', 'seven_a_side', 'eleven_a_side', 'futsal'])
export type MatchPitchType = z.infer<typeof MatchPitchType>

/**
 * Who pays the pitch fee. Never depends on the match result (owner decision, 4 Dec 2026:
 * Penal Code Art. 321 risk, ADR 0031). `custom`: fixed shares agreed in the post.
 */
export const FeeSplitRule = z.enum(['split_even', 'host_pays', 'guest_pays', 'custom'])
export type FeeSplitRule = z.infer<typeof FeeSplitRule>

/**
 * A sport id from the core `sports` table (ADR 0052). The list is data, not code: a new
 * sport is a row (with the formats it allows), so the contract checks only the shape.
 */
export const SportId = z.string().regex(/^[a-z][a-z0-9_]{1,31}$/, 'Expected a sport id')
export type SportId = z.infer<typeof SportId>

/**
 * How a game is played and who the post is looking for (ADR 0052).
 * - team_match: one team waits for another team (the only format a club can accept).
 * - singles / doubles: fixed sides of 1 or 2 players.
 * - open_session: a group of players without sides, usually rotating, paid per person.
 * - fill_in: a team needs extra players for its own game.
 */
export const GAME_FORMATS = ['team_match', 'singles', 'doubles', 'open_session', 'fill_in'] as const
export const GameFormat = z.enum(GAME_FORMATS)
export type GameFormat = z.infer<typeof GameFormat>

/** Players a fixed-sides format always has. */
export const FIXED_SIDES_CAPACITY = { singles: 2, doubles: 4 } as const

/** Field positions a fill-in post may ask for (football and futsal). */
export const FIELD_POSITIONS = ['gk', 'df', 'mf', 'fw'] as const
export const FieldPosition = z.enum(FIELD_POSITIONS)
export type FieldPosition = z.infer<typeof FieldPosition>

export const GENDER_MIXES = ['men', 'women', 'mixed'] as const
export const GenderMix = z.enum(GENDER_MIXES)
export type GenderMix = z.infer<typeof GenderMix>

/** What the host says the game comes with. Declared per post, not a venue fact. */
export const GAME_AMENITIES = ['roof', 'parking', 'shower', 'bibs', 'water'] as const
export const GameAmenity = z.enum(GAME_AMENITIES)
export type GameAmenity = z.infer<typeof GameAmenity>

/**
 * Where a post's places stand, derived from status and counts (never stored):
 * open, almost_full (few places left), full, waitlist (full, the host keeps a waitlist),
 * locked (the opponent or roster is settled), cancelled.
 */
export const SlotState = z.enum(['open', 'almost_full', 'full', 'waitlist', 'locked', 'cancelled'])
export type SlotState = z.infer<typeof SlotState>

/** A sport as the `sports` table lists it. */
export const SportInfo = z.object({
  id: SportId,
  formats: z.array(GameFormat),
  /** Pitch sizes a post of this sport must name; empty when the sport has none. */
  pitchTypes: z.array(MatchPitchType),
  /** Whether a fill-in post may name the field positions it misses. */
  positions: z.boolean(),
})
export type SportInfo = z.infer<typeof SportInfo>

/** Self-declared playing level, 1 (casual) to 5 (strong). */
export const LevelBand = z.number().int().min(1).max(5)
export type LevelBand = z.infer<typeof LevelBand>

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
  // Settlement (ADR 0026)
  'obligation_not_pending',
  'obligation_not_disputed',
  'not_obligation_debtor',
  'not_obligation_creditor',
  'dispute_reason_not_allowed',
  'resolution_not_allowed',
  'no_penalty_to_waive',
  'waiver_already_proposed',
  'no_waiver_to_answer',
  'cannot_answer_own_waiver',
  // Result disputes (ADR 0041)
  'dispute_not_open',
  'dispute_already_decided',
  'result_under_review',
  'appeal_window_closed',
  'appeal_not_allowed',
  'decision_reason_not_allowed',
  // Phone verification (ADR 0041)
  'phone_verification_required',
  // Sports and formats (ADR 0052)
  'sport_not_supported',
  'format_not_supported',
  'pitch_type_mismatch',
  'positions_not_supported',
  'format_not_acceptable',
])
export type MatchProblemCode = z.infer<typeof MatchProblemCode>

// ---------------------------------------------------------------------------
// Inputs

const Latitude = z.number().min(-90).max(90)
const Longitude = z.number().min(-180).max(180)
export const GeoPoint = z.object({ lat: Latitude, lng: Longitude })
export type GeoPoint = z.infer<typeof GeoPoint>

type FormatFields = {
  format: GameFormat
  capacity?: number | null
  slotsFilled: number
  waitlist: boolean
  neededPositions: readonly FieldPosition[]
  pricePerPerson?: number | null
  feeSplit: FeeSplitRule
  depositAmount: number
}

/**
 * Format rules that do not depend on the sport (ADR 0052). A team match has no places to
 * count and no per-person price; the other formats count places, are paid per person to
 * the host (feeSplit host_pays) and carry no club deposit, since no club accepts them.
 */
export function formatIssues(v: FormatFields): { message: string; path: string[] }[] {
  const out: { message: string; path: string[] }[] = []
  if (v.format === 'team_match') {
    if (v.capacity != null)
      out.push({ message: 'A team match has no capacity', path: ['capacity'] })
    if (v.slotsFilled !== 0 || v.waitlist)
      out.push({ message: 'A team match counts no places', path: ['slotsFilled'] })
    if (v.pricePerPerson != null)
      out.push({ message: 'A team match has no per-person price', path: ['pricePerPerson'] })
  } else {
    const fixed =
      v.format === 'singles' || v.format === 'doubles' ? FIXED_SIDES_CAPACITY[v.format] : null
    if (v.capacity == null)
      out.push({ message: 'capacity is required for this format', path: ['capacity'] })
    else if (fixed !== null && v.capacity !== fixed)
      out.push({ message: `capacity must be ${fixed} for ${v.format}`, path: ['capacity'] })
    else if (v.slotsFilled > v.capacity)
      out.push({ message: 'slotsFilled exceeds capacity', path: ['slotsFilled'] })
    if (v.depositAmount !== 0)
      out.push({ message: 'Only a team match takes a deposit', path: ['depositAmount'] })
    if (v.feeSplit !== 'host_pays')
      out.push({
        message: 'Players pay the host per person: feeSplit host_pays',
        path: ['feeSplit'],
      })
  }
  if (v.format !== 'fill_in' && v.neededPositions.length > 0)
    out.push({ message: 'Only a fill-in post names positions', path: ['neededPositions'] })
  if (
    v.format === 'fill_in' &&
    v.capacity != null &&
    v.neededPositions.length > v.capacity - Math.min(v.slotsFilled, v.capacity)
  )
    out.push({ message: 'More positions than open places', path: ['neededPositions'] })
  return out
}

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
    /** A row of the `sports` table; existing clients that send none post football. */
    sport: SportId.default('football'),
    format: GameFormat.default('team_match'),
    /** Required for sports with pitch sizes (football, futsal), absent for the others. */
    pitchType: MatchPitchType.nullish(),
    levelMin: LevelBand,
    levelMax: LevelBand,
    /** Players wanted in total; null for team_match, 2 singles, 4 doubles. */
    capacity: z.number().int().min(1).max(40).nullish(),
    /** Places already taken (the host's own players included). */
    slotsFilled: z.number().int().min(0).max(40).default(0),
    /** When full, the host keeps a waitlist. */
    waitlist: z.boolean().default(false),
    /** fill_in only: the positions still missing (repeats allowed: two forwards). */
    neededPositions: z.array(FieldPosition).max(11).default([]),
    genderMix: GenderMix.nullish(),
    /** What one player pays the host; formats other than team_match only. */
    pricePerPerson: PositiveMoneyVnd.nullish(),
    amenities: z
      .array(GameAmenity)
      .max(GameAmenity.options.length)
      .default([])
      .refine((a) => new Set(a).size === a.length, 'Amenities must be unique'),
    feeSplit: FeeSplitRule,
    /** Total pitch rental, split by feeSplit. */
    pitchFee: PositiveMoneyVnd.nullish(),
    /** Required for feeSplit `custom` (and only then): fixed shares adding up to pitchFee. */
    customFeeShares: z.object({ host: MoneyVnd, guest: MoneyVnd }).nullish(),
    /**
     * Match hold deposit the guest pays to the host on acceptance; 0 means none. The host's
     * commitment is the Art. 328(2) double refund if it fails to play (ADR 0026).
     */
    depositAmount: MoneyVnd,
    /**
     * Cancelling within this many hours of kick-off is a late cancel (penalty applies).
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
  .refine((v) => (v.feeSplit === 'custom') === (v.customFeeShares != null), {
    message: 'customFeeShares is required for feeSplit custom and only then',
    path: ['customFeeShares'],
  })
  .refine(
    (v) =>
      v.customFeeShares == null ||
      (v.pitchFee != null && v.customFeeShares.host + v.customFeeShares.guest === v.pitchFee),
    { message: 'customFeeShares must add up to pitchFee', path: ['customFeeShares'] },
  )
  .superRefine((v, ctx) => {
    for (const issue of formatIssues(v)) ctx.addIssue({ code: 'custom', ...issue })
  })
export type MatchPostInput = z.input<typeof MatchPostInput>

export const AcceptMatchInput = z.object({ shareToken: z.string().min(16).max(64) })
export type AcceptMatchInput = z.infer<typeof AcceptMatchInput>

export const Score = z.number().int().min(0).max(99)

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

/** Pitch fee per side (integer VND). */
export const FeeShares = z.object({ host: MoneyVnd, guest: MoneyVnd })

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
  sport: SportId,
  format: GameFormat,
  /** Null for sports without pitch sizes. */
  pitchType: MatchPitchType.nullable(),
  levelMin: LevelBand,
  levelMax: LevelBand,
  /** Places: null capacity for a team match (it waits for one team, not for players). */
  capacity: z.number().int().nullable(),
  slotsFilled: z.number().int().nonnegative(),
  waitlist: z.boolean(),
  slotState: SlotState,
  neededPositions: z.array(FieldPosition),
  genderMix: GenderMix.nullable(),
  pricePerPerson: MoneyVnd.nullable(),
  amenities: z.array(GameAmenity),
  /** When the host created the post. */
  postedAt: TimestampOut,
  feeSplit: FeeSplitRule,
  pitchFee: MoneyVnd.nullable(),
  /** Pitch fee per side, known from the post (it never depends on the result); null without a fee. */
  feeShares: FeeShares.nullable(),
  depositAmount: MoneyVnd,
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
  /**
   * auto: confirmed after the confirmation window passed without an answer.
   * operator: an operator decided a disputed result and the appeal window passed (ADR 0041).
   */
  confirmedBy: z.enum(['host', 'guest', 'auto', 'operator']).nullable(),
  disputed: z.boolean(),
})
export type MatchResultView = z.input<typeof MatchResultView>

/** A match as one of its two participant clubs sees it. */
export const MatchView = MatchPostPublic.extend({
  viewerSide: MatchSide,
  guestClubId: Id.nullable(),
  guestClubName: z.string().nullable(),
  acceptedAt: TimestampOut.nullable(),
  depositDueAt: TimestampOut.nullable(),
  /** From this moment a cancellation of a confirmed match carries the penalty. */
  lateCancelFrom: TimestampOut,
  closedAt: TimestampOut.nullable(),
  /** Set on a cancelled match. */
  cancelReason: CancelReason.nullable(),
  deposits: z.array(DepositView),
  result: MatchResultView.nullable(),
  /** Number of the viewer's own players who checked in. */
  myCheckins: z.number().int(),
  /** What one club owes the other after the match ended (ADR 0026). */
  obligations: z.array(SettlementObligationView),
  /** A proposal to waive the penalty, and its answer. */
  waiver: SettlementWaiverView.nullable(),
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
  /**
   * Settlement record (ADR 0026), separate from the no-show rate. `flagged` while
   * at least one obligation of the team is unpaid past its due time (disputed ones
   * excepted); paying late clears the flag and counts in `settledLate`.
   */
  settlement: z.object({
    overdue: z.number().int().nonnegative(),
    flagged: z.boolean(),
    settled: z.number().int().nonnegative(),
    settledLate: z.number().int().nonnegative(),
    /** Obligations unpaid past due now (same number as `overdue`; ADR 0031). */
    unpaidObligationsCount: z.number().int().nonnegative(),
    /** When the oldest of them went overdue; null when none. */
    oldestOverdueAt: TimestampOut.nullable(),
    /** Whole days since then, at the time of the response; null when none. */
    oldestOverdueDays: z.number().int().nonnegative().nullable(),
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
