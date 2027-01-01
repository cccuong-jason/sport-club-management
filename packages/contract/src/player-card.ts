import { z } from 'zod'
import { Id } from './common'
import { DeviceLocale, DevicePlatform } from './devices'
import {
  CardFace,
  PhotoReportReason,
  PhotoPosition,
  CardColour,
  CardDesign,
} from './player-card-look'
import { PlayerPreferencesView } from './player-preferences'
import { CardSport, PlayerSportExport } from './player-sports'
import { SkillId, SportStrengths, StrengthSource } from './player-strengths'

/*
 * Player card (ADR 0039): a minimal player profile, rosters that prove who took part in a
 * match, verified reputation, a level from results and peer skill ratings. Reputation comes
 * first; skill is shown only where it is a strength; the full numbers are the player's own.
 */

const IsoInstant = z.iso.datetime({ offset: true })

/**
 * Province-level area ids (the 34 units after Resolution 202/2025/QH15), the same ids as the
 * crawler's `config/areas.json` (a core test keeps the two in step).
 */
export const PROVINCE_IDS = [
  'ha-noi',
  'hue',
  'lai-chau',
  'dien-bien',
  'son-la',
  'lang-son',
  'quang-ninh',
  'thanh-hoa',
  'nghe-an',
  'ha-tinh',
  'cao-bang',
  'tuyen-quang',
  'lao-cai',
  'thai-nguyen',
  'phu-tho',
  'bac-ninh',
  'hung-yen',
  'hai-phong',
  'ninh-binh',
  'quang-tri',
  'da-nang',
  'quang-ngai',
  'gia-lai',
  'khanh-hoa',
  'lam-dong',
  'dak-lak',
  'ho-chi-minh-city',
  'dong-nai',
  'tay-ninh',
  'can-tho',
  'vinh-long',
  'dong-thap',
  'ca-mau',
  'an-giang',
] as const
export const ProvinceId = z.enum(PROVINCE_IDS)
export type ProvinceId = z.infer<typeof ProvinceId>

export const PlayerPosition = z.enum(['GK', 'DEF', 'MID', 'FWD'])
export type PlayerPosition = z.infer<typeof PlayerPosition>

export const PreferredFoot = z.enum(['left', 'right', 'both'])
export type PreferredFoot = z.infer<typeof PreferredFoot>

export const CardVisibility = z.enum(['private', 'public'])
export type CardVisibility = z.infer<typeof CardVisibility>

/** The six peer-rated attributes, in display order. */
export const PLAYER_ATTRIBUTES = [
  'pace',
  'shooting',
  'passing',
  'dribbling',
  'defending',
  'stamina',
] as const
export const PlayerAttribute = z.enum(PLAYER_ATTRIBUTES)
export type PlayerAttribute = z.infer<typeof PlayerAttribute>

export const RosterAttendance = z.enum(['played', 'no_show', 'late_cancel'])
export type RosterAttendance = z.infer<typeof RosterAttendance>

export const RosterStatus = z.enum(['submitted', 'disputed', 'confirmed'])
export type RosterStatus = z.infer<typeof RosterStatus>

export const RosterDisputeReason = z.enum([
  'player_not_present',
  'player_missing',
  'wrong_attendance',
  'other',
])
export type RosterDisputeReason = z.infer<typeof RosterDisputeReason>

export const RosterConfirmedBy = z.enum(['opponent', 'auto'])
export type RosterConfirmedBy = z.infer<typeof RosterConfirmedBy>

export const ConductReason = z.enum([
  'violent_conduct',
  'abusive_language',
  'unsporting_behaviour',
  'cheating',
])
export type ConductReason = z.infer<typeof ConductReason>

export const ConductStatus = z.enum(['open', 'upheld', 'rejected'])
export type ConductStatus = z.infer<typeof ConductStatus>

export const ConductResolution = z.enum(['upheld', 'rejected'])
export type ConductResolution = z.infer<typeof ConductResolution>

