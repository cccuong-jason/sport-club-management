import {
  CARD_DEPTH,
  CARD_DESIGNS,
  CARD_SPORTS,
  PHOTO_REPORT_REASONS,
  SPORT_SKILLS,
  STRENGTH_SOURCES,
  type CardDesign,
  type SportSkill,
} from '@scm/contract'
import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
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
import { games } from './games-schema'
import { jsonb } from './json'
import { users } from './schema'
import { matchPosts } from './schema-matches'
import { uuidv7 } from './uuidv7'

/*
 * Strengths, designs and the look of a player card (ADR 0076). Access rules are in the RLS migration:
 *
 *   player_strength_picks      rater-owned: who chose what for whom. Nobody else ever reads a row.
 *   player_strengths           projection: how many different people chose each skill. Written by
 *                              scm_player_stats in batches; read by the owner and, for a public
 *                              card, through its slug.
 *   player_strength_residuals  what deleted people chose, as numbers without them.
 *   player_design_progress     projection: what was played towards each design; owner only.
 *   player_card_looks          user-owned: design, colour and picture.
 *   player_photo_reports       reports about a picture; only scm_player_stats reads them.
 *   player_photo_deletions     pictures that still have to go from storage.
 */

const tstz = (name: string) => timestamp(name, { withTimezone: true })
const quoted = (values: readonly string[]) => values.map((v) => `'${v}'`).join(', ')
const userId = (name = 'user_id') =>
  uuid(name)
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' })
const id = () =>
  uuid('id')
    .primaryKey()
    .$defaultFn(() => uuidv7())

/** Each sport takes its own skills and no others. */
const SKILLS = CARD_SPORTS.map(
  (sport) => `(sport = '${sport}' and skills <@ array[${quoted(SPORT_SKILLS[sport])}]::text[])`,
).join(' or ')
const SPORTS = sql.raw(`sport in (${quoted(CARD_SPORTS)})`)

