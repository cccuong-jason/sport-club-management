import { OnboardingOutcome, PLAYER_FIGURES } from '@scm/contract'
import { sql } from 'drizzle-orm'
import { check, pgTable, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { users } from './schema'

/*
 * What a player said suits them (ADR 0064). User-owned (RLS user_id = app_user_id()), gone with the
 * account. Never a position or an area: those stay on the device (ADR 0062).
 */

const OUTCOMES = OnboardingOutcome.options.map((v) => `'${v}'`).join(', ')
const tstz = (name: string) => timestamp(name, { withTimezone: true })

export const playerPreferences = pgTable(
  'player_preferences',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Core sport ids, in the order they were picked. */
    sports: text('sports')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** The level of game they look for, 1 to 4. Not their level (ADR 0039). */
    suitLevel: smallint('suit_level'),
    onboarding: text('onboarding', {
      enum: OnboardingOutcome.options as [OnboardingOutcome, ...OnboardingOutcome[]],
    }),
    onboardedAt: tstz('onboarded_at'),
    /** The drawn figure they chose for themselves (ADR 0065); null is the neutral one. */
    figure: smallint('figure'),
    createdAt: tstz('created_at').notNull().defaultNow(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    check('player_preferences_sports_ck', sql`cardinality(${t.sports}) <= 12`),
    check(
      'player_preferences_suit_level_ck',
      sql`${t.suitLevel} is null or ${t.suitLevel} between 1 and 4`,
    ),
    check(
      'player_preferences_onboarding_ck',
      sql.raw(`onboarding is null or onboarding in (${OUTCOMES})`),
    ),
    check(
      'player_preferences_figure_ck',
      sql.raw(`figure is null or figure between 1 and ${PLAYER_FIGURES}`),
    ),
    check(
      'player_preferences_onboarded_at_ck',
      sql`(${t.onboarding} is null) = (${t.onboardedAt} is null)`,
    ),
  ],
)
