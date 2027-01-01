import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  doublePrecision,
  foreignKey,
  index,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import {
  GAME_AMENITIES,
  GAME_PLAYER_FORMATS,
  GAME_EVENT_KINDS,
  GENDER_MIXES,
  LIVE_PLACE_STATES,
  PLACE_STATES,
} from '@scm/contract'
import { jsonb } from './json'
import { clubs, users } from './schema'
import { sports } from './schema-matches'
import { venues } from './venue-schema'
import { uuidv7 } from './uuidv7'

/*
 * Games individual players join (ADR 0053). Owned by an organiser (a user), optionally posted
 * for a club. Tenancy is by person, not by club (drizzle/*_games_rls.sql):
 *
 * - games: the organiser does everything; the club it is posted for reads it; anyone reads a
 *   public game, or an unlisted one with its share token; people who hold or held a place
 *   (member_ids) read it and may update only its counters (a trigger guards the rest).
 * - game_places: the player's own row, the organiser's rows (organiser_id, kept honest by a
 *   composite FK to games), and the places of a game the reader is a member of.
 * - game_events: append-only log, read by the organiser.
 * - organiser_payment_accounts / game_bank_transactions: the organiser's own rows.
 *
 * Capacity is counted on the game row, which every change locks first (`for update`), so the
 * counters and the places always change together and parallel joins cannot oversell.
 */

const v7 = () =>
  uuid('id')
    .primaryKey()
    .$defaultFn(() => uuidv7())
const ts = (name: string) => timestamp(name, { withTimezone: true })
const createdAt = () => ts('created_at').notNull().defaultNow()
const updatedAt = () =>
  ts('updated_at')
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date())
const vnd = (name: string) => bigint(name, { mode: 'number' })
const list = (values: readonly string[]) => values.map((v) => `'${v}'`).join(', ')

export const GAME_STATUSES = ['open', 'locked', 'played', 'cancelled'] as const
export const GAME_JOIN_MODES = ['instant', 'request'] as const
export const GAME_VISIBILITIES = ['public', 'unlisted'] as const
export const GAME_EVENT_ACTORS = ['organiser', 'player', 'system'] as const
export const GAME_PAID_BY = ['organiser', 'sepay'] as const

/**
 * Where places are counted: `*` for a game without positions or sides, a position code for
 * a fill-in (`mf`), `side1` / `side2` for singles and doubles.
 */
export type GameSlot = { key: string; capacity: number }