export const playerStrengthPicks = pgTable(
  'player_strength_picks',
  {
    id: id(),
    source: text('source', { enum: STRENGTH_SOURCES }).notNull(),
    gameId: uuid('game_id').references(() => games.id, { onDelete: 'cascade' }),
    matchId: uuid('match_id').references(() => matchPosts.id, { onDelete: 'cascade' }),
    sport: text('sport', { enum: CARD_SPORTS }).notNull(),
    raterUserId: userId('rater_user_id'),
    rateeUserId: userId('ratee_user_id'),
    skills: text('skills').array().$type<SportSkill[]>().notNull(),
    /** When the choice could last be changed; it is counted in a batch after that. */
    closesAt: tstz('closes_at').notNull(),
    /** The batch that counted it; null while it waits. */
    revealedAt: tstz('revealed_at'),
    createdAt: tstz('created_at').notNull().defaultNow(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    unique('player_strength_picks_game_key').on(t.gameId, t.raterUserId, t.rateeUserId),
    unique('player_strength_picks_match_key').on(t.matchId, t.raterUserId, t.rateeUserId),
    index('player_strength_picks_ratee_idx').on(t.rateeUserId, t.sport),
    index('player_strength_picks_rater_idx').on(t.raterUserId),
    index('player_strength_picks_waiting_idx')
      .on(t.closesAt)
      .where(sql`${t.revealedAt} is null`),
    check(
      'player_strength_picks_source_ck',
      sql`(${t.source} = 'game' and ${t.gameId} is not null and ${t.matchId} is null)
        or (${t.source} = 'match' and ${t.matchId} is not null and ${t.gameId} is null)`,
    ),
    check('player_strength_picks_not_self_ck', sql`${t.raterUserId} <> ${t.rateeUserId}`),
    check(
      'player_strength_picks_count_ck',
      sql`cardinality(${t.skills}) between 1 and 2 and ${t.skills}[1] is distinct from ${t.skills}[2]`,
    ),
    check('player_strength_picks_skills_ck', sql.raw(SKILLS)),
  ],
)

const numbers = () => ({
  userId: userId(),
  sport: text('sport', { enum: CARD_SPORTS }).notNull(),
  /** Different people who chose anything. */
  raters: integer('raters').notNull(),
  /** Different people for each skill. */
  counts: jsonb('counts').$type<Partial<Record<SportSkill, number>>>().notNull(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
})

export const playerStrengths = pgTable('player_strengths', numbers(), (t) => [
  primaryKey({ name: 'player_strengths_pk', columns: [t.userId, t.sport] }),
  check('player_strengths_raters_ck', sql`${t.raters} >= 0`),
  check('player_strengths_sport_ck', SPORTS),
])

export const playerStrengthResiduals = pgTable('player_strength_residuals', numbers(), (t) => [
  primaryKey({ name: 'player_strength_residuals_pk', columns: [t.userId, t.sport] }),
  check('player_strength_residuals_raters_ck', sql`${t.raters} >= 0`),
  check('player_strength_residuals_sport_ck', SPORTS),
])

export const playerDesignProgress = pgTable('player_design_progress', {
  userId: userId().primaryKey(),
  counts: jsonb('counts').$type<Partial<Record<CardDesign, number>>>().notNull(),
  /** Stays when a count is corrected downwards: what was earned is not taken away. */
  earned: text('earned').array().$type<CardDesign[]>().notNull(),
  updatedAt: tstz('updated_at').notNull().defaultNow(),
})

export const playerCardLooks = pgTable(
  'player_card_looks',
  {
    userId: userId().primaryKey(),
    design: text('design', { enum: CARD_DESIGNS }).notNull().default('home_ground'),
    hue: smallint('hue'),
    depth: smallint('depth'),
    /** Random; never part of an answer, so the file has no address of its own. */
    photoKey: text('photo_key').unique(),
    photoCutout: boolean('photo_cutout').notNull().default(false),
    photoX: real('photo_x').notNull().default(0.5),
    photoY: real('photo_y').notNull().default(0.5),
    photoZoom: real('photo_zoom').notNull().default(1),
    photoWidth: smallint('photo_width'),
    photoHeight: smallint('photo_height'),
    photoAt: tstz('photo_at'),
    /** reported: hidden from readers until looked at. cleared: looked at and kept. */
    photoState: text('photo_state', { enum: ['shown', 'reported', 'cleared'] })
      .notNull()
      .default('shown'),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('player_card_looks_design_ck', sql.raw(`design in (${quoted(CARD_DESIGNS)})`)),
    check(
      'player_card_looks_colour_ck',
      sql`(${t.hue} is null) = (${t.depth} is null) and coalesce(${t.hue} between 0 and 359 and ${t.depth} between ${sql.raw(`${CARD_DEPTH.min} and ${CARD_DEPTH.max}`)}, true)`,
    ),
    check(
      'player_card_looks_photo_ck',
      sql`(${t.photoKey} is null) = (${t.photoAt} is null)
        and (${t.photoKey} is null) = (${t.photoWidth} is null)
        and (${t.photoKey} is null) = (${t.photoHeight} is null)`,
    ),
    check(
      'player_card_looks_position_ck',
      sql`${t.photoX} between 0 and 1 and ${t.photoY} between 0 and 1 and ${t.photoZoom} between 1 and 6`,
    ),
    check('player_card_looks_state_ck', sql`${t.photoState} in ('shown', 'reported', 'cleared')`),
  ],
)

export const playerPhotoReports = pgTable(
  'player_photo_reports',
  {
    id: id(),
    ownerUserId: userId('owner_user_id'),
    photoKey: text('photo_key').notNull(),
    reporterUserId: uuid('reporter_user_id').references(() => users.id, { onDelete: 'set null' }),
    reason: text('reason', { enum: PHOTO_REPORT_REASONS }).notNull(),
    status: text('status', { enum: ['open', 'kept', 'removed'] })
      .notNull()
      .default('open'),
    reportedAt: tstz('reported_at').notNull(),
    resolvedAt: tstz('resolved_at'),
    resolverId: text('resolver_id'),
  },
  (t) => [
    unique('player_photo_reports_once_key').on(t.photoKey, t.reporterUserId),
    index('player_photo_reports_open_idx')
      .on(t.reportedAt)
      .where(sql`${t.status} = 'open'`),
    check('player_photo_reports_reason_ck', sql.raw(`reason in (${quoted(PHOTO_REPORT_REASONS)})`)),
    check('player_photo_reports_status_ck', sql`${t.status} in ('open', 'kept', 'removed')`),
    check(
      'player_photo_reports_resolved_ck',
      sql`(${t.status} = 'open') = (${t.resolvedAt} is null)`,
    ),
  ],
)

export const playerPhotoDeletions = pgTable('player_photo_deletions', {
  id: id(),
  photoKey: text('photo_key').notNull(),
  /** From then on the file goes, unless a card shows it. */
  dueAt: tstz('due_at').notNull(),
})

/** Every table of this file. */
export const PLAYER_STRENGTH_TABLES = [
  'player_strength_picks',
  'player_strengths',
  'player_strength_residuals',
  'player_design_progress',
  'player_card_looks',
  'player_photo_reports',
  'player_photo_deletions',
] as const
