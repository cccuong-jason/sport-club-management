import { objectRefsOf } from './judge'
import { and, asc, desc, eq, gt, inArray, isNull, lt, or, sql } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { llmJudgeVerdicts, venueFieldVerdicts } from '../../db/crawl-verification-schema'
import { crawlSnapshots } from '../../db/crawler-schema'
import { observations, venues } from '../../db/venue-schema'
import { withOpsRole } from '../../ops/repository/tx'
import { rowsOf, withVenueWriter, type VenueActor } from '../../venue-truth/repository/tx'
import type {
  EvidenceRef,
  FieldVerdictKind,
  JudgeAssessment,
  JudgeOverlay,
  VerifiedField,
} from '../../venue-truth/domain'
import { CrawlVerificationError } from './errors'
import type { SnapshotForText } from './judge'

/*
 * Operator reads of the corroboration projection and the judge's log (ADR 0045).
 */

export type FieldVerdictView = {
  field: VerifiedField
  factKey: string
  verdict: FieldVerdictKind
  value: unknown
  families: number
  rivalFamilies: number
  newestAt: string | null
  evidence: EvidenceRef[]
  judge: JudgeOverlay | null
  ruleVersion: string
  computedAt: string
}

export type JudgementView = {
  id: string
  runId: string
  field: string
  factKey: string
  answer: JudgeAssessment | 'not_enough_evidence' | null
  confidence: number | null
  candidateObservationId: string | null
  quotes: { snapshotKey: string; text: string }[]
  accepted: boolean
  rejectionReason: string | null
  observationId: string | null
  createdAt: string
}

export type VenueVerdictsView = {
  venueId: string
  status: string
  verdicts: FieldVerdictView[]
  judgements: JudgementView[]
}

/** A venue's verdicts and its latest judge answers. 404 for an unknown or merged venue id. */
export async function getVenueVerdicts(
  db: Database,
  venueId: string,
  opts: { judgements?: number } = {},
): Promise<VenueVerdictsView> {
  return withOpsRole(db, 'scm_ops_reader', async (tx) => {
    const [venue] = await tx
      .select({ id: venues.id, status: venues.status, mergedIntoId: venues.mergedIntoId })
      .from(venues)
      .where(eq(venues.id, venueId))
    if (!venue) throw new CrawlVerificationError('venue_not_found')
    const canonical = venue.mergedIntoId ?? venue.id
    const rows = await tx
      .select()
      .from(venueFieldVerdicts)
      .where(eq(venueFieldVerdicts.venueId, canonical))
    const judged = await tx
      .select()
      .from(llmJudgeVerdicts)
      .where(eq(llmJudgeVerdicts.venueId, canonical))
      .orderBy(desc(llmJudgeVerdicts.id))
      .limit(opts.judgements ?? 50)
    const order = [
      'existence',
      'status',
      'name',
      'location',
      'phone',
      'pitch_types',
      'price',
      'opening_hours',
      'sport',
    ]
    return {
      venueId: canonical,
      status: venue.status,
      verdicts: rows
        .map((r) => ({
          field: r.field as VerifiedField,
          factKey: r.factKey,
          verdict: r.verdict as FieldVerdictKind,
          value: r.value ?? null,
          families: r.families,
          rivalFamilies: r.rivalFamilies,
          newestAt: r.newestAt ? new Date(r.newestAt).toISOString() : null,
          evidence: r.evidence as EvidenceRef[],
          judge: (r.judge as JudgeOverlay | null) ?? null,
          ruleVersion: r.ruleVersion,
          computedAt: new Date(r.computedAt).toISOString(),
        }))
        .sort(
          (a, b) =>
            order.indexOf(a.field) - order.indexOf(b.field) || a.factKey.localeCompare(b.factKey),
        ),
      judgements: judged.map((j) => ({
        id: j.id,
        runId: j.runId,
        field: j.field,
        factKey: j.factKey,
        answer: j.answer as JudgementView['answer'],
        confidence: j.confidence,
        candidateObservationId: j.candidateObservationId,
        quotes: j.quotes as { snapshotKey: string; text: string }[],
        accepted: j.accepted,
        rejectionReason: j.rejectionReason,
        observationId: j.observationId,
        createdAt: new Date(j.createdAt).toISOString(),
      })),
    }
  })
}

export type VerdictCount = {
  field: VerifiedField
  verdict: FieldVerdictKind
  facts: number
  venues: number
}

/** How many facts (and venues) carry each verdict, per field, over live venues. */
export async function verdictDistribution(db: Database): Promise<VerdictCount[]> {
  return withOpsRole(db, 'scm_ops_reader', async (tx) => {
    const rows = await tx.execute(sql`
      select vfv.field, vfv.verdict, count(*)::int as facts, count(distinct vfv.venue_id)::int as venues
      from venue_field_verdicts vfv
      join venues v on v.id = vfv.venue_id and v.merged_into_id is null
      group by vfv.field, vfv.verdict
      order by vfv.field, vfv.verdict
    `)
    return rowsOf<VerdictCount>(rows).map((r) => ({
      ...r,
      facts: Number(r.facts),
      venues: Number(r.venues),
    }))
  })
}

