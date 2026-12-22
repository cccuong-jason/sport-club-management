import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  doublePrecision,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'
import {
  GAME_AMENITIES,
  GAME_FORMATS,
  GENDER_MIXES,
  MATCH_ATTENDANCE_STATES,
  MATCH_POST_FORMATS,
  ORGANISER_NOTE_MAX,
} from '@scm/contract'
import { uuidv7 } from '../matches/domain/uuidv7'
import { clubs, users } from './schema'
import { venues } from './venue-schema'

/*
 * Matches between two clubs (Phase 2). Tenancy (ADR 0021, drizzle/0010_matches_rls.sql):
 *
 * - match_posts: owned by the host club (club_id). Readable by the guest once
 *   it accepted (guest_club_id), and, while open, by anyone when public or by
 *   whoever presents its share token (app.share_token).
 * - Shared match rows (participants, deposits, results, fair-play ratings)
 *   carry host_club_id and guest_club_id, reference their match through
 *   (match_id, host_club_id, guest_club_id), and are visible to those two clubs
 *   only.
 * - payment_accounts, bank_transactions, checkins: ordinary tenant rows (club_id).
 * - match_attendance, match_attendance_log: tenant rows of a match (ADR 0056). The other club
 *   gets counts only, through the scm_match_counts role.
 * - match_organiser_notes: shared to read, written by the host club only (ADR 0056).
 * - team_reputations: public read; written only for the acting club itself or
 *   a club it has a match with.
 */

const id = () => uuid('id').primaryKey().defaultRandom()
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date())
const vnd = (name: string) => bigint(name, { mode: 'number' })
const ts = (name: string) => timestamp(name, { withTimezone: true })

export const matchStatusEnum = pgEnum('match_status', [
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
  'voided',
])
export const matchVisibilityEnum = pgEnum('match_visibility', ['public', 'unlisted'])
export const pitchTypeEnum = pgEnum('pitch_type', [
  'five_a_side',
  'seven_a_side',
  'eleven_a_side',
  'futsal',
])
/**
 * Pitch fee split rules (text + CHECK, ADR 0031). Never result-based: `loser_pays`
 * was removed and its rows became `split_even` (migration 0023).
 */
export const FEE_SPLIT_RULES = ['split_even', 'host_pays', 'guest_pays', 'custom'] as const
export const matchSideEnum = pgEnum('match_side', ['host', 'guest'])
export const depositStatusEnum = pgEnum('deposit_status', [
  'pending',
  'paid',
  'refunded',
  'forfeited',
  'waived',
])
export const matchOutcomeEnum = pgEnum('match_outcome', ['played', 'no_show_host', 'no_show_guest'])
export const resultConfirmedByEnum = pgEnum('result_confirmed_by', [
  'host',
  'guest',
  'auto',
  'operator',
])
export const bankTxDirectionEnum = pgEnum('bank_tx_direction', ['in', 'out'])
export const bankTxMatchStatusEnum = pgEnum('bank_tx_match_status', [
  'matched',
  'unmatched',
  'ignored',
])

/**
 * Sports a game post can be for (ADR 0052). Reference data, not code: a new sport is a row
 * (seeded by a migration) with the formats it allows and the pitch sizes a post must name
 * (empty when it has none). Global and read-only for the app.
 */
export const sports = pgTable(
  'sports',
  {
    id: text('id').primaryKey(),
    sortOrder: smallint('sort_order').notNull(),
    formats: text('formats').array().notNull(),
    pitchTypes: text('pitch_types')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    active: boolean('active').notNull().default(true),
  },
  (t) => [
    check('sports_id_ck', sql`${t.id} ~ '^[a-z][a-z0-9_]{1,31}$'`),
    check(
      'sports_formats_ck',
      sql.raw(
        `cardinality(formats) > 0 and formats <@ array[${GAME_FORMATS.map((f) => `'${f}'`).join(', ')}]::text[]`,
      ),
    ),
    check(
      'sports_pitch_types_ck',
      sql`${t.pitchTypes} <@ array['five_a_side', 'seven_a_side', 'eleven_a_side', 'futsal']::text[]`,
    ),
  ],
)

const list = (values: readonly string[]) => values.map((v) => `'${v}'`).join(', ')

