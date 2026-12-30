import {
  ConductReason,
  ConductStatus,
  PLAYER_ATTRIBUTES,
  PlayerPosition,
  PreferredFoot,
  RosterAttendance,
  RosterConfirmedBy,
  RosterDisputeReason,
  RosterStatus,
} from '@scm/contract'
import { sql, type SQL } from 'drizzle-orm'
import {
  boolean,
  check,
  doublePrecision,
  foreignKey,
  index,
  integer,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'
import { clubs, users } from './schema'
import { matchPosts } from './schema-matches'
import { uuidv7 } from './uuidv7'

/*
 * Player card (ADR 0039). Four kinds of rows, each with its own access rule (drizzle RLS
 * migration):
 *
 *   user-owned      player_profiles, player_consent_events (append-only): the user only; a
 *                   public card is readable through its share slug (app.card_slug).
 *   shared match    match_rosters, match_roster_entries, player_conduct_reports: the two
 *                   clubs of the match (ADR 0021), composite FK to the match.
 *   rater-owned     player_ratings: the rater only. Nobody else reads raw ratings.
 *   projections     player_reputations, player_skill_ratings, player_attribute_stats,
 *                   player_rating_residuals, player_skill_matches, player_stats_queue:
 *                   written by scm_player_stats only; the owner reads their own rows, a card
 *                   reader only the public ones.
 *
 * Kinds are text + CHECK, keys UUIDv7, times timestamptz (UTC).
 */

const id = () =>
  uuid('id')
    .primaryKey()
    .$defaultFn(() => uuidv7())
const tstz = (name: string) => timestamp(name, { withTimezone: true })
const createdAt = () => tstz('created_at').notNull().defaultNow()
const updatedAt = () =>
  tstz('updated_at')
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date())

/** A zod enum's options as the non-empty tuple drizzle's `enum` option wants. */
const tuple = <T extends string>(values: readonly T[]) => values as unknown as readonly [T, ...T[]]

const quoted = (values: readonly string[]) => values.map((v) => `'${v}'`).join(', ')
/** `col in (...)`; wrapped in coalesce so that NULL fails unless `nullable` (three-valued logic). */
function inList(column: string, values: readonly string[], nullable = false): SQL {
  return nullable
    ? sql.raw(`${column} is null or ${column} in (${quoted(values)})`)
    : sql.raw(`coalesce(${column} in (${quoted(values)}), false)`)
}

export const CONSENT_PURPOSES = ['player_card'] as const
export const ROSTER_SIDES = ['host', 'guest'] as const
export const RATING_RELATIONS = ['opponent', 'teammate'] as const
export const STATS_QUEUE_KINDS = ['player', 'match', 'ratings'] as const

export const playerProfiles = pgTable(
  'player_profiles',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    displayName: text('display_name').notNull(),
    /** A copy of football's row in player_sport_positions (ADR 0070), written with it. */
    positions: text('positions').array().notNull(),
    preferredFoot: text('preferred_foot', { enum: tuple(PreferredFoot.options) }),
    homeProvince: text('home_province'),
    visibility: text('visibility', { enum: ['private', 'public'] })
      .notNull()
      .default('private'),
    shareSlug: text('share_slug').unique(),
    termsVersion: text('terms_version').notNull(),
    consentedAt: tstz('consented_at').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('player_profiles_display_name_ck', sql`char_length(${t.displayName}) between 2 and 40`),
    check(
      'player_profiles_positions_ck',
      sql.raw(
        `cardinality(positions) between 0 and 4 and positions <@ array[${quoted(PlayerPosition.options)}]::text[]`,
      ),
    ),
    check('player_profiles_foot_ck', inList('preferred_foot', PreferredFoot.options, true)),
    check(
      'player_profiles_province_ck',
      sql`${t.homeProvince} is null or ${t.homeProvince} ~ '^[a-z0-9][a-z0-9-]{0,63}$'`,
    ),
    check('player_profiles_visibility_ck', inList('visibility', ['private', 'public'])),
    check(
      'player_profiles_slug_ck',
      sql`${t.shareSlug} is null or ${t.shareSlug} ~ '^[a-z2-7]{13}$'`,
    ),
    check(
      'player_profiles_public_slug_ck',
      sql`${t.visibility} = 'private' or ${t.shareSlug} is not null`,
    ),
  ],
)

