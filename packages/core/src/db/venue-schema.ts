import {
  observationField,
  sourceKind,
  VenueStatus,
  VerificationOutcome,
  VerificationTaskKind,
  VerificationTaskStatus,
} from '@scm/contract'
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  check,
  customType,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { jsonb } from './json'
import { users } from './schema'

/*
 * Venue truth (Phase 1). Venue data is global, not club-owned: no club_id. Reads are
 * public (role scm_app may SELECT the public tables); writes go through the role
 * scm_venue_writer only (service and operators). See ADR 0015 and the RLS migration.
 *
 * `observations` is append-only: scm_venue_writer may INSERT and SELECT, never UPDATE or
 * DELETE. Everything else is derived from it and can be recomputed.
 */

type Tuple<T extends string> = [T, ...T[]]
const values = <T extends string>(e: { options: readonly T[] }) => e.options as unknown as Tuple<T>

export const venueSourceKindEnum = pgEnum('venue_source_kind', values(sourceKind))
export const observationFieldEnum = pgEnum('observation_field', values(observationField))
export const venueStatusEnum = pgEnum('venue_status', values(VenueStatus))
export const verificationTaskKindEnum = pgEnum(
  'verification_task_kind',
  values(VerificationTaskKind),
)
export const verificationTaskStatusEnum = pgEnum(
  'verification_task_status',
  values(VerificationTaskStatus),
)
export const verificationOutcomeEnum = pgEnum('verification_outcome', values(VerificationOutcome))
export const resolutionReviewStatusEnum = pgEnum('resolution_review_status', [
  'open',
  'matched',
  'new',
  'dismissed',
])

/**
 * PostGIS geography(Point, 4326). Written and read through SQL (ST_MakePoint, ST_X/ST_Y).
 * drizzle-kit quotes types it does not know ("geography(Point,4326)"), which Postgres
 * rejects: after `pnpm db:generate`, unquote it in the generated SQL.
 */
const geographyPoint = customType<{ data: string; driverData: string }>({
  dataType: () => 'geography(Point,4326)',
})

const id = () => uuid('id').primaryKey().defaultRandom()
const tstz = (name: string) => timestamp(name, { withTimezone: true })
const createdAt = () => tstz('created_at').notNull().defaultNow()
const updatedAt = () =>
  tstz('updated_at')
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date())

