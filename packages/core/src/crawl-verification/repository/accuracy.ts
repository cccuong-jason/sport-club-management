import type { SourceKind } from '@scm/contract'
import { and, asc, desc, eq, gt, gte, inArray, isNull, sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import { sourceAccuracy } from '../../db/crawl-verification-schema'
import { observations, venues } from '../../db/venue-schema'
import { withOpsRole } from '../../ops/repository/tx'
import { withVenueWriter, type VenueActor } from '../../venue-truth/repository/tx'
import {
  DEFAULT_VENUE_TRUTH_CONFIG,
  type CorroborationObservation,
  type VenueTruthConfig,
} from '../../venue-truth/domain'
import {
  aggregateAccuracy,
  DEFAULT_SOURCE_ACCURACY_CONFIG,
  leaveOneOut,
  localWeekStart,
  proposePriors,
  type Comparison,
  type SourceAccuracyConfig,
} from '../domain'
import { loadVenueTruthConfig, recordPriorProposals } from './priors'

/*
 * The weekly accuracy job (ADR 0045): leave-one-out precision of every source kind and
 * family per field over all live venues, stored per local week (a re-run of the same week
 * replaces that week's figures), then bounded prior proposals for operators to decide.
 */

/** Observations of a batch of canonical venues, members' observations included. */
export async function observationsOfVenues(
  tx: Tx,
  venueIds: readonly string[],
): Promise<Map<string, CorroborationObservation[]>> {
  const out = new Map<string, CorroborationObservation[]>(venueIds.map((id) => [id, []]))
  if (venueIds.length === 0) return out
  const canonical = sql<string>`coalesce(${venues.mergedIntoId}, ${venues.id})`
  const rows = await tx
    .select({
      venueId: canonical,
      id: observations.id,
      field: observations.field,
      factKey: observations.factKey,
      value: observations.value,
      source: observations.source,
      sourceRef: observations.sourceRef,
      observedAt: observations.observedAt,
      evidenceHash: observations.evidenceHash,
      reporterUserId: observations.reporterUserId,
      assessment: observations.assessment,
      extractorConfidence: observations.extractorConfidence,
    })
    .from(observations)
    .innerJoin(venues, eq(venues.id, observations.venueId))
    .where(inArray(canonical, [...venueIds]))
  for (const { venueId, ...o } of rows) out.get(venueId)?.push(o)
  return out
}

export type AccuracyRefreshResult = {
  periodStart: string
  venues: number
  comparisons: number
  rows: number
  proposals: number
}

export async function refreshSourceAccuracy(
  db: Database,
  actor: VenueActor,
  opts: {
    now?: Date
    config?: SourceAccuracyConfig
    /** The venue truth config approved priors are laid over (the config store's, ADR 0044). */
    base?: VenueTruthConfig
    batchSize?: number
    signal?: AbortSignal
  } = {},
): Promise<AccuracyRefreshResult> {
  const now = opts.now ?? new Date()
  const acc = opts.config ?? DEFAULT_SOURCE_ACCURACY_CONFIG
  const batchSize = opts.batchSize ?? 500
  const periodStart = localWeekStart(now, acc.timezone)
  const vt = await withVenueWriter(db, actor, (tx) =>
    loadVenueTruthConfig(tx, opts.base ?? DEFAULT_VENUE_TRUTH_CONFIG),
  )
  const comparisons: Comparison[] = []
  let venueCount = 0
  let after: string | null = null
  for (;;) {
    if (opts.signal?.aborted) throw new Error('aborted')
    const cursor: string | null = after
    const batch: Map<string, CorroborationObservation[]> = await withVenueWriter(
      db,
      actor,
      async (tx) => {
        const ids = await tx
          .select({ id: venues.id })
          .from(venues)
          .where(and(isNull(venues.mergedIntoId), cursor ? gt(venues.id, cursor) : undefined))
          .orderBy(asc(venues.id))
          .limit(batchSize)
        return observationsOfVenues(
          tx,
          ids.map((r) => r.id),
        )
      },
    )
    for (const obs of batch.values()) {
      venueCount++
      comparisons.push(...leaveOneOut(obs, now, vt, acc))
    }
    if (batch.size < batchSize) break
    after = [...batch.keys()].sort().at(-1)!
  }

  const rows = aggregateAccuracy(comparisons)
  const proposals = proposePriors(rows, vt, acc)
  const stored = await withVenueWriter(db, actor, async (tx) => {
    // The week's figures are replaced as a whole: a source that dropped out has no row.
    await tx
      .delete(sourceAccuracy)
      .where(
        and(
          eq(sourceAccuracy.periodStart, periodStart),
          eq(sourceAccuracy.methodVersion, acc.methodVersion),
        ),
      )
    if (rows.length > 0) {
      await tx.insert(sourceAccuracy).values(
        rows.map((r) => ({
          periodStart,
          level: r.level,
          subject: r.subject,
          sourceKind: r.sourceKind,
          field: r.field,
          agree: r.agree,
          disagree: r.disagree,
          precision: r.precision,
          methodVersion: acc.methodVersion,
          computedAt: now,
        })),
      )
    }
    return recordPriorProposals(tx, proposals, {
      periodStart,
      methodVersion: acc.methodVersion,
      now,
    })
  })
  return {
    periodStart,
    venues: venueCount,
    comparisons: comparisons.length,
    rows: rows.length,
    proposals: stored.length,
  }
}

export type AccuracyPoint = {
  periodStart: string
  level: 'kind' | 'family'
  subject: string
  sourceKind: SourceKind
  field: string
  agree: number
  disagree: number
  precision: number | null
  methodVersion: string
  computedAt: string
}

/** Accuracy over time, oldest week first within each subject and field. */
export async function listSourceAccuracy(
  db: Database,
  q: {
    level?: 'kind' | 'family'
    subject?: string
    field?: string
    from?: string
    limit?: number
  } = {},
): Promise<AccuracyPoint[]> {
  return withOpsRole(db, 'scm_ops_reader', async (tx) => {
    const rows = await tx
      .select()
      .from(sourceAccuracy)
      .where(
        and(
          q.level ? eq(sourceAccuracy.level, q.level) : undefined,
          q.subject ? eq(sourceAccuracy.subject, q.subject) : undefined,
          q.field ? eq(sourceAccuracy.field, q.field) : undefined,
          q.from ? gte(sourceAccuracy.periodStart, q.from) : undefined,
        ),
      )
      .orderBy(
        desc(sourceAccuracy.periodStart),
        asc(sourceAccuracy.level),
        asc(sourceAccuracy.subject),
        asc(sourceAccuracy.field),
      )
      .limit(q.limit ?? 500)
    return rows
      .map((r) => ({
        periodStart: r.periodStart,
        level: r.level as 'kind' | 'family',
        subject: r.subject,
        sourceKind: r.sourceKind as SourceKind,
        field: r.field,
        agree: r.agree,
        disagree: r.disagree,
        precision: r.precision,
        methodVersion: r.methodVersion,
        computedAt: new Date(r.computedAt).toISOString(),
      }))
      .sort(
        (a, b) =>
          a.level.localeCompare(b.level) ||
          a.subject.localeCompare(b.subject) ||
          a.field.localeCompare(b.field) ||
          a.periodStart.localeCompare(b.periodStart),
      )
  })
}
