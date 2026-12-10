import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  real,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core'
import { jsonb } from './json'
import { uuidv7 } from './uuidv7'
import { venues } from './venue-schema'

/*
 * Closure hints in venue truth (ADR 0040). Global venue data like venue-schema.ts: no club
 * data, written only as scm_venue_writer (the venue truth job), read by operators. Kinds are
 * text with a CHECK, keys UUIDv7, times timestamptz in UTC.
 *
 *   venue_closure_decisions  append-only: every time the closure rule flips a venue to
 *                            `possibly_closed` or clears it, with the witnesses (which change
 *                            and item events) and the contradiction that decided it.
 *   venue_closure_state      projection, one row per venue that has a decision: the latest
 *                            decision. Rebuilt from the log by rebuildVenueClosureState().
 *                            recomputeVenue() reads `possibly_closed` from here.
 */

const tstz = (name: string) => timestamp(name, { withTimezone: true })

export const CLOSURE_OUTCOMES = ['possibly_closed', 'cleared'] as const
export const CLOSURE_REASONS = ['closure_hints', 'contradicted', 'lapsed'] as const

export const venueClosureDecisions = pgTable(
  'venue_closure_decisions',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    venueId: uuid('venue_id')
      .notNull()
      .references(() => venues.id),
    outcome: text('outcome').notNull(),
    /** closure_hints (flagged); contradicted or lapsed (cleared). */
    reason: text('reason').notNull(),
    /** Sum of the independent witnesses' weights when decided. */
    witnessWeight: real('witness_weight').notNull(),
    /** The witnesses: family, weight and their signals (kind, event id, time). */
    witnesses: jsonb('witnesses').notNull(),
    /** The newest contradicting signal (opening hint, check-in, match); set iff contradicted. */
    contradiction: jsonb('contradiction'),
    windowDays: integer('window_days').notNull(),
    ruleVersion: text('rule_version').notNull(),
    /** The evaluation time (the job's `now`). */
    decidedAt: tstz('decided_at').notNull(),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    // The trail of one venue, newest first, and the fold per venue (rebuild).
    index('venue_closure_decisions_venue_idx').on(t.venueId, t.id),
    check(
      'venue_closure_decisions_outcome_ck',
      sql.raw(`outcome in (${CLOSURE_OUTCOMES.map((o) => `'${o}'`).join(', ')})`),
    ),
    check(
      'venue_closure_decisions_reason_ck',
      sql.raw(`reason in (${CLOSURE_REASONS.map((r) => `'${r}'`).join(', ')})`),
    ),
    check(
      'venue_closure_decisions_reason_outcome_ck',
      sql`(${t.outcome} = 'possibly_closed') = (${t.reason} = 'closure_hints')`,
    ),
    check(
      'venue_closure_decisions_contradiction_ck',
      sql`(${t.reason} = 'contradicted') = (${t.contradiction} is not null)`,
    ),
    check('venue_closure_decisions_weight_ck', sql`${t.witnessWeight} >= 0`),
    check('venue_closure_decisions_window_ck', sql`${t.windowDays} between 1 and 3650`),
    check('venue_closure_decisions_rule_ck', sql`${t.ruleVersion} ~ '^[a-z0-9][a-z0-9.-]{0,39}$'`),
    check('venue_closure_decisions_witnesses_ck', sql`jsonb_typeof(${t.witnesses}) = 'array'`),
  ],
)

export const venueClosureState = pgTable(
  'venue_closure_state',
  {
    venueId: uuid('venue_id')
      .primaryKey()
      .references(() => venues.id, { onDelete: 'cascade' }),
    possiblyClosed: boolean('possibly_closed').notNull(),
    /** When the venue was flagged; set iff possiblyClosed. */
    since: tstz('since'),
    lastDecisionId: uuid('last_decision_id').notNull(),
    updatedAt: tstz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    // Named: the generated name is longer than Postgres's 63-byte limit.
    foreignKey({
      name: 'venue_closure_state_decision_fk',
      columns: [t.lastDecisionId],
      foreignColumns: [venueClosureDecisions.id],
    }),
    check('venue_closure_state_since_ck', sql`${t.possiblyClosed} = (${t.since} is not null)`),
  ],
)

export const VENUE_CLOSURE_TABLES = ['venue_closure_decisions', 'venue_closure_state'] as const