export const venues = pgTable(
  'venues',
  {
    id: id(),
    slug: text('slug').notNull(),
    /** Cache of the `name` fact. */
    displayName: text('display_name').notNull(),
    /** normalizeVenueName(displayName), for matching. */
    nameKey: text('name_key').notNull().default(''),
    /**
     * Where displayName comes from (ADR 0040): `observed` (a source's name) or `generated`
     * (nobody named the venue: displayName is empty and nameLabel holds the label). A cache
     * like displayName, recomputed from observations and the references' labels.
     */
    nameSource: text('name_source').notNull().default('observed'),
    /** The generated label `{key, params}` (contract GeneratedNameLabel); set iff generated. */
    nameLabel: jsonb('name_label'),
    /** Cache of the `location` fact. */
    location: geographyPoint('location'),
    status: venueStatusEnum('status').notNull().default('unverified'),
    /** venueConfidence() over the key facts. */
    confidence: real('confidence').notNull().default(0),
    /** How much players want this venue (feeds verification priority). */
    demandWeight: real('demand_weight').notNull().default(1),
    /** Failed contact attempts in a row (Zalo inquiries). */
    phoneUnreachableCount: integer('phone_unreachable_count').notNull().default(0),
    /** A verified owner claim exists (maintained by venue verification, ADR 0028). */
    ownerClaimed: boolean('owner_claimed').notNull().default(false),
    /**
     * A source off probation witnesses the venue (ADR 0048). False: only sources on probation
     * know it; operators see it, search, pages and sitemaps do not. Set by every recompute.
     */
    publishable: boolean('publishable').notNull().default(true),
    lastVerifiedAt: tstz('last_verified_at'),
    lastActivityAt: tstz('last_activity_at'),
    /**
     * The canonical venue this one was merged into (ADR 0037). A projection of
     * venue_merge_events, rebuilt from it; null for a live venue.
     */
    mergedIntoId: uuid('merged_into_id').references((): AnyPgColumn => venues.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('venues_slug_key').on(t.slug),
    // Recompute reads a canonical venue's members; merges re-point chains.
    index('venues_merged_into_idx')
      .on(t.mergedIntoId)
      .where(sql`${t.mergedIntoId} is not null`),
    check('venues_merged_into_ck', sql`${t.mergedIntoId} is null or ${t.mergedIntoId} <> ${t.id}`),
    index('venues_location_gist').using('gist', t.location),
    index('venues_status_idx').on(t.status),
    check('venues_confidence_ck', sql`${t.confidence} >= 0 and ${t.confidence} <= 1`),
    check('venues_demand_ck', sql`${t.demandWeight} > 0`),
    check('venues_unreachable_ck', sql`${t.phoneUnreachableCount} >= 0`),
    check('venues_name_source_ck', sql`${t.nameSource} in ('observed', 'generated')`),
    check(
      'venues_name_label_ck',
      sql`(${t.nameSource} = 'generated') = (${t.nameLabel} is not null)
        and (${t.nameSource} = 'observed' or ${t.displayName} = '')`,
    ),
  ],
)

/** Which external references point at which venue. One reference, one venue. */
export const venueSources = pgTable(
  'venue_sources',
  {
    id: id(),
    venueId: uuid('venue_id')
      .notNull()
      .references(() => venues.id, { onDelete: 'cascade' }),
    source: venueSourceKindEnum('source').notNull(),
    sourceRef: text('source_ref').notNull(),
    sourceFamily: text('source_family').notNull(),
    firstSeenAt: createdAt(),
    lastFetchedAt: tstz('last_fetched_at').notNull(),
    /**
     * The generated label this reference gave an unnamed venue (ADR 0040), as of its latest
     * candidate; null once the reference names the venue (or never had a label).
     */
    nameLabel: jsonb('name_label'),
  },
  (t) => [
    unique('venue_sources_source_ref_key').on(t.source, t.sourceRef),
    index('venue_sources_venue_idx').on(t.venueId),
  ],
)

/** Append-only log of everything any source said about a venue. */
export const observations = pgTable(
  'observations',
  {
    id: id(),
    venueId: uuid('venue_id')
      .notNull()
      .references(() => venues.id),
    field: observationFieldEnum('field').notNull(),
    /** Splits multi-valued fields into facts (price slot, photo); '' otherwise. */
    factKey: text('fact_key').notNull().default(''),
    value: jsonb('value').notNull(),
    /** sha256 of the canonical JSON value. */
    valueHash: text('value_hash').notNull(),
    source: venueSourceKindEnum('source').notNull(),
    sourceRef: text('source_ref').notNull(),
    sourceFamily: text('source_family').notNull(),
    observedAt: tstz('observed_at').notNull(),
    fetchedAt: tstz('fetched_at').notNull(),
    evidenceKey: text('evidence_key'),
    evidenceHash: text('evidence_hash'),
    extractor: text('extractor'),
    extractorConfidence: real('extractor_confidence'),
    reporterUserId: uuid('reporter_user_id').references(() => users.id, { onDelete: 'set null' }),
    weight: real('weight').notNull().default(1),
    /**
     * LLM judge observations only (ADR 0045): what the judge found about `value` in the
     * cited snapshots (supported, contradicted, outdated). Null for every other source.
     */
    assessment: text('assessment'),
    /**
     * Registry id of the crawl source that produced it (crawl_sources.id, ADR 0048); null for
     * observations from players, owners, operators and anything older. Not a foreign key: the
     * log outlives registry rows.
     */
    origin: text('origin'),
    createdAt: createdAt(),
  },
  (t) => [
    unique('observations_idempotency_key').on(
      t.source,
      t.sourceRef,
      t.field,
      t.observedAt,
      t.valueHash,
    ),
    index('observations_venue_field_idx').on(t.venueId, t.field, t.factKey),
    index('observations_field_value_idx').on(t.field, t.valueHash),
    check(
      'observations_extractor_confidence_ck',
      sql`${t.extractorConfidence} is null or (${t.extractorConfidence} >= 0 and ${t.extractorConfidence} <= 1)`,
    ),
    check('observations_weight_ck', sql`${t.weight} >= 0`),
    // Compared as text: a CHECK may not use an enum value added in the same migration.
    check(
      'observations_assessment_ck',
      sql`(${t.assessment} is null) = (${t.source}::text <> 'llm_assessment') and (${t.assessment} is null or ${t.assessment} in ('supported', 'contradicted', 'outdated'))`,
    ),
  ],
)

/** The computed truth per venue, field and fact key. Derived; recomputed from observations. */
export const venueFacts = pgTable(
  'venue_facts',
  {
    venueId: uuid('venue_id')
      .notNull()
      .references(() => venues.id, { onDelete: 'cascade' }),
    field: observationFieldEnum('field').notNull(),
    factKey: text('fact_key').notNull().default(''),
    value: jsonb('value').notNull(),
    confidence: real('confidence').notNull(),
    lastVerifiedAt: tstz('last_verified_at'),
    supportingSources: integer('supporting_sources').notNull(),
    conflicting: boolean('conflicting').notNull().default(false),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'venue_facts_pk', columns: [t.venueId, t.field, t.factKey] }),
    index('venue_facts_field_idx').on(t.field),
    check('venue_facts_confidence_ck', sql`${t.confidence} >= 0 and ${t.confidence} <= 1`),
    check('venue_facts_sources_ck', sql`${t.supportingSources} >= 0`),
  ],
)