/** Specific problem codes of the player card; the HTTP status comes from the generic class. */
export const PlayerCardProblemCode = z.enum([
  'profile_required',
  'consent_required',
  'player_not_rateable',
  'match_not_played',
  'roster_window_closed',
  'roster_already_confirmed',
  'roster_not_submitted',
  'roster_not_disputable',
  'roster_version_changed',
  'roster_too_small',
  'roster_too_large',
  'roster_player_not_member',
  'roster_player_duplicate',
  'roster_player_on_other_side',
  /** The 1 to 5 ratings are football's and futsal's; other sports have strengths (ADR 0076). */
  'roster_not_supported',
  'rosters_not_confirmed',
  'not_a_confirmed_participant',
  'rating_window_closed',
  'rating_cap_reached',
  'cannot_rate_self',
  'report_window_closed',
  'already_reported',
  'report_not_open',
  'cannot_report_own_player',
  'not_reported_club',
  'skill_not_of_sport',
  'design_not_earned',
])
export type PlayerCardProblemCode = z.infer<typeof PlayerCardProblemCode>

/** Version of the card terms (consent text keys `PlayerCard.consent.*`). */
export const PLAYER_CARD_TERMS_VERSION = '2026-12-31'

// ---------------------------------------------------------------------------
// Inputs

const DisplayName = z
  .string()
  .trim()
  .min(2)
  .max(40)
  .refine(
    (s) =>
      ![...s].some((ch) => {
        const c = ch.codePointAt(0)!
        return c < 32 || c === 127 || ch === '<' || ch === '>'
      }),
    'No control characters or angle brackets',
  )

export const PlayerProfileInput = z
  .object({
    displayName: DisplayName,
    positions: z
      .array(PlayerPosition)
      .min(1)
      .max(4)
      .refine((p) => new Set(p).size === p.length, 'Positions must be distinct')
      /** Left out: what is saved for football stays, and a new card has none (ADR 0070). */
      .optional(),
    preferredFoot: PreferredFoot.nullable().default(null),
    homeProvince: ProvinceId.nullable().default(null),
    /** The terms version the player accepted; required, must be the current one. */
    acceptedTermsVersion: z.string().min(1).max(40),
  })
  .strict()
export type PlayerProfileInput = z.input<typeof PlayerProfileInput>

export const CardVisibilityInput = z
  .object({
    visibility: CardVisibility,
    /** Publish under a new slug (the old link stops working). */
    rotateSlug: z.boolean().default(false),
  })
  .strict()
export type CardVisibilityInput = z.input<typeof CardVisibilityInput>

export const RosterEntryInput = z.object({ userId: Id, attendance: RosterAttendance }).strict()
export const RosterInput = z.object({ entries: z.array(RosterEntryInput).min(1).max(40) }).strict()
export type RosterInput = z.input<typeof RosterInput>

export const RosterAnswerInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('confirm'), version: z.number().int().min(1) }).strict(),
  z
    .object({
      action: z.literal('dispute'),
      version: z.number().int().min(1),
      reason: RosterDisputeReason,
    })
    .strict(),
])
export type RosterAnswerInput = z.input<typeof RosterAnswerInput>

const Score = z.number().int().min(1).max(5)
export const PlayerRatingInput = z
  .object({
    pace: Score.optional(),
    shooting: Score.optional(),
    passing: Score.optional(),
    dribbling: Score.optional(),
    defending: Score.optional(),
    stamina: Score.optional(),
  })
  .strict()
  .refine((r) => PLAYER_ATTRIBUTES.some((a) => r[a] !== undefined), 'Rate at least one attribute')
export type PlayerRatingInput = z.input<typeof PlayerRatingInput>

export const ConductReportInput = z.object({ entryId: Id, reason: ConductReason }).strict()
export type ConductReportInput = z.input<typeof ConductReportInput>

export const ConductResolutionInput = z.object({ decision: ConductResolution }).strict()
export type ConductResolutionInput = z.input<typeof ConductResolutionInput>

// ---------------------------------------------------------------------------
// Outputs

export const PlayerProfileView = z.object({
  displayName: z.string(),
  positions: z.array(PlayerPosition),
  preferredFoot: PreferredFoot.nullable(),
  homeProvince: ProvinceId.nullable(),
  visibility: CardVisibility,
  /** Null while the card has never been public. */
  shareSlug: z.string().nullable(),
  acceptedTermsVersion: z.string(),
  consentedAt: IsoInstant,
  createdAt: IsoInstant,
})
export type PlayerProfileView = z.infer<typeof PlayerProfileView>

export const BadgeView = z.object({
  /** Message key under PlayerCard.badges. */
  id: z.string(),
})