/** Receiving account of a club: deposits owed to it are paid here directly. */
export const paymentAccounts = pgTable('payment_accounts', {
  id: id(),
  clubId: uuid('club_id')
    .notNull()
    .unique()
    .references(() => clubs.id, { onDelete: 'cascade' }),
  bankBin: text('bank_bin').notNull(),
  accountNumber: text('account_number').notNull(),
  accountName: text('account_name').notNull(),
  /** sha256 of the SePay webhook API key; the key itself is never stored. */
  sepayKeyHash: text('sepay_key_hash'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const matchPosts = pgTable(
  'match_posts',
  {
    id: id(),
    /** The host club. */
    clubId: uuid('club_id')
      .notNull()
      .references(() => clubs.id, { onDelete: 'cascade' }),
    hostClubName: text('host_club_name').notNull(),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    status: matchStatusEnum('status').notNull().default('draft'),
    visibility: matchVisibilityEnum('visibility').notNull().default('unlisted'),
    shareToken: text('share_token').notNull().unique(),
    /** Venue directory id (venue truth, ADR 0014), when the pitch is a known venue. */
    venueId: uuid('venue_id').references(() => venues.id, { onDelete: 'set null' }),
    venueName: text('venue_name').notNull(),
    venueAddress: text('venue_address'),
    venueLat: doublePrecision('venue_lat'),
    venueLng: doublePrecision('venue_lng'),
    startsAt: ts('starts_at').notNull(),
    endsAt: ts('ends_at').notNull(),
    /** A row of `sports` (ADR 0052); posts made before sports existed are football. */
    sport: text('sport')
      .notNull()
      .default('football')
      .references(() => sports.id),
    format: text('format', { enum: MATCH_POST_FORMATS }).notNull().default('team_match'),
    /** Pitch size; null for sports without one (the sport row says which). */
    pitchType: pitchTypeEnum('pitch_type'),
    levelMin: smallint('level_min').notNull(),
    levelMax: smallint('level_max').notNull(),
    /** Who the teams are, declared by the host. */
    genderMix: text('gender_mix', { enum: GENDER_MIXES }),
    /** What the game comes with, declared by the host for this game (not venue facts). */
    amenities: text('amenities', { enum: GAME_AMENITIES })
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    feeSplit: text('fee_split', { enum: FEE_SPLIT_RULES }).notNull(),
    pitchFee: vnd('pitch_fee'),
    /** Fixed shares of a `custom` split, agreed in the post; null for every other rule. */
    hostFeeShare: vnd('host_fee_share'),
    guestFeeShare: vnd('guest_fee_share'),
    depositAmount: vnd('deposit_amount').notNull().default(0),
    lateCancelHours: smallint('late_cancel_hours').notNull().default(24),
    note: text('note'),
    /** Host's receiving account, snapshotted when the post is created. */
    payeeBankBin: text('payee_bank_bin'),
    payeeAccountNumber: text('payee_account_number'),
    payeeAccountName: text('payee_account_name'),
    guestClubId: uuid('guest_club_id').references(() => clubs.id, { onDelete: 'cascade' }),
    acceptedAt: ts('accepted_at'),
    acceptedBy: uuid('accepted_by').references(() => users.id, { onDelete: 'set null' }),
    depositDueAt: ts('deposit_due_at'),
    closedAt: ts('closed_at'),
    /** Set when a confirmed match was cancelled inside the late-cancel window. */
    lateCancel: boolean('late_cancel').notNull().default(false),
    /** Why a cancelled match was cancelled (team_decision | weather | venue_closed). */
    cancelReason: text('cancel_reason', { enum: ['team_decision', 'weather', 'venue_closed'] }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('match_posts_id_parties_key').on(t.id, t.clubId, t.guestClubId),
    index('match_posts_host_idx').on(t.clubId, t.startsAt),
    index('match_posts_guest_idx').on(t.guestClubId, t.startsAt),
    index('match_posts_feed_idx').on(t.status, t.visibility, t.startsAt),
    check('match_posts_times_ck', sql`${t.endsAt} > ${t.startsAt}`),
    check(
      'match_posts_levels_ck',
      sql`${t.levelMin} between 1 and 5 and ${t.levelMax} between 1 and 5 and ${t.levelMin} <= ${t.levelMax}`,
    ),
    check('match_posts_pitch_fee_ck', sql`${t.pitchFee} is null or ${t.pitchFee} > 0`),
    check(
      'match_posts_fee_split_ck',
      sql.raw(`fee_split in (${FEE_SPLIT_RULES.map((r) => `'${r}'`).join(', ')})`),
    ),
    check(
      'match_posts_fee_shares_ck',
      sql`(${t.feeSplit} = 'custom') = (${t.hostFeeShare} is not null)
        and (${t.hostFeeShare} is null) = (${t.guestFeeShare} is null)
        and (${t.hostFeeShare} is null or (${t.pitchFee} is not null
          and ${t.hostFeeShare} >= 0 and ${t.guestFeeShare} >= 0
          and ${t.hostFeeShare} + ${t.guestFeeShare} = ${t.pitchFee}))`,
    ),
    check('match_posts_deposit_ck', sql`${t.depositAmount} >= 0`),
    check(
      'match_posts_cancel_reason_ck',
      sql`${t.cancelReason} is null or (${t.cancelReason} in ('team_decision', 'weather', 'venue_closed') and ${t.status} in ('cancelled_by_host', 'cancelled_by_guest'))`,
    ),
    // Deadline sweeper (ADR 0026): posts still open to acceptance, and unpaid deposits.
    index('match_posts_accept_sweep_idx')
      .on(t.startsAt)
      .where(sql`${t.status} in ('draft', 'open')`),
    index('match_posts_deposit_sweep_idx')
      .on(t.depositDueAt)
      .where(sql`${t.status} = 'pending_deposit'`),
    check('match_posts_late_cancel_ck', sql`${t.lateCancelHours} between 0 and 72`),
    check(
      'match_posts_payee_ck',
      sql`${t.depositAmount} = 0 or (${t.payeeBankBin} is not null and ${t.payeeAccountNumber} is not null and ${t.payeeAccountName} is not null)`,
    ),
    check('match_posts_location_ck', sql`(${t.venueLat} is null) = (${t.venueLng} is null)`),
    // Sports and formats (ADR 0052). Only club-against-club team matches exist so far.
    check('match_posts_format_ck', sql.raw(`format in (${list(MATCH_POST_FORMATS)})`)),
    check(
      'match_posts_gender_mix_ck',
      sql.raw(`gender_mix is null or gender_mix in (${list(GENDER_MIXES)})`),
    ),
    check(
      'match_posts_amenities_ck',
      sql.raw(`amenities <@ array[${list(GAME_AMENITIES)}]::text[]`),
    ),
    index('match_posts_feed_sport_idx').on(t.sport, t.format, t.startsAt),
    check(
      'match_posts_not_self_ck',
      sql`${t.guestClubId} is null or ${t.guestClubId} <> ${t.clubId}`,
    ),
    check(
      'match_posts_guest_ck',
      sql`case
        when ${t.status} in ('draft', 'open') then ${t.guestClubId} is null
        when ${t.status} in ('pending_deposit', 'confirmed', 'played', 'no_show_host', 'no_show_guest', 'cancelled_by_guest') then ${t.guestClubId} is not null
        else true end`,
    ),
  ],
)

/** Columns every shared match row carries, and its reference to the match. */
const shared = () => ({
  matchId: uuid('match_id').notNull(),
  hostClubId: uuid('host_club_id').notNull(),
  guestClubId: uuid('guest_club_id').notNull(),
})

/** One row per side, written when the match is accepted. */
export const matchParticipants = pgTable(
  'match_participants',
  {
    id: id(),
    ...shared(),
    side: matchSideEnum('side').notNull(),
    clubId: uuid('club_id').notNull(),
    /** Snapshot, so each side can show the other's name even if that club is private. */
    clubName: text('club_name').notNull(),
    joinedBy: uuid('joined_by').references(() => users.id, { onDelete: 'set null' }),
    /** Account that deposits owed to this side are paid to (snapshot). */
    payeeBankBin: text('payee_bank_bin'),
    payeeAccountNumber: text('payee_account_number'),
    payeeAccountName: text('payee_account_name'),
    createdAt: createdAt(),
  },
  (t) => [
    unique('match_participants_side_key').on(t.matchId, t.side),
    index('match_participants_club_idx').on(t.clubId),
    foreignKey({
      name: 'match_participants_match_fk',
      columns: [t.matchId, t.hostClubId, t.guestClubId],
      foreignColumns: [matchPosts.id, matchPosts.clubId, matchPosts.guestClubId],
    }).onDelete('cascade'),
    check(
      'match_participants_club_ck',
      sql`${t.clubId} = case when ${t.side} = 'host' then ${t.hostClubId} else ${t.guestClubId} end`,
    ),
  ],
)

/** Transactions reported by a payment provider for a club's receiving account. */
export const bankTransactions = pgTable(
  'bank_transactions',
  {
    id: id(),
    /** The receiving (payee) club. */
    clubId: uuid('club_id')
      .notNull()
      .references(() => clubs.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    providerTxId: text('provider_tx_id').notNull(),
    direction: bankTxDirectionEnum('direction').notNull(),
    amount: vnd('amount').notNull(),
    content: text('content').notNull(),
    providerCode: text('provider_code'),
    accountNumber: text('account_number'),
    occurredAt: ts('occurred_at').notNull(),
    /** sha256 of the raw webhook body, for audit. */
    payloadHash: text('payload_hash').notNull(),
    matchStatus: bankTxMatchStatusEnum('match_status').notNull(),
    reason: text('reason'),
    receivedAt: ts('received_at').notNull().defaultNow(),
  },
  (t) => [
    unique('bank_transactions_provider_tx_key').on(t.clubId, t.provider, t.providerTxId),
    index('bank_transactions_review_idx').on(t.clubId, t.matchStatus, t.receivedAt),
    check('bank_transactions_amount_ck', sql`${t.amount} >= 0`),
  ],
)

export const deposits = pgTable(
  'deposits',
  {
    id: id(),
    ...shared(),
    payerSide: matchSideEnum('payer_side').notNull(),
    payerClubId: uuid('payer_club_id').notNull(),
    payeeClubId: uuid('payee_club_id').notNull(),
    amount: vnd('amount').notNull(),
    referenceCode: text('reference_code').notNull().unique(),
    payeeBankBin: text('payee_bank_bin').notNull(),
    payeeAccountNumber: text('payee_account_number').notNull(),
    payeeAccountName: text('payee_account_name').notNull(),
    status: depositStatusEnum('status').notNull().default('pending'),
    dueAt: ts('due_at').notNull(),
    paidAt: ts('paid_at'),
    settledAt: ts('settled_at'),
    /** The bank transaction that proved payment (null when confirmed by hand). */
    reconciledTxId: uuid('reconciled_tx_id').references(() => bankTransactions.id),
    confirmedBy: uuid('confirmed_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('deposits_payer_key').on(t.matchId, t.payerSide),
    index('deposits_payee_idx').on(t.payeeClubId, t.status),
    foreignKey({
      name: 'deposits_match_fk',
      columns: [t.matchId, t.hostClubId, t.guestClubId],
      foreignColumns: [matchPosts.id, matchPosts.clubId, matchPosts.guestClubId],
    }).onDelete('cascade'),
    check('deposits_amount_ck', sql`${t.amount} > 0`),
    check(
      'deposits_parties_ck',
      sql`(${t.payerSide} = 'guest' and ${t.payerClubId} = ${t.guestClubId} and ${t.payeeClubId} = ${t.hostClubId})
        or (${t.payerSide} = 'host' and ${t.payerClubId} = ${t.hostClubId} and ${t.payeeClubId} = ${t.guestClubId})`,
    ),
    check(
      'deposits_paid_at_ck',
      sql`(${t.status} in ('paid', 'refunded', 'forfeited')) = (${t.paidAt} is not null)`,
    ),
  ],
)

export const matchResults = pgTable(
  'match_results',
  {
    id: id(),
    ...shared(),
    outcome: matchOutcomeEnum('outcome').notNull(),
    hostScore: smallint('host_score'),
    guestScore: smallint('guest_score'),
    proposedBy: matchSideEnum('proposed_by').notNull(),
    proposedByUser: uuid('proposed_by_user').references(() => users.id, { onDelete: 'set null' }),
    proposedAt: ts('proposed_at').notNull(),
    /** True once the other side answered with a different result. */
    disputed: boolean('disputed').notNull().default(false),
    confirmedAt: ts('confirmed_at'),
    confirmedBy: resultConfirmedByEnum('confirmed_by'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('match_results_match_key').on(t.matchId),
    // Deadline sweeper: open, undisputed proposals waiting for auto-confirmation.
    index('match_results_auto_confirm_idx')
      .on(t.proposedAt)
      .where(sql`${t.confirmedAt} is null and not ${t.disputed}`),
    foreignKey({
      name: 'match_results_match_fk',
      columns: [t.matchId, t.hostClubId, t.guestClubId],
      foreignColumns: [matchPosts.id, matchPosts.clubId, matchPosts.guestClubId],
    }).onDelete('cascade'),
    check(
      'match_results_scores_ck',
      sql`case when ${t.outcome} = 'played'
        then ${t.hostScore} >= 0 and ${t.guestScore} >= 0
        else ${t.hostScore} is null and ${t.guestScore} is null end`,
    ),
    check(
      'match_results_confirmed_ck',
      sql`(${t.confirmedAt} is null) = (${t.confirmedBy} is null)`,
    ),
  ],
)

export const fairPlayRatings = pgTable(
  'fair_play_ratings',
  {
    id: id(),
    ...shared(),
    raterSide: matchSideEnum('rater_side').notNull(),
    score: smallint('score').notNull(),
    tags: text('tags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [
    unique('fair_play_ratings_rater_key').on(t.matchId, t.raterSide),
    foreignKey({
      name: 'fair_play_ratings_match_fk',
      columns: [t.matchId, t.hostClubId, t.guestClubId],
      foreignColumns: [matchPosts.id, matchPosts.clubId, matchPosts.guestClubId],
    }).onDelete('cascade'),
    check('fair_play_ratings_score_ck', sql`${t.score} between 1 and 5`),
  ],
)

/** A player's presence at the pitch. Location is personal data: own club only. */
export const checkins = pgTable(
  'checkins',
  {
    id: id(),
    /** The player's club (host or guest of the match). */
    clubId: uuid('club_id')
      .notNull()
      .references(() => clubs.id, { onDelete: 'cascade' }),
    matchId: uuid('match_id')
      .notNull()
      .references(() => matchPosts.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    lat: doublePrecision('lat').notNull(),
    lng: doublePrecision('lng').notNull(),
    accuracyM: real('accuracy_m').notNull(),
    distanceM: integer('distance_m'),
    checkedInAt: ts('checked_in_at').notNull(),
  },
  (t) => [
    unique('checkins_match_user_key').on(t.matchId, t.userId),
    index('checkins_club_match_idx').on(t.clubId, t.matchId),
  ],
)

/** `(match_id, host_club_id, guest_club_id)` names a real match and club_id is one of its sides. */
const sideRow = () => ({
  ...shared(),
  clubId: uuid('club_id').notNull(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
})
const ATTENDANCE_STATES = list(MATCH_ATTENDANCE_STATES)

/**
 * A member's answer for a match (ADR 0056). No row means pending: the roster is the club's
 * active members, never a copy of them.
 */
export const matchAttendance = pgTable(
  'match_attendance',
  {
    ...sideRow(),
    state: text('state', { enum: MATCH_ATTENDANCE_STATES }).notNull(),
    /** The player, or the captain who answered for them. */
    answeredBy: uuid('answered_by').references(() => users.id, { onDelete: 'set null' }),
    answeredBySelf: boolean('answered_by_self').notNull(),
    answeredAt: ts('answered_at').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'match_attendance_pk', columns: [t.matchId, t.clubId, t.userId] }),
    index('match_attendance_user_idx').on(t.userId),
    foreignKey({
      name: 'match_attendance_match_fk',
      columns: [t.matchId, t.hostClubId, t.guestClubId],
      foreignColumns: [matchPosts.id, matchPosts.clubId, matchPosts.guestClubId],
    }).onDelete('cascade'),
    check('match_attendance_club_ck', sql`${t.clubId} in (${t.hostClubId}, ${t.guestClubId})`),
    check('match_attendance_state_ck', sql.raw(`state in (${ATTENDANCE_STATES})`)),
  ],
)

/** Append-only: every change of an answer, with who made it. */
export const matchAttendanceLog = pgTable(
  'match_attendance_log',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    ...sideRow(),
    fromState: text('from_state', { enum: MATCH_ATTENDANCE_STATES }).notNull(),
    toState: text('to_state', { enum: MATCH_ATTENDANCE_STATES }).notNull(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    at: ts('at').notNull(),
  },
  (t) => [
    index('match_attendance_log_match_idx').on(t.matchId, t.clubId, t.at),
    index('match_attendance_log_user_idx').on(t.userId),
    foreignKey({
      name: 'match_attendance_log_match_fk',
      columns: [t.matchId, t.hostClubId, t.guestClubId],
      foreignColumns: [matchPosts.id, matchPosts.clubId, matchPosts.guestClubId],
    }).onDelete('cascade'),
    check('match_attendance_log_club_ck', sql`${t.clubId} in (${t.hostClubId}, ${t.guestClubId})`),
    check(
      'match_attendance_log_states_ck',
      sql.raw(
        `from_state in (${ATTENDANCE_STATES}) and to_state in (${ATTENDANCE_STATES}) and from_state <> to_state`,
      ),
    ),
  ],
)

/** The host captain's practical note to both teams; no row means no note. */
export const matchOrganiserNotes = pgTable(
  'match_organiser_notes',
  {
    ...shared(),
    text: text('text').notNull(),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    primaryKey({ name: 'match_organiser_notes_pk', columns: [t.matchId] }),
    foreignKey({
      name: 'match_organiser_notes_match_fk',
      columns: [t.matchId, t.hostClubId, t.guestClubId],
      foreignColumns: [matchPosts.id, matchPosts.clubId, matchPosts.guestClubId],
    }).onDelete('cascade'),
    check(
      'match_organiser_notes_text_ck',
      sql.raw(`char_length(text) between 1 and ${ORGANISER_NOTE_MAX}`),
    ),
  ],
)

/** Incrementally maintained reputation (ADR 0023). Public read. */
export const teamReputations = pgTable(
  'team_reputations',
  {
    clubId: uuid('club_id')
      .primaryKey()
      .references(() => clubs.id, { onDelete: 'cascade' }),
    weightTotal: doublePrecision('weight_total').notNull().default(0),
    weightNoShow: doublePrecision('weight_no_show').notNull().default(0),
    weightLateCancel: doublePrecision('weight_late_cancel').notNull().default(0),
    decayedAt: ts('decayed_at'),
    matches: integer('matches').notNull().default(0),
    noShows: integer('no_shows').notNull().default(0),
    lateCancels: integer('late_cancels').notNull().default(0),
    fairPlaySum: integer('fair_play_sum').notNull().default(0),
    fairPlayCount: integer('fair_play_count').notNull().default(0),
    rating: doublePrecision('rating').notNull().default(1500),
    ratingDeviation: doublePrecision('rating_deviation').notNull().default(350),
    volatility: doublePrecision('volatility').notNull().default(0.06),
    ratedMatches: integer('rated_matches').notNull().default(0),
    lastRatedAt: ts('last_rated_at'),
    /** Settlement record (ADR 0026): obligations unpaid past due now, settled, settled late. */
    obligationsOverdue: integer('obligations_overdue').notNull().default(0),
    obligationsSettled: integer('obligations_settled').notNull().default(0),
    obligationsSettledLate: integer('obligations_settled_late').notNull().default(0),
    /** Oldest overdue instant among the flagged obligations (ADR 0031); null when none. */
    oldestOverdueAt: ts('oldest_overdue_at'),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      'team_reputations_oldest_overdue_ck',
      sql`(${t.obligationsOverdue} = 0) = (${t.oldestOverdueAt} is null)`,
    ),
    check(
      'team_reputations_settlement_ck',
      sql`${t.obligationsOverdue} >= 0 and ${t.obligationsSettled} >= 0 and ${t.obligationsSettledLate} between 0 and ${t.obligationsSettled}`,
    ),
  ],
)

/** Plain tenant tables of the matches domain (RLS: club_id = app_club_id()). */
export const MATCH_TENANT_TABLES = [
  'payment_accounts',
  'bank_transactions',
  'checkins',
  'match_attendance',
  'match_attendance_log',
] as const

/** Rows shared by exactly the two clubs of a match (RLS: host or guest). */
export const MATCH_SHARED_TABLES = [
  'match_participants',
  'deposits',
  'match_results',
  'fair_play_ratings',
  'match_organiser_notes',
] as const
