import {
  observationInput,
  type ClaimVerificationInput,
  type CompleteVerificationInput,
  type EnqueueVerificationInput,
  type ObservationInput,
  type SourceKind,
  type VerificationTask,
  type VerificationTaskKind,
  type VerificationTaskListQuery,
} from '@scm/contract'
import { and, desc, asc, eq, sql, type SQL } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import { venueFacts, venues, verificationTasks } from '../../db/venue-schema'
import { DomainError } from '../../domain/context'
import { assertId, notFound } from '../../repositories/guards'
import { verificationPriority, type VenueTruthConfig } from '../domain'
import { insertObservations } from './ingest'
import { recomputeVenue } from './truth'
import { iso, withVenueWriter, type VenueActor } from './tx'

/** Answers to a task become observations from this source. */
export const TASK_SOURCE: Record<VerificationTaskKind, SourceKind> = {
  zalo_inquiry: 'zalo_inquiry',
  checkin_request: 'player_checkin',
  operator_review: 'operator',
}

export const CLAIM_MINUTES = 30

const actorId = (a: VenueActor) => `${a.kind}:${a.id}`

const taskColumns = {
  id: verificationTasks.id,
  venueId: verificationTasks.venueId,
  venueSlug: venues.slug,
  venueName: venues.displayName,
  kind: verificationTasks.kind,
  field: verificationTasks.field,
  status: verificationTasks.status,
  priority: verificationTasks.priority,
  claimedBy: verificationTasks.claimedBy,
  claimExpiresAt: verificationTasks.claimExpiresAt,
  outcome: verificationTasks.outcome,
  createdAt: verificationTasks.createdAt,
  completedAt: verificationTasks.completedAt,
}

type TaskRow = {
  [K in keyof typeof taskColumns]: (typeof taskColumns)[K]['_']['data'] | null
}

function toDto(r: TaskRow): VerificationTask {
  return {
    id: r.id!,
    venueId: r.venueId!,
    venueSlug: r.venueSlug!,
    venueName: r.venueName!,
    kind: r.kind!,
    field: r.field,
    status: r.status!,
    priority: Math.round(Number(r.priority) * 10_000) / 10_000,
    claimedBy: r.claimedBy,
    claimExpiresAt: iso(r.claimExpiresAt),
    outcome: r.outcome,
    createdAt: iso(r.createdAt)!,
    completedAt: iso(r.completedAt),
  }
}

async function loadTask(tx: Tx, id: string): Promise<VerificationTask> {
  const [row] = await tx
    .select(taskColumns)
    .from(verificationTasks)
    .innerJoin(venues, eq(venues.id, verificationTasks.venueId))
    .where(eq(verificationTasks.id, id))
  if (!row) throw notFound('Task')
  return toDto(row)
}

/**
 * Queues a verification task for a venue (and optionally one field). Priority is
 * demand weight x (1 - confidence) of that field, or of the venue as a whole. If an open
 * or claimed task of the same kind and field exists, its priority is raised instead.
 */
export async function enqueueVerificationTask(
  db: Database,
  actor: VenueActor,
  input: EnqueueVerificationInput,
): Promise<VerificationTask> {
  return withVenueWriter(db, actor, async (tx) => {
    const [venue] = await tx
      .select({ id: venues.id, confidence: venues.confidence, demandWeight: venues.demandWeight })
      .from(venues)
      .where(eq(venues.slug, input.venueSlug))
    if (!venue) throw notFound('Venue')
    let confidence = venue.confidence
    if (input.field) {
      const facts = await tx
        .select({ confidence: venueFacts.confidence })
        .from(venueFacts)
        .where(and(eq(venueFacts.venueId, venue.id), eq(venueFacts.field, input.field)))
      confidence = facts.length ? facts.reduce((n, f) => n + f.confidence, 0) / facts.length : 0
    }
    const priority = verificationPriority(input.demandWeight ?? venue.demandWeight, confidence)
    const field = input.field ?? null
    const [row] = await tx
      .insert(verificationTasks)
      .values({
        venueId: venue.id,
        kind: input.kind,
        field,
        scope: field ?? '',
        priority,
        createdBy: actorId(actor),
      })
      .onConflictDoUpdate({
        target: [verificationTasks.venueId, verificationTasks.kind, verificationTasks.scope],
        targetWhere: sql`status in ('open', 'claimed')`,
        set: {
          priority: sql`greatest(${verificationTasks.priority}, excluded.priority)`,
          updatedAt: new Date(),
        },
      })
      .returning({ id: verificationTasks.id })
    return loadTask(tx, row!.id)
  })
}

export async function listVerificationTasks(
  db: Database,
  actor: VenueActor,
  q: Partial<VerificationTaskListQuery> = {},
): Promise<VerificationTask[]> {
  return withVenueWriter(db, actor, async (tx) => {
    const where: SQL[] = []
    if (q.status) where.push(eq(verificationTasks.status, q.status))
    if (q.kind) where.push(eq(verificationTasks.kind, q.kind))
    const rows = await tx
      .select(taskColumns)
      .from(verificationTasks)
      .innerJoin(venues, eq(venues.id, verificationTasks.venueId))
      .where(where.length ? and(...where) : undefined)
      .orderBy(desc(verificationTasks.priority), asc(verificationTasks.createdAt))
      .limit(q.limit ?? 50)
    return rows.map(toDto)
  })
}

