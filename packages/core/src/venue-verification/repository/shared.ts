import {
  observationInput,
  type InquiryChannel,
  type ObservationField,
  type ObservationInput,
  type SourceKind,
  type VenueStatus,
  type VerificationEventKind,
  type VerificationOutcome,
} from '@scm/contract'
import { and, desc, eq, inArray, notExists, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { verificationEvents, verificationEvidence } from '../../db/venue-verification-schema'
import { observations, venueFacts, venues, verificationTasks } from '../../db/venue-schema'
import { DomainError } from '../../domain/context'
import { notFound } from '../../repositories/guards'
import { DEFAULT_VENUE_TRUTH_CONFIG, type VenueTruthConfig } from '../../venue-truth/domain'
// The venue truth service surface this domain uses: append observations, recompute a venue.
import { insertObservations } from '../../venue-truth/repository/ingest'
import { recomputeVenue } from '../../venue-truth/repository/truth'
import { actorLabel, type VerificationActor } from './tx'

export type Subject = { inquiryId: string } | { claimId: string } | { reportId: string }

const subjectColumns = (s: Subject) => ({
  inquiryId: 'inquiryId' in s ? s.inquiryId : null,
  claimId: 'claimId' in s ? s.claimId : null,
  reportId: 'reportId' in s ? s.reportId : null,
})

export type EventInput = {
  venueId: string
  subject: Subject
  kind: VerificationEventKind
  actor: VerificationActor
  userId?: string | null
  statusFrom?: string | null
  statusTo?: string | null
  payload?: Record<string, unknown>
  idempotencyKey?: string | null
  occurredAt: Date
}

/** Appends an event. With an idempotency key, a replay inserts nothing and returns null. */
export async function appendEvent(tx: Tx, e: EventInput): Promise<string | null> {
  const [row] = await tx
    .insert(verificationEvents)
    .values({
      venueId: e.venueId,
      ...subjectColumns(e.subject),
      userId: e.userId ?? null,
      kind: e.kind,
      actor: actorLabel(e.actor),
      statusFrom: e.statusFrom ?? null,
      statusTo: e.statusTo ?? null,
      payload: e.payload ?? {},
      idempotencyKey: e.idempotencyKey ?? null,
      occurredAt: e.occurredAt,
    })
    .onConflictDoNothing()
    .returning({ id: verificationEvents.id })
  return row?.id ?? null
}

export type VenueRow = {
  id: string
  slug: string
  displayName: string
  status: VenueStatus
  confidence: number
  demandWeight: number
  phoneUnreachableCount: number
  lastVerifiedAt: Date | null
}

const venueColumns = {
  id: venues.id,
  slug: venues.slug,
  displayName: venues.displayName,
  status: venues.status,
  confidence: venues.confidence,
  demandWeight: venues.demandWeight,
  phoneUnreachableCount: venues.phoneUnreachableCount,
  lastVerifiedAt: venues.lastVerifiedAt,
}

export async function venueBySlug(tx: Tx, slug: string): Promise<VenueRow> {
  const [v] = await tx.select(venueColumns).from(venues).where(eq(venues.slug, slug))
  if (!v) throw notFound('Venue')
  return v
}

export async function venueById(tx: Tx, id: string): Promise<VenueRow> {
  const [v] = await tx.select(venueColumns).from(venues).where(eq(venues.id, id))
  if (!v) throw notFound('Venue')
  return v
}

/**
 * The venue's listed contact for a channel, from its computed facts: Zalo prefers the
 * `zalo` fact and falls back to the phone (a Zalo account is a phone number); SMS and
 * calls use the phone. Null when the venue lists none.
 */
export async function venueContact(
  tx: Tx,
  venueId: string,
  channel: InquiryChannel,
): Promise<string | null> {
  const fields: ObservationField[] = channel === 'zalo' ? ['zalo', 'phone'] : ['phone']
  const rows = await tx
    .select({ field: venueFacts.field, value: venueFacts.value, confidence: venueFacts.confidence })
    .from(venueFacts)
    .where(and(eq(venueFacts.venueId, venueId), inArray(venueFacts.field, fields)))
    .orderBy(desc(venueFacts.confidence))
  for (const f of fields) {
    const hit = rows.find((r) => r.field === f && typeof r.value === 'string')
    if (hit) return hit.value as string
  }
  return null
}

export type AnswerInput = { field: ObservationField; value: unknown; confidence?: number | null }

export type ObservationMeta = {
  source: SourceKind
  sourceRef: string
  observedAt: Date
  fetchedAt: Date
  extractor: string | null
  reporterUserId?: string | null
  weight?: number
}

/**
 * Validates answers against the ingest contract (refusing with `validation_failed` and
 * the path), appends them as observations (idempotent), and links every observation of
 * this source ref to the subject as evidence. Returns the fields that got new rows.
 */
export async function recordObservations(
  tx: Tx,
  venueId: string,
  answers: readonly AnswerInput[],
  meta: ObservationMeta,
  subject: Subject,
): Promise<ObservationField[]> {
  if (answers.length === 0) return []
  const parsed: ObservationInput[] = answers.map((a, i) => {
    const r = observationInput.safeParse({
      field: a.field,
      value: a.value,
      source: meta.source,
      sourceRef: meta.sourceRef,
      observedAt: meta.observedAt.toISOString(),
      fetchedAt: meta.fetchedAt.toISOString(),
      evidenceKey: null,
      extractor: meta.extractor,
      extractorConfidence: a.confidence ?? null,
    })
    if (!r.success) {
      throw new DomainError(
        'validation_failed',
        `Invalid answer at answers.${i}.${r.error.issues[0]!.path.join('.')}`,
      )
    }
    return r.data
  })
  const inserted = await insertObservations(
    tx,
    venueId,
    parsed,
    meta.reporterUserId ?? null,
    meta.weight ?? 1,
  )
  await linkEvidence(tx, venueId, meta.source, meta.sourceRef, subject)
  return inserted
}

async function linkEvidence(
  tx: Tx,
  venueId: string,
  source: SourceKind,
  sourceRef: string,
  subject: Subject,
) {
  const rows = await tx
    .select({ id: observations.id })
    .from(observations)
    .where(
      and(
        eq(observations.venueId, venueId),
        eq(observations.source, source),
        eq(observations.sourceRef, sourceRef),
        notExists(
          tx
            .select({ one: sql`1` })
            .from(verificationEvidence)
            .where(eq(verificationEvidence.observationId, observations.id)),
        ),
      ),
    )
  if (rows.length === 0) return
  await tx
    .insert(verificationEvidence)
    .values(rows.map((r) => ({ observationId: r.id, ...subjectColumns(subject) })))
    .onConflictDoNothing()
}

/** Recomputes the venue's facts (of `fields`, or none) and always its status. */
export async function recompute(
  tx: Tx,
  venueId: string,
  now: Date,
  fields: readonly ObservationField[],
  config: VenueTruthConfig = DEFAULT_VENUE_TRUTH_CONFIG,
) {
  return recomputeVenue(tx, venueId, now, { fields: [...new Set(fields)], config })
}

/**
 * Contact reachability: a wrong number or an exhausted inquiry counts one failure; an
 * answer resets the count (ADR 0014: three in a row make the venue `possibly_closed`).
 */
export async function setUnreachable(tx: Tx, venueId: string, change: 'increment' | 'reset') {
  await tx
    .update(venues)
    .set({
      phoneUnreachableCount:
        change === 'increment' ? sql`${venues.phoneUnreachableCount} + 1` : sql`0`,
    })
    .where(eq(venues.id, venueId))
}

/** Marks a verify-queue task done with an outcome (no-op for finished tasks). */
export async function finishTask(
  tx: Tx,
  taskId: string | null,
  outcome: VerificationOutcome,
  now: Date,
) {
  if (!taskId) return
  await tx
    .update(verificationTasks)
    .set({ status: 'done', outcome, completedAt: now, updatedAt: now })
    .where(
      and(eq(verificationTasks.id, taskId), inArray(verificationTasks.status, ['open', 'claimed'])),
    )
}

/** Keeps a task claimed by `holder` until `until` (an inquiry waits for a reply or a retry). */
export async function holdTask(
  tx: Tx,
  taskId: string | null,
  holder: string,
  until: Date,
  now: Date,
) {
  if (!taskId) return
  await tx
    .update(verificationTasks)
    .set({
      status: 'claimed',
      claimedBy: holder,
      claimedAt: now,
      claimExpiresAt: until,
      updatedAt: now,
    })
    .where(
      and(eq(verificationTasks.id, taskId), inArray(verificationTasks.status, ['open', 'claimed'])),
    )
}

export const iso = (d: Date | string | null | undefined): string | null =>
  d === null || d === undefined ? null : new Date(d).toISOString()

/** The caller's clock (`opts.now`), or the wall clock. */
export const clock = (opts: { now?: Date | undefined }): Date => opts.now ?? new Date()