/** Venues with a given verdict on a field (newest venue id first), for an operator's work list. */
export async function listVenuesByVerdict(
  db: Database,
  q: { field: string; verdict: string; limit?: number; before?: string },
): Promise<{ items: { venueId: string; facts: number }[]; nextCursor: string | null }> {
  const limit = q.limit ?? 50
  const rows = await withOpsRole(db, 'scm_ops_reader', (tx) =>
    tx
      .select({
        venueId: venueFieldVerdicts.venueId,
        facts: sql<number>`count(*)::int`,
      })
      .from(venueFieldVerdicts)
      .where(
        and(
          eq(venueFieldVerdicts.field, q.field),
          eq(venueFieldVerdicts.verdict, q.verdict),
          q.before ? lt(venueFieldVerdicts.venueId, q.before) : undefined,
        ),
      )
      .groupBy(venueFieldVerdicts.venueId)
      .orderBy(desc(venueFieldVerdicts.venueId))
      .limit(limit + 1),
  )
  const items = rows.slice(0, limit).map((r) => ({ venueId: r.venueId, facts: Number(r.facts) }))
  return { items, nextCursor: rows.length > limit ? items[items.length - 1]!.venueId : null }
}

export type VenueEvidence = {
  venueId: string
  name: string
  status: string
  observations: {
    id: string
    field: string
    factKey: string
    value: unknown
    source: string
    sourceRef: string
    sourceFamily: string
    observedAt: string
    evidenceKey: string | null
    evidenceHash: string | null
    assessment: string | null
  }[]
  snapshots: SnapshotForText[]
}

/**
 * Every live venue's observations, those of the venues merged into it included, and the metadata of the snapshots they cite, in venue id
 * order, for the golden-set dump and offline measurement (ADR 0045). As the venue writer.
 */
export async function* venueEvidence(
  db: Database,
  actor: VenueActor,
  opts: { batchSize?: number; venueIds?: readonly string[] } = {},
): AsyncGenerator<VenueEvidence> {
  const size = opts.batchSize ?? 200
  let after: string | null = null
  for (;;) {
    const batch: VenueEvidence[] = await withVenueWriter(db, actor, async (tx) => {
      const vs = await tx
        .select({ id: venues.id, name: venues.displayName, status: venues.status })
        .from(venues)
        .where(
          and(
            isNull(venues.mergedIntoId),
            after ? gt(venues.id, after) : undefined,
            opts.venueIds ? inArray(venues.id, [...opts.venueIds]) : undefined,
          ),
        )
        .orderBy(asc(venues.id))
        .limit(size)
      if (vs.length === 0) return []
      const ids = vs.map((v) => v.id)
      const obs = await tx
        .select({
          id: observations.id,
          venueId: sql<string>`coalesce(${venues.mergedIntoId}, ${venues.id})`,
          field: observations.field,
          factKey: observations.factKey,
          value: observations.value,
          source: observations.source,
          sourceRef: observations.sourceRef,
          sourceFamily: observations.sourceFamily,
          observedAt: observations.observedAt,
          evidenceKey: observations.evidenceKey,
          evidenceHash: observations.evidenceHash,
          assessment: observations.assessment,
        })
        .from(observations)
        .innerJoin(venues, eq(venues.id, observations.venueId))
        .where(or(inArray(venues.id, ids), inArray(venues.mergedIntoId, ids)))
        .orderBy(asc(observations.observedAt), asc(observations.id))
      const keys = [...new Set(obs.map((o) => o.evidenceKey).filter((k): k is string => !!k))]
      const snaps = keys.length
        ? await tx
            .select({
              key: crawlSnapshots.key,
              sha256: crawlSnapshots.sha256,
              source: crawlSnapshots.source,
              sourceRef: crawlSnapshots.sourceRef,
              url: crawlSnapshots.url,
              kind: crawlSnapshots.kind,
              contentType: crawlSnapshots.contentType,
              fetchedAt: crawlSnapshots.fetchedAt,
            })
            .from(crawlSnapshots)
            .where(inArray(crawlSnapshots.key, keys))
        : []
      const snapByKey = new Map(snaps.map((s) => [s.key, s]))
      return vs.map((v) => {
        const own = obs.filter((o) => o.venueId === v.id)
        const ownKeys = [...new Set(own.map((o) => o.evidenceKey).filter((k): k is string => !!k))]
        return {
          venueId: v.id,
          name: v.name,
          status: v.status,
          observations: own.map(({ venueId: _v, observedAt, ...o }) => ({
            ...o,
            observedAt: new Date(observedAt).toISOString(),
          })),
          snapshots: ownKeys
            .map((k) => snapByKey.get(k))
            .filter((s): s is NonNullable<typeof s> => !!s)
            .map((s) => ({
              ...s,
              fetchedAt: new Date(s.fetchedAt).toISOString(),
              objectRefs: objectRefsOf(own, s.key),
            })),
        }
      })
    })
    if (batch.length === 0) return
    yield* batch
    if (batch.length < size || opts.venueIds) return
    after = batch[batch.length - 1]!.venueId
  }
}
