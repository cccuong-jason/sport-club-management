import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'
import { jsonb } from './json'
import { uuidv7 } from './uuidv7'
import { observations, venues } from './venue-schema'

/*
 * Crawl-only verification (ADR 0045). Global venue data like venue-schema.ts: no club data.
 * Written as scm_venue_writer (the venue truth recompute, the judge and accuracy jobs, the
 * operator's prior decisions through the API), read by operators as scm_ops_reader. Kinds are
 * text with a CHECK, keys UUIDv7, times timestamptz in UTC, money as integer micro-dollars.
 *
 *   venue_field_verdicts     projection: the corroboration verdict per venue, field and fact
 *                            key, rewritten by every recompute of the venue (rebuildable).
 *   llm_judge_runs           run log of the judge: counts, tokens, cost, stop reason.
 *   llm_judge_cache          the model's raw answer per (prompt version, model, request
 *                            hash): a repeated request is answered from here, for free.
 *   llm_judge_verdicts       append-only: every per-field answer of the judge, accepted or
 *                            rejected (with the reason), and the observation it became.
 *   llm_judge_budget_days    the daily token and cost ledger (local day), the hard stop.
 *   source_accuracy          precision per source (kind or family) and field per week,
 *                            leave-one-out against corroborated facts and first-hand sources.
 *   source_prior_proposals   proposed prior changes (bounded steps), append-only.
 *   source_prior_decisions   an operator's approve/reject per proposal, append-only.
 *   source_priors_applied    projection: the approved prior per (source kind, field).
 */

const tstz = (name: string) => timestamp(name, { withTimezone: true })
const uuid7 = (name: string) => uuid(name).$defaultFn(() => uuidv7())
const inList = (col: string, values: readonly string[]) =>
  sql.raw(`${col} in (${values.map((v) => `'${v}'`).join(', ')})`)

export const VERDICT_FIELDS = [
  'existence',
  'status',
  'name',
  'location',
  'phone',
  'pitch_types',
  'price',
  'opening_hours',
  'sport',
] as const
export const VERDICT_KINDS = ['corroborated', 'single_source', 'conflicting', 'stale'] as const
export const JUDGE_RUN_STATUSES = [
  'running',
  'succeeded',
  'stopped',
  'failed',
  'not_configured',
] as const
export const JUDGE_ANSWERS = [
  'supported',
  'contradicted',
  'outdated',
  'not_enough_evidence',
] as const
export const ACCURACY_LEVELS = ['kind', 'family'] as const
export const PRIOR_DECISIONS = ['approved', 'rejected'] as const
/** The assessments that become observations (not_enough_evidence stays in the log only). */
export const OBSERVED_ASSESSMENTS = ['supported', 'contradicted', 'outdated'] as const

export const venueFieldVerdicts = pgTable(
  'venue_field_verdicts',
  {
    venueId: uuid('venue_id')
      .notNull()
      .references(() => venues.id, { onDelete: 'cascade' }),
    field: text('field').notNull(),
    factKey: text('fact_key').notNull().default(''),
    verdict: text('verdict').notNull(),
    /** The leading value (null for existence). */
    value: jsonb('value'),
    families: integer('families').notNull(),
    rivalFamilies: integer('rival_families').notNull(),
    newestAt: tstz('newest_at'),
    /** Evidence observations: id, source, family, value, time, role. */
    evidence: jsonb('evidence').notNull(),
    /** The newest judge assessment after every source statement, if any. */
    judge: jsonb('judge'),
    ruleVersion: text('rule_version').notNull(),
    computedAt: tstz('computed_at').notNull(),
  },
  (t) => [
    primaryKey({ name: 'venue_field_verdicts_pk', columns: [t.venueId, t.field, t.factKey] }),
    // Distribution reports and the judge's work list (conflicting / stale / single source).
    index('venue_field_verdicts_verdict_idx').on(t.verdict, t.field),
    check('venue_field_verdicts_field_ck', inList('field', VERDICT_FIELDS)),
    check('venue_field_verdicts_verdict_ck', inList('verdict', VERDICT_KINDS)),
    check('venue_field_verdicts_families_ck', sql`${t.families} >= 0 and ${t.rivalFamilies} >= 0`),
    check(
      'venue_field_verdicts_conflict_ck',
      sql`(${t.verdict} = 'conflicting') = (${t.rivalFamilies} > 0 or (${t.field} = 'existence' and ${t.verdict} = 'conflicting'))`,
    ),
  ],
)

