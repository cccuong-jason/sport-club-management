import { CARD_SPORTS, SPORT_POSITIONS } from '@scm/contract'
import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'
import { users } from './schema'

/*
 * A player's sports (ADR 0070), one row per person and sport.
 *
 *   player_sport_positions    user-owned: the position or way of playing. Teammates read the one of
 *                             their club's sport once the player shared it.
 *   player_sport_reputations  projection: player_reputations counted in one sport. Written by
 *                             scm_player_stats only, read by the owner only.
 */

const tstz = (name: string) => timestamp(name, { withTimezone: true })
const quoted = (values: readonly string[]) => values.map((v) => `'${v}'`).join(', ')
const userId = () =>
  uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' })

/** Each sport takes its own codes and no others. */
const CODES = CARD_SPORTS.map(
  (sport) =>
    `(sport = '${sport}' and positions <@ array[${quoted(SPORT_POSITIONS[sport])}]::text[])`,
).join(' or ')

export const playerSportPositions = pgTable(
  'player_sport_positions',
  {
    userId: userId(),
    sport: text('sport').notNull(),
    positions: text('positions').array().notNull(),
    /** False for a position copied from a card: it was only ever the player's own to see. */
    shared: boolean('shared').notNull().default(false),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.sport] }),
    check('player_sport_positions_count_ck', sql`cardinality(${t.positions}) between 1 and 5`),
    check('player_sport_positions_codes_ck', sql.raw(CODES)),
  ],
)

export const playerSportReputations = pgTable(
  'player_sport_reputations',
  {
    userId: userId(),
    sport: text('sport').notNull(),
    matchesPlayed: integer('matches_played').notNull().default(0),
    noShows: integer('no_shows').notNull().default(0),
    lateCancels: integer('late_cancels').notNull().default(0),
    fairPlayUpheld: integer('fair_play_upheld').notNull().default(0),
    showUpStreak: integer('show_up_streak').notNull().default(0),
    bestShowUpStreak: integer('best_show_up_streak').notNull().default(0),
    punctualStreak: integer('punctual_streak').notNull().default(0),
    bestPunctualStreak: integer('best_punctual_streak').notNull().default(0),
    lastMatchAt: tstz('last_match_at'),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.sport] }),
    check(
      'player_sport_reputations_counts_ck',
      sql`${t.matchesPlayed} >= 0 and ${t.noShows} >= 0 and ${t.lateCancels} >= 0 and ${t.fairPlayUpheld} >= 0`,
    ),
    check(
      'player_sport_reputations_streaks_ck',
      sql`${t.showUpStreak} between 0 and ${t.bestShowUpStreak}
        and ${t.punctualStreak} between 0 and ${t.bestPunctualStreak}
        and ${t.bestShowUpStreak} <= ${t.matchesPlayed}
        and ${t.bestPunctualStreak} <= ${t.matchesPlayed}`,
    ),
  ],
)