/**
 * Display name and "has a card" of every card holder, readable by clubmates and by the clubs
 * of matches the player was rostered in (RLS). Roster and rating screens need these two facts
 * about other people; nothing else of the profile is readable by anyone but its owner.
 */
export const playerDirectory = pgTable(
  'player_directory',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    displayName: text('display_name').notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('player_directory_display_name_ck', sql`char_length(${t.displayName}) between 2 and 40`),
  ],
)

/** Proof of consent (Decree 13): every grant and withdrawal. Append-only. */
export const playerConsentEvents = pgTable(
  'player_consent_events',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    purpose: text('purpose', { enum: CONSENT_PURPOSES }).notNull(),
    action: text('action', { enum: ['granted', 'withdrawn'] }).notNull(),
    termsVersion: text('terms_version').notNull(),
    at: tstz('at').notNull(),
  },
  (t) => [
    index('player_consent_events_user_idx').on(t.userId, t.at),
    check('player_consent_events_purpose_ck', inList('purpose', CONSENT_PURPOSES)),
    check('player_consent_events_action_ck', inList('action', ['granted', 'withdrawn'])),
  ],
)

/** Columns every shared match row carries (ADR 0021). */
const shared = () => ({
  matchId: uuid('match_id').notNull(),
  hostClubId: uuid('host_club_id').notNull(),
  guestClubId: uuid('guest_club_id').notNull(),
})

/** One roster per side of a played match: submitted by its captain, confirmed by the other. */
export const matchRosters = pgTable(
  'match_rosters',
  {
    id: id(),
    ...shared(),
    side: text('side', { enum: ROSTER_SIDES }).notNull(),
    clubId: uuid('club_id').notNull(),
    status: text('status', { enum: tuple(RosterStatus.options) })
      .notNull()
      .default('submitted'),
    version: integer('version').notNull().default(1),
    submittedBy: uuid('submitted_by').references(() => users.id, { onDelete: 'set null' }),
    submittedAt: tstz('submitted_at').notNull(),
    disputeReason: text('dispute_reason', { enum: tuple(RosterDisputeReason.options) }),
    disputedAt: tstz('disputed_at'),
    confirmedAt: tstz('confirmed_at'),
    confirmedBy: text('confirmed_by', { enum: tuple(RosterConfirmedBy.options) }),
    confirmedByUser: uuid('confirmed_by_user').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('match_rosters_side_key').on(t.matchId, t.side),
    // Auto-confirmation scan: submitted, undisputed rosters by submission time.
    index('match_rosters_auto_confirm_idx')
      .on(t.submittedAt)
      .where(sql`${t.status} = 'submitted'`),
    foreignKey({
      name: 'match_rosters_match_fk',
      columns: [t.matchId, t.hostClubId, t.guestClubId],
      foreignColumns: [matchPosts.id, matchPosts.clubId, matchPosts.guestClubId],
    }).onDelete('cascade'),
    check('match_rosters_side_ck', inList('side', ROSTER_SIDES)),
    check(
      'match_rosters_club_ck',
      sql`${t.clubId} = case when ${t.side} = 'host' then ${t.hostClubId} else ${t.guestClubId} end`,
    ),
    check('match_rosters_status_ck', inList('status', RosterStatus.options)),
    check('match_rosters_version_ck', sql`${t.version} >= 1`),
    check(
      'match_rosters_dispute_ck',
      sql`(${t.status} = 'disputed') = (${t.disputeReason} is not null and ${t.disputedAt} is not null)`,
    ),
    check(
      'match_rosters_dispute_reason_ck',
      inList('dispute_reason', RosterDisputeReason.options, true),
    ),
    check(
      'match_rosters_confirmed_ck',
      sql`(${t.status} = 'confirmed') = (${t.confirmedAt} is not null and ${t.confirmedBy} is not null)`,
    ),
    check('match_rosters_confirmed_by_ck', inList('confirmed_by', RosterConfirmedBy.options, true)),
  ],
)