export const llmJudgeRuns = pgTable(
  'llm_judge_runs',
  {
    id: uuid7('id').primaryKey(),
    status: text('status').notNull(),
    /** budget_tokens, budget_cost, deadline, lease_lost; null when the run did all its work. */
    stopReason: text('stop_reason'),
    errorCode: text('error_code'),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    promptVersion: text('prompt_version').notNull(),
    trigger: text('trigger').notNull(),
    venuesConsidered: integer('venues_considered').notNull().default(0),
    calls: integer('calls').notNull().default(0),
    cacheHits: integer('cache_hits').notNull().default(0),
    accepted: integer('accepted').notNull().default(0),
    rejected: integer('rejected').notNull().default(0),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    costMicros: bigint('cost_micros', { mode: 'number' }).notNull().default(0),
    startedAt: tstz('started_at').notNull(),
    finishedAt: tstz('finished_at'),
  },
  (t) => [
    check('llm_judge_runs_status_ck', inList('status', JUDGE_RUN_STATUSES)),
    check('llm_judge_runs_finished_ck', sql`(${t.status} = 'running') = (${t.finishedAt} is null)`),
    check(
      'llm_judge_runs_counts_ck',
      sql`${t.venuesConsidered} >= 0 and ${t.calls} >= 0 and ${t.cacheHits} >= 0 and ${t.accepted} >= 0 and ${t.rejected} >= 0 and ${t.inputTokens} >= 0 and ${t.outputTokens} >= 0 and ${t.costMicros} >= 0`,
    ),
  ],
)

export const llmJudgeCache = pgTable(
  'llm_judge_cache',
  {
    /** sha256 of (prompt version, model, canonical request). */
    key: text('key').primaryKey(),
    promptVersion: text('prompt_version').notNull(),
    model: text('model').notNull(),
    /** The model's structured answer as returned (validated again on every use). */
    response: jsonb('response').notNull(),
    inputTokens: integer('input_tokens').notNull(),
    outputTokens: integer('output_tokens').notNull(),
    createdAt: tstz('created_at').notNull(),
  },
  (t) => [
    check('llm_judge_cache_key_ck', sql`${t.key} ~ '^[0-9a-f]{64}$'`),
    check('llm_judge_cache_tokens_ck', sql`${t.inputTokens} >= 0 and ${t.outputTokens} >= 0`),
  ],
)

export const llmJudgeVerdicts = pgTable(
  'llm_judge_verdicts',
  {
    id: uuid7('id').primaryKey(),
    runId: uuid('run_id')
      .notNull()
      .references(() => llmJudgeRuns.id),
    venueId: uuid('venue_id')
      .notNull()
      .references(() => venues.id),
    field: text('field').notNull(),
    factKey: text('fact_key').notNull(),
    cacheKey: text('cache_key').notNull(),
    /** The candidate (observation) the answer is about; null for not_enough_evidence. */
    candidateObservationId: uuid('candidate_observation_id'),
    answer: text('answer'),
    confidence: real('confidence'),
    /** [{ snapshotKey, text }] as the model cited them. */
    quotes: jsonb('quotes').notNull(),
    accepted: boolean('accepted').notNull(),
    rejectionReason: text('rejection_reason'),
    /** The llm_assessment observation an accepted answer became (not for not_enough_evidence). */
    observationId: uuid('observation_id').references(() => observations.id),
    createdAt: tstz('created_at').notNull(),
  },
  (t) => [
    index('llm_judge_verdicts_venue_idx').on(t.venueId, t.id),
    index('llm_judge_verdicts_run_idx').on(t.runId),
    check(
      'llm_judge_verdicts_answer_ck',
      sql.raw(`answer is null or answer in (${JUDGE_ANSWERS.map((a) => `'${a}'`).join(', ')})`),
    ),
    check(
      'llm_judge_verdicts_accepted_ck',
      sql`${t.accepted} = (${t.rejectionReason} is null) and (not ${t.accepted} or ${t.answer} is not null)`,
    ),
    check(
      'llm_judge_verdicts_confidence_ck',
      sql`${t.confidence} is null or (${t.confidence} >= 0 and ${t.confidence} <= 1)`,
    ),
    check(
      'llm_judge_verdicts_observation_ck',
      sql`${t.observationId} is null or (${t.accepted} and ${t.answer} <> 'not_enough_evidence')`,
    ),
  ],
)

export const llmJudgeBudgetDays = pgTable(
  'llm_judge_budget_days',
  {
    /** Local day in Asia/Ho_Chi_Minh. */
    day: date('day', { mode: 'string' }).primaryKey(),
    /** Used plus reserved by calls in flight. */
    tokens: bigint('tokens', { mode: 'number' }).notNull().default(0),
    costMicros: bigint('cost_micros', { mode: 'number' }).notNull().default(0),
    calls: integer('calls').notNull().default(0),
    updatedAt: tstz('updated_at').notNull(),
  },
  (t) => [
    check(
      'llm_judge_budget_days_ck',
      sql`${t.tokens} >= 0 and ${t.costMicros} >= 0 and ${t.calls} >= 0`,
    ),
  ],
)

