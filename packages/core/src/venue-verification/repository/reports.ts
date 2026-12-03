import type {
  CreateReportInput,
  ObservationField,
  ReportDecisionInput,
  ReportReviewQuery,
  VenueReport,
  VenueReportHoldReason,
  VenueReportKind,
  VenueReportOutcome,
  VenueReportReview,
  VenueReportStatus,
} from '@scm/contract'
import { and, asc, count, desc, eq, gt, inArray, isNull, lte, ne, sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import { users } from '../../db/schema'
import { reporterReliability, venueReports } from '../../db/venue-verification-schema'
import { venueFacts, venues } from '../../db/venue-schema'
import { assertId, notFound } from '../../repositories/guards'
import type { VenueTruthConfig } from '../../venue-truth/domain'
import {
  DEFAULT_VENUE_VERIFICATION_CONFIG,
  REPORT_FIELD,
  VerificationError,
  accountAgeDays,
  isBurst,
  judgeReport,
  reliabilityScore,
  reportDecision,
  reportObservation,
  reportRefusal,
  reportWeight,
  type FactValue,
  type VenueVerificationConfig,
} from '../domain'
import { HOUR_MS } from '../domain/config'
import { appendEvent, clock, iso, recompute, recordObservations, venueBySlug } from './shared'
import { ensureInquiryTask } from './tasks'
import { lockKey, withVerificationWriter, type UserActor, type VerificationActor } from './tx'

export type ReportOptions = {
  now?: Date
  config?: VenueVerificationConfig
  truthConfig?: VenueTruthConfig
}

/** Report observations carry this source and `sourceRef = venue_report:<id>`. */
export const REPORT_SOURCE = 'player_report' as const
export const reportSourceRef = (id: string) => `venue_report:${id}`

const reviewColumns = {
  id: venueReports.id,
  venueId: venueReports.venueId,
  venueSlug: venues.slug,
  reporterUserId: venueReports.reporterUserId,
  kind: venueReports.kind,
  field: venueReports.field,
  proposed: venueReports.proposed,
  photoUrl: venueReports.photoUrl,
  status: venueReports.status,
  holdReason: venueReports.holdReason,
  weight: venueReports.weight,
  accountAgeDays: venueReports.accountAgeDays,
  reliability: venueReports.reliability,
  outcome: venueReports.outcome,
  createdAt: venueReports.createdAt,
}

type ReviewRow = Awaited<ReturnType<typeof selectReview>>[number]

function selectReview(tx: Tx) {
  return tx
    .select(reviewColumns)
    .from(venueReports)
    .innerJoin(venues, eq(venues.id, venueReports.venueId))
}

const round4 = (n: number) => Math.round(n * 10_000) / 10_000

function toReport(r: ReviewRow): VenueReport {
  return {
    id: r.id,
    venueSlug: r.venueSlug,
    kind: r.kind as VenueReportKind,
    status: r.status as VenueReportStatus,
    createdAt: iso(r.createdAt)!,
  }
}

function toReview(r: ReviewRow): VenueReportReview {
  return {
    ...toReport(r),
    venueId: r.venueId,
    reporterUserId: r.reporterUserId,
    proposed: r.proposed ?? null,
    photoUrl: r.photoUrl,
    weight: round4(r.weight),
    accountAgeDays: round4(r.accountAgeDays),
    reliability: round4(r.reliability),
    holdReason: r.holdReason as VenueReportHoldReason | null,
    outcome: r.outcome as VenueReportOutcome | null,
  }
}

async function loadReview(tx: Tx, id: string): Promise<ReviewRow> {
  const [row] = await selectReview(tx).where(eq(venueReports.id, id))
  if (!row) throw notFound('Report')
  return row
}

async function reliabilityOf(tx: Tx, userId: string, cfg: VenueVerificationConfig) {
  const [r] = await tx
    .select({ confirmed: reporterReliability.confirmed, refuted: reporterReliability.refuted })
    .from(reporterReliability)
    .where(eq(reporterReliability.userId, userId))
  return reliabilityScore(r ?? { confirmed: 0, refuted: 0 }, cfg)
}

/** Appends a held/approved report's observation (if it carries a value) and recomputes. */
async function applyReport(
  tx: Tx,
  r: { id: string; venueId: string; reporterUserId: string | null; weight: number },
  input: CreateReportInput,
  now: Date,
  opts: ReportOptions,
) {
  const obs = reportObservation(input)
  if (!obs) return
  const fields: ObservationField[] = await recordObservations(
    tx,
    r.venueId,
    [{ field: obs.field, value: obs.value }],
    {
      source: REPORT_SOURCE,
      sourceRef: reportSourceRef(r.id),
      observedAt: now,
      fetchedAt: now,
      extractor: null,
      reporterUserId: r.reporterUserId,
      weight: r.weight,
    },
    { reportId: r.id },
  )
  await recompute(tx, r.venueId, now, fields, opts.truthConfig)
}

/**
 * A signed-in player reports wrong venue info. Anti-abuse, in one transaction serialized
 * per reporter and per venue:
 * - refusals: `report_duplicate` (same venue and kind within 24 h), `report_rate_limited`;
 * - weight = account-age factor x reliability (learned from earlier reports' outcomes);
 * - a burst of reports from new accounts, or an unreliable reporter, holds the report for
 *   review instead of changing the venue.
 * Applied reports with a correction become low-weight `player_report` observations; every
 * report raises the venue's inquiry priority. With an idempotency key a replay returns the
 * first report.
 */
export async function createReport(
  db: Database,
  user: UserActor,
  venueSlug: string,
  input: CreateReportInput,
  opts: ReportOptions & { idempotencyKey?: string | null } = {},
): Promise<VenueReport> {
  assertId(user.id, 'User')
  const now = clock(opts)
  const cfg = opts.config ?? DEFAULT_VENUE_VERIFICATION_CONFIG
  const key = opts.idempotencyKey ?? null
  return withVerificationWriter(db, user, async (tx) => {
    const venue = await venueBySlug(tx, venueSlug)
    await lockKey(tx, `reporter:${user.id}`)
    await lockKey(tx, `report:${venue.id}`)

    if (key) {
      const [prior] = await selectReview(tx).where(
        and(eq(venueReports.reporterUserId, user.id), eq(venueReports.idempotencyKey, key)),
      )
      if (prior) return toReport(prior)
    }

    const [account] = await tx
      .select({ createdAt: users.createdAt })
      .from(users)
      .where(eq(users.id, user.id))
    if (!account) throw notFound('User')

    const dayAgo = new Date(now.getTime() - 24 * HOUR_MS)
    const [today] = await tx
      .select({ n: count() })
      .from(venueReports)
      .where(and(eq(venueReports.reporterUserId, user.id), gt(venueReports.createdAt, dayAgo)))
    const dupSince = new Date(now.getTime() - cfg.report.duplicateWindowHours * HOUR_MS)
    const [dup] = await tx
      .select({ id: venueReports.id })
      .from(venueReports)
      .where(
        and(
          eq(venueReports.reporterUserId, user.id),
          eq(venueReports.venueId, venue.id),
          eq(venueReports.kind, input.kind),
          ne(venueReports.status, 'dismissed'),
          gt(venueReports.createdAt, dupSince),
        ),
      )
      .limit(1)
    const refusal = reportRefusal(
      { reportsLastDay: Number(today!.n), duplicateInWindow: Boolean(dup) },
      cfg,
    )
    if (refusal) throw new VerificationError(refusal)

    const ageDays = accountAgeDays(account.createdAt, now)
    const reliability = await reliabilityOf(tx, user.id, cfg)
    const burstSince = new Date(now.getTime() - cfg.report.burst.windowHours * HOUR_MS)
    const recent = await tx
      .select({ accountAgeDays: venueReports.accountAgeDays, createdAt: venueReports.createdAt })
      .from(venueReports)
      .where(
        and(
          eq(venueReports.venueId, venue.id),
          ne(venueReports.status, 'dismissed'),
          gt(venueReports.createdAt, burstSince),
        ),
      )
    // A burst holds reports from new accounts only; established reporters still apply.
    const burst =
      ageDays < cfg.report.burst.newAccountDays &&
      isBurst([...recent, { accountAgeDays: ageDays, createdAt: now }], now, cfg)
    const decision = reportDecision({ burst, reliability }, cfg)
    const weight = reportWeight(ageDays, reliability, cfg)

    const field = REPORT_FIELD[input.kind]
    const snapshot: FactValue[] = (
      await tx
        .select({ factKey: venueFacts.factKey, value: venueFacts.value })
        .from(venueFacts)
        .where(and(eq(venueFacts.venueId, venue.id), eq(venueFacts.field, field)))
    ).map((f) => ({ factKey: f.factKey, value: f.value }))

    const [row] = await tx
      .insert(venueReports)
      .values({
        venueId: venue.id,
        reporterUserId: user.id,
        kind: input.kind,
        field,
        proposed: input.proposed ?? null,
        factSnapshot: snapshot,
        photoUrl: input.photoUrl ?? null,
        status: decision.status,
        holdReason: decision.holdReason,
        weight,
        accountAgeDays: ageDays,
        reliability,
        idempotencyKey: key,
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: venueReports.id })
    const reportId = row!.id
    await appendEvent(tx, {
      venueId: venue.id,
      subject: { reportId },
      kind: decision.status === 'applied' ? 'report_created' : 'report_held',
      actor: user,
      userId: user.id,
      statusTo: decision.status,
      payload: { kind: input.kind, holdReason: decision.holdReason, weight, burst },
      occurredAt: now,
    })
    if (decision.status === 'applied') {
      await applyReport(
        tx,
        { id: reportId, venueId: venue.id, reporterUserId: user.id, weight },
        input,
        now,
        opts,
      )
    }
    // Every report (held or not) makes the venue more worth an inquiry.
    const fresh = await venueBySlug(tx, venueSlug)
    await ensureInquiryTask(tx, fresh, user, now, cfg)
    return toReport(await loadReview(tx, reportId))
  })
}

/**
 * Operator decision on a held report: `apply` records its observation (at the weight
 * computed when it was filed); `dismiss` rejects it and counts as a refuted outcome for
 * the reporter's reliability.
 */
export async function decideReport(
  db: Database,
  actor: VerificationActor,
  reportId: string,
  input: ReportDecisionInput,
  opts: ReportOptions = {},
): Promise<VenueReportReview> {
  assertId(reportId, 'Report')
  const now = clock(opts)
  return withVerificationWriter(db, actor, async (tx) => {
    await tx
      .select({ id: venueReports.id })
      .from(venueReports)
      .where(eq(venueReports.id, reportId))
      .for('update')
    const r = await loadReview(tx, reportId)
    if (r.status !== 'pending_review') {
      throw new VerificationError('report_not_reviewable', `Report is ${r.status}`)
    }
    const next: VenueReportStatus = input.decision === 'apply' ? 'applied' : 'dismissed'
    await tx
      .update(venueReports)
      .set({
        status: next,
        decidedBy: `${actor.kind}:${actor.id}`,
        decidedAt: now,
        updatedAt: now,
        ...(next === 'dismissed' ? { outcome: 'refuted', resolvedAt: now } : {}),
      })
      .where(eq(venueReports.id, reportId))
    await appendEvent(tx, {
      venueId: r.venueId,
      subject: { reportId },
      kind: next === 'applied' ? 'report_applied' : 'report_dismissed',
      actor,
      statusFrom: r.status,
      statusTo: next,
      payload: { decision: input.decision },
      occurredAt: now,
    })
    if (next === 'applied') {
      const asInput = {
        kind: r.kind,
        proposed: r.proposed,
        photoUrl: r.photoUrl,
      } as CreateReportInput
      await applyReport(tx, r, asInput, now, opts)
    } else if (r.reporterUserId) {
      await bumpReliability(tx, r.reporterUserId, 'refuted', now)
    }
    return toReview(await loadReview(tx, reportId))
  })
}

async function bumpReliability(tx: Tx, userId: string, outcome: VenueReportOutcome, now: Date) {
  const confirmed = outcome === 'confirmed' ? 1 : 0
  const refuted = outcome === 'refuted' ? 1 : 0
  await tx
    .insert(reporterReliability)
    .values({ userId, confirmed, refuted, updatedAt: now })
    .onConflictDoUpdate({
      target: reporterReliability.userId,
      set: {
        confirmed: sql`${reporterReliability.confirmed} + ${confirmed}`,
        refuted: sql`${reporterReliability.refuted} + ${refuted}`,
        updatedAt: now,
      },
    })
}

/**
 * Ground truth arrived for a venue (an answered inquiry or an operator): judge every
 * unresolved report on the touched fields and update the reporters' reliability. Runs in
 * the caller's transaction. Returns how many reports were resolved.
 */
export async function resolveReportsWithTruth(
  tx: Tx,
  actor: VerificationActor,
  venueId: string,
  truth: readonly { field: ObservationField; value: unknown }[],
  now: Date,
  _cfg?: VenueVerificationConfig,
): Promise<number> {
  const fields = [...new Set(truth.map((t) => t.field))]
  if (fields.length === 0) return 0
  const open = await tx
    .select({
      id: venueReports.id,
      kind: venueReports.kind,
      proposed: venueReports.proposed,
      snapshot: venueReports.factSnapshot,
      reporterUserId: venueReports.reporterUserId,
      status: venueReports.status,
    })
    .from(venueReports)
    .where(
      and(
        eq(venueReports.venueId, venueId),
        isNull(venueReports.outcome),
        ne(venueReports.status, 'dismissed'),
        inArray(venueReports.field, fields),
        lte(venueReports.createdAt, now),
      ),
    )
    .orderBy(asc(venueReports.createdAt))
    .for('update')
  let resolved = 0
  for (const r of open) {
    const outcome = judgeReport(
      {
        kind: r.kind as VenueReportKind,
        proposed: r.proposed,
        snapshot: r.snapshot as FactValue[],
      },
      truth,
    )
    if (!outcome) continue
    await tx
      .update(venueReports)
      .set({ outcome, resolvedAt: now, updatedAt: now })
      .where(eq(venueReports.id, r.id))
    await appendEvent(tx, {
      venueId,
      subject: { reportId: r.id },
      kind: 'report_resolved',
      actor,
      statusFrom: r.status,
      statusTo: r.status,
      payload: { outcome },
      occurredAt: now,
    })
    if (r.reporterUserId) await bumpReliability(tx, r.reporterUserId, outcome, now)
    resolved++
  }
  return resolved
}

export async function listReportReviews(
  db: Database,
  actor: VerificationActor,
  q: Partial<ReportReviewQuery> = {},
): Promise<VenueReportReview[]> {
  const status = q.status ?? 'pending_review'
  return withVerificationWriter(db, actor, async (tx) => {
    const rows = await selectReview(tx)
      .where(eq(venueReports.status, status))
      .orderBy(
        status === 'pending_review' ? asc(venueReports.createdAt) : desc(venueReports.createdAt),
      )
      .limit(q.limit ?? 50)
    return rows.map(toReview)
  })
}