export const games = pgTable(
  'games',
  {
    id: v7(),
    organiserId: uuid('organiser_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Snapshotted when the game is created (players see a name, never an account). */
    organiserName: text('organiser_name').notNull(),
    /** The club the game is posted for; its admins posted it. */
    clubId: uuid('club_id').references(() => clubs.id, { onDelete: 'set null' }),
    clubName: text('club_name'),
    status: text('status', { enum: GAME_STATUSES }).notNull().default('open'),
    visibility: text('visibility', { enum: GAME_VISIBILITIES }).notNull().default('public'),
    shareToken: text('share_token').notNull().unique(),
    venueId: uuid('venue_id').references(() => venues.id, { onDelete: 'set null' }),
    venueName: text('venue_name').notNull(),
    venueAddress: text('venue_address'),
    venueLat: doublePrecision('venue_lat'),
    venueLng: doublePrecision('venue_lng'),
    startsAt: ts('starts_at').notNull(),
    endsAt: ts('ends_at').notNull(),
    sport: text('sport')
      .notNull()
      .references(() => sports.id),
    format: text('format', { enum: GAME_PLAYER_FORMATS }).notNull(),
    levelMin: smallint('level_min').notNull(),
    levelMax: smallint('level_max').notNull(),
    genderMix: text('gender_mix', { enum: GENDER_MIXES }),
    amenities: text('amenities', { enum: GAME_AMENITIES })
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    capacity: smallint('capacity').notNull(),
    /** Where places are counted (GameSlot[]); capacities add up to `capacity`. */
    slots: jsonb('slots').$type<GameSlot[]>().notNull(),
    pricePerPerson: vnd('price_per_person').notNull().default(0),
    joinMode: text('join_mode', { enum: GAME_JOIN_MODES }).notNull().default('instant'),
    leaveCutoffHours: smallint('leave_cutoff_hours').notNull().default(24),
    note: text('note'),
    /** The organiser's receiving account, snapshotted when a priced game is created. */
    payeeBankBin: text('payee_bank_bin'),
    payeeAccountNumber: text('payee_account_number'),
    payeeAccountName: text('payee_account_name'),
    /** Counters, changed only with the row locked (together with the places). */
    confirmedCount: smallint('confirmed_count').notNull().default(0),
    offeredCount: smallint('offered_count').notNull().default(0),
    waitlistCount: smallint('waitlist_count').notNull().default(0),
    requestCount: smallint('request_count').notNull().default(0),
    /** Confirmed + offered places per slot key. */
    slotTaken: jsonb('slot_taken').$type<Record<string, number>>().notNull().default({}),
    /** Everyone who holds or held a place: they may read the game and its lineup. */
    memberIds: uuid('member_ids')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    /** When the reminder before the game goes out; null once sent, or when there is none (ADR 0086). */
    reminderAt: ts('reminder_at'),
    cancelNote: text('cancel_note'),
    lockedAt: ts('locked_at'),
    cancelledAt: ts('cancelled_at'),
    playedAt: ts('played_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('games_id_organiser_key').on(t.id, t.organiserId),
    index('games_organiser_idx').on(t.organiserId, t.startsAt),
    index('games_club_idx')
      .on(t.clubId, t.startsAt)
      .where(sql`${t.clubId} is not null`),
    index('games_feed_idx')
      .on(t.sport, t.format, t.startsAt)
      .where(sql`${t.status} = 'open' and ${t.visibility} = 'public'`),
    index('games_sweep_idx')
      .on(t.endsAt)
      .where(sql`${t.status} in ('open', 'locked')`),
    index('games_reminder_idx')
      .on(t.reminderAt)
      .where(sql`${t.reminderAt} is not null`),
    index('games_members_idx').using('gin', t.memberIds),
    check('games_status_ck', sql.raw(`status in (${list(GAME_STATUSES)})`)),
    check('games_visibility_ck', sql.raw(`visibility in (${list(GAME_VISIBILITIES)})`)),
    check('games_format_ck', sql.raw(`format in (${list(GAME_PLAYER_FORMATS)})`)),
    check('games_join_mode_ck', sql.raw(`join_mode in (${list(GAME_JOIN_MODES)})`)),
    check(
      'games_gender_mix_ck',
      sql.raw(`gender_mix is null or gender_mix in (${list(GENDER_MIXES)})`),
    ),
    check('games_amenities_ck', sql.raw(`amenities <@ array[${list(GAME_AMENITIES)}]::text[]`)),
    check('games_times_ck', sql`${t.endsAt} > ${t.startsAt}`),
    check(
      'games_level_ck',
      sql`${t.levelMin} between 1 and 5 and ${t.levelMax} between ${t.levelMin} and 5`,
    ),
    check('games_capacity_ck', sql`${t.capacity} between 2 and 40`),
    check('games_cutoff_ck', sql`${t.leaveCutoffHours} between 0 and 72`),
    check('games_price_ck', sql`${t.pricePerPerson} >= 0`),
    check(
      'games_payee_ck',
      sql`${t.pricePerPerson} = 0 or (${t.payeeBankBin} is not null and ${t.payeeAccountNumber} is not null and ${t.payeeAccountName} is not null)`,
    ),
    check(
      'games_counts_ck',
      sql`${t.confirmedCount} >= 0 and ${t.offeredCount} >= 0 and ${t.waitlistCount} >= 0 and ${t.requestCount} >= 0 and ${t.confirmedCount} + ${t.offeredCount} <= ${t.capacity}`,
    ),
  ],
)

export const gamePlaces = pgTable(
  'game_places',
  {
    id: v7(),
    gameId: uuid('game_id').notNull(),
    /** The game's organiser (composite FK), so the organiser's policy needs no join. */
    organiserId: uuid('organiser_id').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    displayName: text('display_name').notNull(),
    state: text('state', { enum: PLACE_STATES }).notNull(),
    /** GameSlot key the place counts in. */
    slot: text('slot').notNull().default('*'),
    /** Waitlist order (and when the player joined). */
    queuedAt: ts('queued_at').notNull(),
    /** A move-up offer holds the place until then. */
    offerExpiresAt: ts('offer_expires_at'),
    confirmedAt: ts('confirmed_at'),
    /** When the place stopped being live (left, removed, declined, lapsed, no-show). */
    endedAt: ts('ended_at'),
    /** Left after the leave cut-off: counts against the player's reliability (ADR 0039). */
    late: boolean('late').notNull().default(false),
    /** The organiser's own place: never owes anything. */
    isOrganiser: boolean('is_organiser').notNull().default(false),
    /** Price per person when the place was taken (integer VND). */
    amountDue: vnd('amount_due').notNull().default(0),
    /** Transfer reference (ADR 0022 format, prefix GP), issued with a priced confirmed place. */
    paymentRef: text('payment_ref').unique(),
    paidAt: ts('paid_at'),
    paidBy: text('paid_by', { enum: GAME_PAID_BY }),
    /** The payment reminder went out. */
    remindedAt: ts('reminded_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    foreignKey({
      name: 'game_places_game_fk',
      columns: [t.gameId, t.organiserId],
      foreignColumns: [games.id, games.organiserId],
    })
      .onDelete('cascade')
      .onUpdate('cascade'),
    // One live place per player and game.
    uniqueIndex('game_places_live_key')
      .on(t.gameId, t.userId)
      .where(sql.raw(`state in (${list(LIVE_PLACE_STATES)})`)),
    index('game_places_line_idx').on(t.gameId, t.state, t.slot, t.queuedAt),
    index('game_places_user_idx').on(t.userId, t.state),
    index('game_places_offer_idx')
      .on(t.offerExpiresAt)
      .where(sql`${t.state} = 'offered'`),
    check('game_places_state_ck', sql.raw(`state in (${list(PLACE_STATES)})`)),
    check(
      'game_places_paid_by_ck',
      sql.raw(`paid_by is null or paid_by in (${list(GAME_PAID_BY)})`),
    ),
    check(
      'game_places_offer_ck',
      sql`(${t.state} = 'offered') = (${t.offerExpiresAt} is not null)`,
    ),
    check('game_places_paid_ck', sql`(${t.paidAt} is null) = (${t.paidBy} is null)`),
    check('game_places_amount_ck', sql`${t.amountDue} >= 0`),
    check('game_places_slot_ck', sql`${t.slot} ~ '^(\\*|[a-z0-9]{1,8})$'`),
  ],
)

/** Append-only game log (no UPDATE or DELETE for any app role). */
export const gameEvents = pgTable(
  'game_events',
  {
    id: v7(),
    gameId: uuid('game_id').notNull(),
    organiserId: uuid('organiser_id').notNull(),
    placeId: uuid('place_id'),
    kind: text('kind', { enum: GAME_EVENT_KINDS }).notNull(),
    actor: text('actor', { enum: GAME_EVENT_ACTORS }).notNull(),
    actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    /** The player's name at the time, when the event is about a place. */
    playerName: text('player_name'),
    late: boolean('late').notNull().default(false),
    at: ts('at').notNull(),
  },
  (t) => [
    foreignKey({
      name: 'game_events_game_fk',
      columns: [t.gameId, t.organiserId],
      foreignColumns: [games.id, games.organiserId],
    })
      .onDelete('cascade')
      .onUpdate('cascade'),
    index('game_events_game_idx').on(t.gameId, t.at),
    check('game_events_kind_ck', sql.raw(`kind in (${list(GAME_EVENT_KINDS)})`)),
    check('game_events_actor_ck', sql.raw(`actor in (${list(GAME_EVENT_ACTORS)})`)),
  ],
)

/** A person's own receiving account: players of their games pay here directly (ADR 0022). */
export const organiserPaymentAccounts = pgTable('organiser_payment_accounts', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  bankBin: text('bank_bin').notNull(),
  accountNumber: text('account_number').notNull(),
  accountName: text('account_name').notNull(),
  /** sha256 of the SePay webhook API key; the key itself is never stored. */
  sepayKeyHash: text('sepay_key_hash'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const GAME_BANK_TX_STATUSES = ['matched', 'unmatched', 'ignored'] as const

/** Transactions SePay reported on an organiser's account (idempotent per provider id). */
export const gameBankTransactions = pgTable(
  'game_bank_transactions',
  {
    id: v7(),
    organiserId: uuid('organiser_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    providerTxId: text('provider_tx_id').notNull(),
    direction: text('direction', { enum: ['in', 'out'] }).notNull(),
    amount: vnd('amount').notNull(),
    content: text('content').notNull(),
    providerCode: text('provider_code'),
    accountNumber: text('account_number'),
    occurredAt: ts('occurred_at').notNull(),
    payloadHash: text('payload_hash').notNull(),
    matchStatus: text('match_status', { enum: GAME_BANK_TX_STATUSES }).notNull(),
    reason: text('reason'),
    placeId: uuid('place_id'),
    receivedAt: ts('received_at').notNull().defaultNow(),
  },
  (t) => [
    unique('game_bank_transactions_provider_tx_key').on(t.organiserId, t.provider, t.providerTxId),
    check('game_bank_transactions_direction_ck', sql`${t.direction} in ('in', 'out')`),
    check(
      'game_bank_transactions_status_ck',
      sql.raw(`match_status in (${list(GAME_BANK_TX_STATUSES)})`),
    ),
    check('game_bank_transactions_amount_ck', sql`${t.amount} >= 0`),
  ],
)