export const sourceAccuracy = pgTable(
  'source_accuracy',
  {
    id: uuid7('id').primaryKey(),
    /** Monday of the local week the figures are for. */
    periodStart: date('period_start', { mode: 'string' }).notNull(),
    level: text('level').notNull(),
    /** The source kind (level kind) or family (a host, a social target; level family). */
    subject: text('subject').notNull(),
    sourceKind: text('source_kind').notNull(),
    field: text('field').notNull(),
    agree: integer('agree').notNull(),
    disagree: integer('disagree').notNull(),
    /** agree / (agree + disagree); null without comparisons. */
    precision: real('precision'),
    methodVersion: text('method_version').notNull(),
    computedAt: tstz('computed_at').notNull(),
  },
  (t) => [
    unique('source_accuracy_period_key').on(
      t.periodStart,
      t.level,
      t.subject,
      t.field,
      t.methodVersion,
    ),
    // Series of one subject over time.
    index('source_accuracy_subject_idx').on(t.level, t.subject, t.periodStart),
    check('source_accuracy_level_ck', inList('level', ACCURACY_LEVELS)),
    check('source_accuracy_counts_ck', sql`${t.agree} >= 0 and ${t.disagree} >= 0`),
    check(
      'source_accuracy_precision_ck',
      sql`(${t.precision} is null) = (${t.agree} + ${t.disagree} = 0) and (${t.precision} is null or (${t.precision} >= 0 and ${t.precision} <= 1))`,
    ),
  ],
)

export const sourcePriorProposals = pgTable(
  'source_prior_proposals',
  {
    id: uuid7('id').primaryKey(),
    sourceKind: text('source_kind').notNull(),
    field: text('field').notNull(),
    /** The prior in force when proposed (default or applied). */
    currentPrior: real('current_prior').notNull(),
    proposedPrior: real('proposed_prior').notNull(),
    precision: real('precision').notNull(),
    samples: integer('samples').notNull(),
    periodStart: date('period_start', { mode: 'string' }).notNull(),
    methodVersion: text('method_version').notNull(),
    createdAt: tstz('created_at').notNull(),
  },
  (t) => [
    // The newest proposal per key decides which ones are still pending.
    index('source_prior_proposals_key_idx').on(t.sourceKind, t.field, t.id),
    unique('source_prior_proposals_period_key').on(
      t.sourceKind,
      t.field,
      t.periodStart,
      t.methodVersion,
    ),
    check(
      'source_prior_proposals_range_ck',
      sql`${t.currentPrior} between 0 and 1 and ${t.proposedPrior} between 0 and 1 and ${t.precision} between 0 and 1 and ${t.samples} > 0`,
    ),
    check('source_prior_proposals_change_ck', sql`${t.proposedPrior} <> ${t.currentPrior}`),
  ],
)

export const sourcePriorDecisions = pgTable(
  'source_prior_decisions',
  {
    id: uuid7('id').primaryKey(),
    proposalId: uuid('proposal_id')
      .notNull()
      .references(() => sourcePriorProposals.id),
    decision: text('decision').notNull(),
    /** `operator:<id>` from the internal token. */
    decidedBy: text('decided_by').notNull(),
    note: text('note'),
    decidedAt: tstz('decided_at').notNull(),
  },
  (t) => [
    unique('source_prior_decisions_proposal_key').on(t.proposalId),
    check('source_prior_decisions_decision_ck', inList('decision', PRIOR_DECISIONS)),
    check('source_prior_decisions_note_ck', sql`${t.note} is null or length(${t.note}) <= 500`),
  ],
)

export const sourcePriorsApplied = pgTable(
  'source_priors_applied',
  {
    sourceKind: text('source_kind').notNull(),
    field: text('field').notNull(),
    prior: real('prior').notNull(),
    proposalId: uuid('proposal_id')
      .notNull()
      .references(() => sourcePriorProposals.id),
    appliedAt: tstz('applied_at').notNull(),
  },
  (t) => [
    primaryKey({ name: 'source_priors_applied_pk', columns: [t.sourceKind, t.field] }),
    check('source_priors_applied_prior_ck', sql`${t.prior} between 0 and 1`),
  ],
)

/**
 * Sites one organisation runs, found in the data (ADR 0048): hosts printing a common site
 * phone. Rebuilt by the nightly recompute (rebuildable projection); owner groups from the
 * config and the brand and mirror rules need no rows. Numbers are stored hashed.
 */
export const sourceSiteLinks = pgTable(
  'source_site_links',
  {
    siteA: text('site_a').notNull(),
    siteB: text('site_b').notNull(),
    reason: text('reason').notNull(),
    /** sha256 of the E.164 number that links them. */
    phoneHash: text('phone_hash'),
    refreshedAt: tstz('refreshed_at').notNull(),
  },
  (t) => [
    primaryKey({ name: 'source_site_links_pk', columns: [t.siteA, t.siteB] }),
    check('source_site_links_reason_ck', sql`${t.reason} in ('site_phone')`),
  ],
)