export const verificationTasks = pgTable(
  'verification_tasks',
  {
    id: id(),
    venueId: uuid('venue_id')
      .notNull()
      .references(() => venues.id, { onDelete: 'cascade' }),
    kind: verificationTaskKindEnum('kind').notNull(),
    /** The fact to check; null = the venue as a whole. */
    field: observationFieldEnum('field'),
    /** `field` as text, '' for the whole venue: one active task per venue, kind and scope. */
    scope: text('scope').notNull().default(''),
    status: verificationTaskStatusEnum('status').notNull().default('open'),
    priority: real('priority').notNull(),
    createdBy: text('created_by').notNull(),
    claimedBy: text('claimed_by'),
    claimedAt: tstz('claimed_at'),
    claimExpiresAt: tstz('claim_expires_at'),
    outcome: verificationOutcomeEnum('outcome'),
    completedAt: tstz('completed_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('verification_tasks_active_key')
      .on(t.venueId, t.kind, t.scope)
      .where(sql`${t.status} in ('open', 'claimed')`),
    index('verification_tasks_queue_idx').on(t.status, t.priority),
    check('verification_tasks_priority_ck', sql`${t.priority} >= 0`),
    check('verification_tasks_scope_ck', sql`${t.scope} = coalesce(${t.field}::text, '')`),
  ],
)

/** Candidates that might be a known venue; held until an operator (or a judge) decides. */
export const resolutionReviews = pgTable(
  'resolution_reviews',
  {
    id: id(),
    source: venueSourceKindEnum('source').notNull(),
    sourceRef: text('source_ref').notNull(),
    /** The full VenueCandidate, replayed once decided. */
    candidate: jsonb('candidate').notNull(),
    candidateVenueIds: uuid('candidate_venue_ids').array().notNull(),
    /** MatchScore[] from matchCandidate(). */
    scores: jsonb('scores').notNull(),
    status: resolutionReviewStatusEnum('status').notNull().default('open'),
    decidedBy: text('decided_by'),
    decidedVenueId: uuid('decided_venue_id').references(() => venues.id),
    decidedAt: tstz('decided_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('resolution_reviews_open_key')
      .on(t.source, t.sourceRef)
      .where(sql`${t.status} = 'open'`),
  ],
)

/** Global (not club-owned) venue tables. The RLS migration covers each of them. */
export const GLOBAL_VENUE_TABLES = [
  'venues',
  'venue_sources',
  'observations',
  'venue_facts',
  'verification_tasks',
  'resolution_reviews',
] as const

/** Readable by the public role (scm_app). The rest is internal. */
export const PUBLIC_VENUE_TABLES = ['venues', 'venue_sources', 'venue_facts'] as const