/** Who was in a side's squad and whether they played. The person goes away on erasure. */
export const matchRosterEntries = pgTable(
  'match_roster_entries',
  {
    id: id(),
    ...shared(),
    side: text('side', { enum: ROSTER_SIDES }).notNull(),
    clubId: uuid('club_id').notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    /** Snapshot of the card's display name at submission; null without a card or after erasure. */
    displayName: text('display_name'),
    attendance: text('attendance', { enum: tuple(RosterAttendance.options) }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('match_roster_entries_user_key').on(t.matchId, t.userId),
    index('match_roster_entries_user_idx').on(t.userId),
    index('match_roster_entries_match_idx').on(t.matchId, t.side),
    foreignKey({
      name: 'match_roster_entries_match_fk',
      columns: [t.matchId, t.hostClubId, t.guestClubId],
      foreignColumns: [matchPosts.id, matchPosts.clubId, matchPosts.guestClubId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'match_roster_entries_roster_fk',
      columns: [t.matchId, t.side],
      foreignColumns: [matchRosters.matchId, matchRosters.side],
    }).onDelete('cascade'),
    check('match_roster_entries_side_ck', inList('side', ROSTER_SIDES)),
    check(
      'match_roster_entries_club_ck',
      sql`${t.clubId} = case when ${t.side} = 'host' then ${t.hostClubId} else ${t.guestClubId} end`,
    ),
    check('match_roster_entries_attendance_ck', inList('attendance', RosterAttendance.options)),
    check(
      'match_roster_entries_display_name_ck',
      sql`${t.displayName} is null or char_length(${t.displayName}) between 1 and 40`,
    ),
  ],
)

/** A fair-play report against one confirmed participant, by the opposing club. */
export const playerConductReports = pgTable(
  'player_conduct_reports',
  {
    id: id(),
    ...shared(),
    reporterClubId: uuid('reporter_club_id').notNull(),
    reportedClubId: uuid('reported_club_id').notNull(),
    rosterEntryId: uuid('roster_entry_id').notNull(),
    reportedUserId: uuid('reported_user_id').references(() => users.id, { onDelete: 'set null' }),
    reason: text('reason', { enum: tuple(ConductReason.options) }).notNull(),
    status: text('status', { enum: tuple(ConductStatus.options) })
      .notNull()
      .default('open'),
    resolvedBy: text('resolved_by', { enum: ['club', 'operator'] }),
    resolverId: text('resolver_id'),
    filedBy: uuid('filed_by').references(() => users.id, { onDelete: 'set null' }),
    filedAt: tstz('filed_at').notNull(),
    resolvedAt: tstz('resolved_at'),
  },
  (t) => [
    unique('player_conduct_reports_entry_key').on(t.rosterEntryId, t.reporterClubId),
    index('player_conduct_reports_user_idx').on(t.reportedUserId, t.status),
    index('player_conduct_reports_match_idx').on(t.matchId),
    foreignKey({
      name: 'player_conduct_reports_entry_fk',
      columns: [t.rosterEntryId],
      foreignColumns: [matchRosterEntries.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'player_conduct_reports_match_fk',
      columns: [t.matchId, t.hostClubId, t.guestClubId],
      foreignColumns: [matchPosts.id, matchPosts.clubId, matchPosts.guestClubId],
    }).onDelete('cascade'),
    check(
      'player_conduct_reports_parties_ck',
      sql`${t.reporterClubId} <> ${t.reportedClubId}
        and ${t.reporterClubId} in (${t.hostClubId}, ${t.guestClubId})
        and ${t.reportedClubId} in (${t.hostClubId}, ${t.guestClubId})`,
    ),
    check('player_conduct_reports_reason_ck', inList('reason', ConductReason.options)),
    check('player_conduct_reports_status_ck', inList('status', ConductStatus.options)),
    check(
      'player_conduct_reports_resolved_ck',
      sql`(${t.status} = 'open') = (${t.resolvedAt} is null)
        and (${t.resolvedAt} is null) = (${t.resolvedBy} is null)
        and (${t.status} <> 'rejected' or ${t.resolvedBy} = 'operator')`,
    ),
    check(
      'player_conduct_reports_resolved_by_ck',
      inList('resolved_by', ['club', 'operator'], true),
    ),
  ],
)

const score = (name: string) => smallint(name)
const scoreCheck = (column: string) => sql.raw(`${column} is null or ${column} between 1 and 5`)

/** One peer rating per rater, ratee and match; edits within the window replace it. */
export const playerRatings = pgTable(
  'player_ratings',
  {
    id: id(),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matchPosts.id, { onDelete: 'cascade' }),
    raterUserId: uuid('rater_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    raterClubId: uuid('rater_club_id')
      .notNull()
      .references(() => clubs.id, { onDelete: 'cascade' }),
    rateeUserId: uuid('ratee_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    rateeClubId: uuid('ratee_club_id')
      .notNull()
      .references(() => clubs.id, { onDelete: 'cascade' }),
    relation: text('relation', { enum: RATING_RELATIONS }).notNull(),
    pace: score('pace'),
    shooting: score('shooting'),
    passing: score('passing'),
    dribbling: score('dribbling'),
    defending: score('defending'),
    stamina: score('stamina'),
    /** The rater's confirmed matches when they rated (new raters count less). */
    raterPriorMatches: integer('rater_prior_matches').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('player_ratings_key').on(t.matchId, t.raterUserId, t.rateeUserId),
    index('player_ratings_ratee_idx').on(t.rateeUserId),
    index('player_ratings_rater_idx').on(t.raterUserId, t.matchId),
    check('player_ratings_relation_ck', inList('relation', RATING_RELATIONS)),
    check('player_ratings_not_self_ck', sql`${t.raterUserId} <> ${t.rateeUserId}`),
    check(
      'player_ratings_relation_clubs_ck',
      sql`(${t.relation} = 'teammate') = (${t.raterClubId} = ${t.rateeClubId})`,
    ),
    check('player_ratings_pace_ck', scoreCheck('pace')),
    check('player_ratings_shooting_ck', scoreCheck('shooting')),
    check('player_ratings_passing_ck', scoreCheck('passing')),
    check('player_ratings_dribbling_ck', scoreCheck('dribbling')),
    check('player_ratings_defending_ck', scoreCheck('defending')),
    check('player_ratings_stamina_ck', scoreCheck('stamina')),
    check(
      'player_ratings_any_ck',
      sql.raw(`coalesce(${PLAYER_ATTRIBUTES.join(', ')}) is not null`),
    ),
    check('player_ratings_prior_ck', sql`${t.raterPriorMatches} >= 0`),
  ],
)

/** Ratings given by deleted players, folded into anonymous per-ratee aggregates. */
export const playerRatingResiduals = pgTable(
  'player_rating_residuals',
  {
    rateeUserId: uuid('ratee_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    attribute: text('attribute', { enum: PLAYER_ATTRIBUTES }).notNull(),
    weight: doublePrecision('weight').notNull(),
    weightedSum: doublePrecision('weighted_sum').notNull(),
    ratings: integer('ratings').notNull(),
    raters: integer('raters').notNull(),
    /** Opposing rater clubs (for the distinct-teams rule). */
    raterClubIds: uuid('rater_club_ids').array().notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'player_rating_residuals_pk', columns: [t.rateeUserId, t.attribute] }),
    check('player_rating_residuals_attribute_ck', inList('attribute', PLAYER_ATTRIBUTES)),
    check(
      'player_rating_residuals_values_ck',
      sql`${t.weight} >= 0 and ${t.raters} between 0 and ${t.ratings} and ${t.weightedSum} between ${t.weight} and 5 * ${t.weight}`,
    ),
  ],
)

/** Layer 1 projection (ADR 0039 section 2), rebuilt from confirmed rosters. */
export const playerReputations = pgTable(
  'player_reputations',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    matchesPlayed: integer('matches_played').notNull().default(0),
    noShows: integer('no_shows').notNull().default(0),
    lateCancels: integer('late_cancels').notNull().default(0),
    fairPlayUpheld: integer('fair_play_upheld').notNull().default(0),
    showUpStreak: integer('show_up_streak').notNull().default(0),
    bestShowUpStreak: integer('best_show_up_streak').notNull().default(0),
    punctualStreak: integer('punctual_streak').notNull().default(0),
    bestPunctualStreak: integer('best_punctual_streak').notNull().default(0),
    memberSince: tstz('member_since').notNull(),
    lastMatchAt: tstz('last_match_at'),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      'player_reputations_counts_ck',
      sql`${t.matchesPlayed} >= 0 and ${t.noShows} >= 0 and ${t.lateCancels} >= 0 and ${t.fairPlayUpheld} >= 0`,
    ),
    check(
      'player_reputations_streaks_ck',
      sql`${t.showUpStreak} between 0 and ${t.bestShowUpStreak}
        and ${t.punctualStreak} between 0 and ${t.bestPunctualStreak}
        and ${t.bestShowUpStreak} <= ${t.matchesPlayed}
        and ${t.bestPunctualStreak} <= ${t.matchesPlayed}`,
    ),
  ],
)

/** Layer 2 projection: Weng-Lin skill per player and the province percentile. */
export const playerSkillRatings = pgTable(
  'player_skill_ratings',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    mu: doublePrecision('mu').notNull(),
    sigma: doublePrecision('sigma').notNull(),
    ratedMatches: integer('rated_matches').notNull().default(0),
    lastRatedAt: tstz('last_rated_at'),
    provincePercentile: real('province_percentile'),
    /** Whether the band appears on the public card (strength rule, computed by the job). */
    bandPublic: boolean('band_public').notNull().default(false),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('player_skill_ratings_sigma_ck', sql`${t.sigma} > 0`),
    check('player_skill_ratings_rated_ck', sql`${t.ratedMatches} >= 0`),
    check(
      'player_skill_ratings_percentile_ck',
      sql`${t.provincePercentile} is null or ${t.provincePercentile} between 0 and 1`,
    ),
    check(
      'player_skill_ratings_band_public_ck',
      sql`not ${t.bandPublic} or ${t.provincePercentile} is not null`,
    ),
  ],
)