export const ReputationView = z.object({
  matchesPlayed: z.number().int().nonnegative(),
  noShows: z.number().int().nonnegative(),
  lateCancels: z.number().int().nonnegative(),
  /** played / (played + no-shows + late cancels); null without any commitment. */
  showUpRate: z.number().min(0).max(1).nullable(),
  lowSample: z.boolean(),
  fairPlayReportsUpheld: z.number().int().nonnegative(),
  memberSince: IsoInstant,
  showUpStreak: z.number().int().nonnegative(),
  bestShowUpStreak: z.number().int().nonnegative(),
  punctualStreak: z.number().int().nonnegative(),
  bestPunctualStreak: z.number().int().nonnegative(),
  badges: z.array(BadgeView),
})
export type ReputationView = z.infer<typeof ReputationView>

const PlayerLevelBand = z.number().int().min(1).max(5)

export const OwnLevelView = z.object({
  band: PlayerLevelBand,
  provisional: z.boolean(),
  mu: z.number(),
  sigma: z.number(),
  ratedMatches: z.number().int().nonnegative(),
  /** Share of active, established players of the home province below this player. */
  provincePercentile: z.number().min(0).max(1).nullable(),
  /** Whether the band appears on the public card. */
  public: z.boolean(),
})

export const OwnAttributeView = z.object({
  attribute: PlayerAttribute,
  /** Shrunk mean, 1..5; null while there are too few ratings to show it without revealing a rater. */
  value: z.number().min(1).max(5).nullable(),
  ratings: z.number().int().nonnegative(),
  teams: z.number().int().nonnegative(),
  established: z.boolean(),
  /** Shown on the public card. */
  public: z.boolean(),
})

/** Everything the player sees about themselves. */
export const OwnPlayerCard = z.object({
  profile: PlayerProfileView,
  reputation: ReputationView,
  level: OwnLevelView.nullable(),
  attributes: z.array(OwnAttributeView),
})
export type OwnPlayerCard = z.infer<typeof OwnPlayerCard>

export const PublicStrength = z.object({
  attribute: PlayerAttribute,
  value: z.number().min(1).max(5),
  /** Evidence line: "from N ratings by M teams". */
  ratings: z.number().int().positive(),
  teams: z.number().int().positive(),
})

/** Open Graph fields; text is rendered by the client from message keys (ADR 0013). */
export const OpenGraphMeta = z.object({
  type: z.literal('profile'),
  /** Path of the card page, relative to the web origin. */
  path: z.string(),
  titleKey: z.string(),
  descriptionKey: z.string(),
  params: z.record(z.string(), z.union([z.string(), z.number()])),
  /** Null until a card image renderer exists. */
  imageUrl: z.url().nullable(),
  imageWidth: z.number().int().positive(),
  imageHeight: z.number().int().positive(),
})

export const PublicPlayerCard = z.object({
  slug: z.string(),
  displayName: z.string(),
  positions: z.array(PlayerPosition),
  preferredFoot: PreferredFoot.nullable(),
  homeProvince: ProvinceId.nullable(),
  /** Reputation first: always present. */
  reputation: ReputationView,
  /** Present only when the level is a strength (ADR 0039). */
  level: z.object({ band: PlayerLevelBand }).nullable(),
  /** At most three, strongest first; never weak attributes, never raw ratings. */
  strengths: z.array(PublicStrength).max(3),
  /** Design, colour, picture and the numbers of each sport (ADR 0076). */
  face: CardFace,
  og: OpenGraphMeta,
  generatedAt: IsoInstant,
})
export type PublicPlayerCard = z.infer<typeof PublicPlayerCard>

export const RosterEntryView = z.object({
  id: Id,
  /** Own side only; null for the other side and for erased players. */
  userId: Id.nullable(),
  displayName: z.string().nullable(),
  attendance: RosterAttendance,
  hasCard: z.boolean(),
})

export const RosterView = z.object({
  side: z.enum(['host', 'guest']),
  ours: z.boolean(),
  status: RosterStatus,
  version: z.number().int().min(1),
  submittedAt: IsoInstant,
  disputeReason: RosterDisputeReason.nullable(),
  confirmedAt: IsoInstant.nullable(),
  confirmedBy: RosterConfirmedBy.nullable(),
  /** When an undisputed roster confirms itself. */
  autoConfirmAt: IsoInstant.nullable(),
  entries: z.array(RosterEntryView),
})