/**
 * Claims the highest-priority open task (or one whose claim expired), skipping rows other
 * workers hold. Returns null when there is nothing to do.
 */
export async function claimVerificationTask(
  db: Database,
  actor: VenueActor,
  input: ClaimVerificationInput = {},
  opts: { now?: Date } = {},
): Promise<VerificationTask | null> {
  const now = opts.now ?? new Date()
  const expires = new Date(now.getTime() + CLAIM_MINUTES * 60_000)
  return withVenueWriter(db, actor, async (tx) => {
    const kinds = input.kinds?.length
      ? sql`and kind in (${sql.join(
          input.kinds.map((k) => sql`${k}`),
          sql`, `,
        )})`
      : sql``
    const result = await tx.execute(sql`
      update verification_tasks set status = 'claimed', claimed_by = ${actorId(actor)},
        claimed_at = ${now.toISOString()}::timestamptz, claim_expires_at = ${expires.toISOString()}::timestamptz,
        updated_at = ${now.toISOString()}::timestamptz
      where id = (
        select id from verification_tasks
        where (status = 'open' or (status = 'claimed' and claim_expires_at < ${now.toISOString()}::timestamptz)) ${kinds}
        order by priority desc, created_at asc
        limit 1
        for update skip locked)
      returning id`)
    const rows = Array.isArray(result) ? result : (result as { rows: { id: string }[] }).rows
    const id = (rows[0] as { id: string } | undefined)?.id
    return id ? loadTask(tx, id) : null
  })
}

/**
 * Records the answer to a task this actor claimed. Answers become observations from the
 * task's source (zalo_inquiry, player_checkin or operator) with sourceRef
 * `verification_task:<id>`, then the venue is recomputed. A Zalo inquiry that could not
 * reach anyone counts towards `possibly_closed`; an answered one resets the counter.
 */
export async function completeVerificationTask(
  db: Database,
  actor: VenueActor,
  taskId: string,
  input: CompleteVerificationInput,
  opts: { now?: Date; config?: VenueTruthConfig } = {},
): Promise<VerificationTask> {
  assertId(taskId, 'Task')
  const now = opts.now ?? new Date()
  const answeredAt = input.answeredAt ?? now.toISOString()
  return withVenueWriter(db, actor, async (tx) => {
    const [task] = await tx
      .select({
        id: verificationTasks.id,
        venueId: verificationTasks.venueId,
        kind: verificationTasks.kind,
        status: verificationTasks.status,
        claimedBy: verificationTasks.claimedBy,
      })
      .from(verificationTasks)
      .where(eq(verificationTasks.id, taskId))
      .for('update')
    if (!task) throw notFound('Task')
    if (task.status !== 'claimed' || task.claimedBy !== actorId(actor)) {
      throw new DomainError('conflict', 'Task is not claimed by this actor')
    }

    const source = TASK_SOURCE[task.kind]
    const answers: ObservationInput[] = (input.answers ?? []).map((a, i) => {
      const parsed = observationInput.safeParse({
        field: a.field,
        value: a.value,
        source,
        sourceRef: `verification_task:${task.id}`,
        observedAt: answeredAt,
        fetchedAt: now.toISOString(),
        evidenceKey: a.evidenceKey ?? null,
        extractor: null,
        extractorConfidence: null,
      })
      if (!parsed.success) {
        throw new DomainError(
          'validation_failed',
          `Invalid answer at answers.${i}.${parsed.error.issues[0]?.path.join('.') ?? ''}`,
        )
      }
      return parsed.data
    })
    const reporter = task.kind === 'checkin_request' ? (input.reporterUserId ?? null) : null
    if (reporter) assertId(reporter, 'Reporter')

    let inserted: string[]
    try {
      inserted = await tx.transaction((sp) =>
        insertObservations(sp, task.venueId, answers, reporter),
      )
    } catch (err) {
      if (isForeignKeyViolation(err)) throw new DomainError('validation_failed', 'Unknown reporter')
      throw err
    }

    if (task.kind === 'zalo_inquiry') {
      if (input.outcome === 'unreachable') {
        await tx
          .update(venues)
          .set({ phoneUnreachableCount: sql`${venues.phoneUnreachableCount} + 1` })
          .where(eq(venues.id, task.venueId))
      } else if (input.outcome === 'answered') {
        await tx.update(venues).set({ phoneUnreachableCount: 0 }).where(eq(venues.id, task.venueId))
      }
    }

    await tx
      .update(verificationTasks)
      .set({ status: 'done', outcome: input.outcome, completedAt: now, updatedAt: now })
      .where(eq(verificationTasks.id, task.id))

    await recomputeVenue(tx, task.venueId, now, {
      fields: inserted.length ? ([...new Set(inserted)] as ObservationInput['field'][]) : [],
      // Unset: defaults plus operator-approved priors (ADR 0045).
      config: opts.config,
    })
    return loadTask(tx, task.id)
  })
}

function isForeignKeyViolation(err: unknown): boolean {
  for (let e: unknown = err; e && typeof e === 'object'; e = (e as { cause?: unknown }).cause) {
    if ((e as { code?: unknown }).code === '23503') return true
  }
  return false
}