/** The order in which matches updated skills (append-only; a rebuild replays it). */
export const playerSkillMatches = pgTable('player_skill_matches', {
  matchId: uuid('match_id')
    .primaryKey()
    .references(() => matchPosts.id, { onDelete: 'cascade' }),
  seq: uuid('seq')
    .notNull()
    .unique()
    .$defaultFn(() => uuidv7()),
  appliedAt: tstz('applied_at').notNull(),
})

/** Layer 3 projection: aggregated peer ratings per player and attribute. */
export const playerAttributeStats = pgTable(
  'player_attribute_stats',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    attribute: text('attribute', { enum: PLAYER_ATTRIBUTES }).notNull(),
    mean: doublePrecision('mean').notNull(),
    weight: doublePrecision('weight').notNull(),
    ratings: integer('ratings').notNull(),
    raters: integer('raters').notNull(),
    teams: integer('teams').notNull(),
    established: boolean('established').notNull(),
    publicStrength: boolean('public_strength').notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'player_attribute_stats_pk', columns: [t.userId, t.attribute] }),
    check('player_attribute_stats_attribute_ck', inList('attribute', PLAYER_ATTRIBUTES)),
    check(
      'player_attribute_stats_values_ck',
      sql`${t.mean} between 1 and 5 and ${t.weight} >= 0 and ${t.raters} between 0 and ${t.ratings} and ${t.teams} between 0 and ${t.ratings}`,
    ),
    check('player_attribute_stats_flags_ck', sql`not ${t.publicStrength} or ${t.established}`),
  ],
)

/** Work for the stats job: players to recompute, matches to apply, ratings to re-aggregate. */
export const playerStatsQueue = pgTable(
  'player_stats_queue',
  {
    id: id(),
    kind: text('kind', { enum: STATS_QUEUE_KINDS }).notNull(),
    subjectId: uuid('subject_id').notNull(),
    enqueuedAt: tstz('enqueued_at').notNull().defaultNow(),
  },
  (t) => [
    unique('player_stats_queue_subject_key').on(t.kind, t.subjectId),
    check('player_stats_queue_kind_ck', inList('kind', STATS_QUEUE_KINDS)),
  ],
)

/** Shared match rows of this domain (RLS: host or guest club, ADR 0021). */
export const PLAYER_CARD_SHARED_TABLES = [
  'match_rosters',
  'match_roster_entries',
  'player_conduct_reports',
] as const

/** Every table of this domain. */
export const PLAYER_CARD_TABLES = [
  'player_profiles',
  'player_directory',
  'player_consent_events',
  ...PLAYER_CARD_SHARED_TABLES,
  'player_ratings',
  'player_rating_residuals',
  'player_reputations',
  'player_skill_ratings',
  'player_skill_matches',
  'player_attribute_stats',
  'player_stats_queue',
] as const