export const MatchRostersView = z.object({
  matchId: Id,
  rosters: z.array(RosterView).max(2),
  /** When the second roster was confirmed; ratings are open for 72 h from then. */
  confirmedAt: IsoInstant.nullable(),
  ratingClosesAt: IsoInstant.nullable(),
})
export type MatchRostersView = z.infer<typeof MatchRostersView>

export const GivenRatingView = z.object({
  entryId: Id,
  relation: z.enum(['opponent', 'teammate']),
  pace: z.number().int().nullable(),
  shooting: z.number().int().nullable(),
  passing: z.number().int().nullable(),
  dribbling: z.number().int().nullable(),
  defending: z.number().int().nullable(),
  stamina: z.number().int().nullable(),
  updatedAt: IsoInstant,
})
export type GivenRatingView = z.infer<typeof GivenRatingView>

export const RateablePlayer = z.object({
  entryId: Id,
  displayName: z.string().nullable(),
  relation: z.enum(['opponent', 'teammate']),
})

export const MatchRatingsView = z.object({
  matchId: Id,
  open: z.boolean(),
  closesAt: IsoInstant.nullable(),
  opponentsLeft: z.number().int().nonnegative(),
  teammatesLeft: z.number().int().nonnegative(),
  rateable: z.array(RateablePlayer),
  given: z.array(GivenRatingView),
})
export type MatchRatingsView = z.infer<typeof MatchRatingsView>

export const ConductReportView = z.object({
  id: Id,
  matchId: Id,
  entryId: Id.nullable(),
  displayName: z.string().nullable(),
  reason: ConductReason,
  status: ConductStatus,
  byUs: z.boolean(),
  resolvedBy: z.enum(['club', 'operator']).nullable(),
  filedAt: IsoInstant,
  resolvedAt: IsoInstant.nullable(),
})
export type ConductReportView = z.infer<typeof ConductReportView>
export const ConductReportList = z.object({ items: z.array(ConductReportView) })

/** Everything held about the player in the card domain (data subject access). */
export const PlayerDataExport = z.object({
  exportedAt: IsoInstant,
  profile: PlayerProfileView,
  consents: z.array(
    z.object({
      purpose: z.string(),
      action: z.enum(['granted', 'withdrawn']),
      termsVersion: z.string(),
      at: IsoInstant,
    }),
  ),
  card: OwnPlayerCard,
  matches: z.array(
    z.object({
      matchId: Id,
      startsAt: IsoInstant,
      side: z.enum(['host', 'guest']),
      attendance: RosterAttendance,
      rosterStatus: RosterStatus,
    }),
  ),
  ratingsGiven: z.array(
    GivenRatingView.omit({ entryId: true }).extend({
      matchId: Id,
      rateeDisplayName: z.string().nullable(),
    }),
  ),
  /** Ratings received are only exported as aggregates, so raters stay anonymous. */
  ratingsReceived: z.array(OwnAttributeView),
  conductReportsUpheld: z.number().int().nonnegative(),
  /** What they said suits them (ADR 0064); null when they never said. */
  preferences: PlayerPreferencesView.nullable(),
  /** Position and match record of each sport (ADR 0070). */
  sports: z.array(PlayerSportExport),
  /** Whom they chose for what (ADR 0076). */
  strengthsGiven: z.array(
    z.object({
      source: StrengthSource,
      id: Id,
      sport: CardSport,
      displayName: z.string().nullable(),
      skills: z.array(SkillId),
      updatedAt: IsoInstant,
    }),
  ),
  /** What others chose for them, only as the numbers the card shows: raters stay anonymous. */
  strengthsReceived: z.array(SportStrengths),
  look: z.object({
    design: CardDesign,
    colour: CardColour.nullable(),
    designsEarned: z.array(CardDesign),
    /** The picture itself, WebP as base64. */
    photo: z
      .object({ data: z.string().nullable(), cutout: z.boolean(), position: PhotoPosition })
      .nullable(),
    /** Reports about the picture, without who made them. */
    photoReports: z.array(z.object({ reason: PhotoReportReason, reportedAt: IsoInstant })),
  }),
  /** Phones registered for push (ADR 0082), without their tokens. */
  devices: z.array(
    z.object({
      platform: DevicePlatform,
      locale: DeviceLocale,
      createdAt: IsoInstant,
      lastSeenAt: IsoInstant,
    }),
  ),
})
export type PlayerDataExport = z.infer<typeof PlayerDataExport>
