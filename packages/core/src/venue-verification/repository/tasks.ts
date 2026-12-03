import { and, count, eq, sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { venueFacts, verificationTasks } from '../../db/venue-schema'
import { DEFAULT_VENUE_TRUTH_CONFIG, type VenueTruthConfig } from '../../venue-truth/domain'
import { rowsOf } from '../../venue-truth/repository/tx'
import { inquiryPriority, type VenueVerificationConfig } from '../domain'
import { DAY_MS } from '../domain/config'
import { actorLabel, type VerificationActor } from './tx'

type VenuePriorityInput = {
  id: string
  demandWeight: number
  confidence: number
  lastVerifiedAt: Date | null
}

/**
 * The venue's active zalo_inquiry task, created when missing, so every inquiry belongs
 * to a task (retries and outcomes go through it).
 */
export async function ensureInquiryTask(
  tx: Tx,
  venue: VenuePriorityInput,
  actor: VerificationActor,
  now: Date,
  cfg: VenueVerificationConfig,
): Promise<string> {
  const priority = await venuePriority(tx, venue, now, cfg)
  const [row] = await tx
    .insert(verificationTasks)
    .values({
      venueId: venue.id,
      kind: 'zalo_inquiry',
      field: null,
      scope: '',
      priority,
      createdBy: actorLabel(actor),
    })
    .onConflictDoUpdate({
      target: [verificationTasks.venueId, verificationTasks.kind, verificationTasks.scope],
      targetWhere: sql`status in ('open', 'claimed')`,
      set: {
        priority: sql`greatest(${verificationTasks.priority}, excluded.priority)`,
        updatedAt: now,
      },
    })
    .returning({ id: verificationTasks.id })
  return row!.id
}

/** inquiryPriority() for one venue from its current facts and open reports. */
export async function venuePriority(
  tx: Tx,
  venue: VenuePriorityInput,
  now: Date,
  cfg: VenueVerificationConfig,
  truthCfg: VenueTruthConfig = DEFAULT_VENUE_TRUTH_CONFIG,
): Promise<number> {
  const [c] = await tx
    .select({ n: count() })
    .from(venueFacts)
    .where(and(eq(venueFacts.venueId, venue.id), eq(venueFacts.conflicting, true)))
  const r = rowsOf<{ n: number }>(
    await tx.execute(
      sql`select count(*)::int as n from venue_reports where venue_id = ${venue.id} and outcome is null and status <> 'dismissed'`,
    ),
  )
  return inquiryPriority(
    {
      demandWeight: venue.demandWeight,
      confidence: venue.confidence,
      daysSinceVerified: venue.lastVerifiedAt
        ? (now.getTime() - venue.lastVerifiedAt.getTime()) / DAY_MS
        : null,
      conflictingFacts: Number(c!.n),
      openReports: Number(r[0]!.n),
    },
    truthCfg.verifiedWithinDays,
    cfg,
  )
}
