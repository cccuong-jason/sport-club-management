import type { SourceKind } from '@scm/contract'
import { desc, eq, lt, sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import {
  sourcePriorDecisions,
  sourcePriorProposals,
  sourcePriorsApplied,
} from '../../db/crawl-verification-schema'
import { withOpsRole } from '../../ops/repository/tx'
import { withVenueWriter, type VenueActor } from '../../venue-truth/repository/tx'
import {
  DEFAULT_VENUE_TRUTH_CONFIG,
  priorOf,
  type VenueTruthConfig,
} from '../../venue-truth/domain'
import { applyPriorOverrides, type PriorProposal } from '../domain'
import { CrawlVerificationError } from './errors'

/*
 * Source priors (ADR 0045): the accuracy job proposes bounded changes, an operator approves
 * or rejects each through the API, and approved values are laid over the defaults on every
 * venue truth recompute. Proposals and decisions are append-only; `source_priors_applied` is
 * the projection the recompute reads.
 */

/** The venue truth config with every approved prior applied (one small query). */
export async function loadVenueTruthConfig(
  tx: Tx,
  base: VenueTruthConfig = DEFAULT_VENUE_TRUTH_CONFIG,
): Promise<VenueTruthConfig> {
  const rows = await tx
    .select({
      sourceKind: sourcePriorsApplied.sourceKind,
      field: sourcePriorsApplied.field,
      prior: sourcePriorsApplied.prior,
    })
    .from(sourcePriorsApplied)
  return applyPriorOverrides(base, rows)
}

/**
 * Stores this period's proposals. A repeated run of the same week stores nothing new
 * (unique per kind, field, week and method). Returns the ids stored.
 */
export async function recordPriorProposals(
  tx: Tx,
  proposals: readonly PriorProposal[],
  opts: { periodStart: string; methodVersion: string; now: Date },
): Promise<string[]> {
  if (proposals.length === 0) return []
  const rows = await tx
    .insert(sourcePriorProposals)
    .values(
      proposals.map((p) => ({
        sourceKind: p.sourceKind,
        field: p.field,
        currentPrior: p.currentPrior,
        proposedPrior: p.proposedPrior,
        precision: p.precision,
        samples: p.samples,
        periodStart: opts.periodStart,
        methodVersion: opts.methodVersion,
        createdAt: opts.now,
      })),
    )
    .onConflictDoNothing()
    .returning({ id: sourcePriorProposals.id })
  return rows.map((r) => r.id)
}

export type PriorProposalStatus = 'pending' | 'approved' | 'rejected' | 'superseded'

export type PriorProposalView = {
  id: string
  sourceKind: SourceKind
  field: string
  currentPrior: number
  proposedPrior: number
  precision: number
  samples: number
  periodStart: string
  methodVersion: string
  createdAt: string
  status: PriorProposalStatus
  decidedBy: string | null
  decidedAt: string | null
  note: string | null
}

const proposalColumns = {
  id: sourcePriorProposals.id,
  sourceKind: sourcePriorProposals.sourceKind,
  field: sourcePriorProposals.field,
  currentPrior: sourcePriorProposals.currentPrior,
  proposedPrior: sourcePriorProposals.proposedPrior,
  precision: sourcePriorProposals.precision,
  samples: sourcePriorProposals.samples,
  periodStart: sourcePriorProposals.periodStart,
  methodVersion: sourcePriorProposals.methodVersion,
  createdAt: sourcePriorProposals.createdAt,
  decision: sourcePriorDecisions.decision,
  decidedBy: sourcePriorDecisions.decidedBy,
  decidedAt: sourcePriorDecisions.decidedAt,
  note: sourcePriorDecisions.note,
  // A newer proposal for the same kind and field supersedes an undecided one.
  newer: sql<boolean>`exists (select 1 from source_prior_proposals n where n.source_kind = ${sourcePriorProposals.sourceKind} and n.field = ${sourcePriorProposals.field} and n.id > ${sourcePriorProposals.id})`,
}

type ProposalRow = {
  id: string
  sourceKind: string
  field: string
  currentPrior: number
  proposedPrior: number
  precision: number
  samples: number
  periodStart: string
  methodVersion: string
  createdAt: Date
  decision: string | null
  decidedBy: string | null
  decidedAt: Date | null
  note: string | null
  newer: boolean
}

function view(r: ProposalRow): PriorProposalView {
  const status: PriorProposalStatus =
    r.decision === 'approved'
      ? 'approved'
      : r.decision === 'rejected'
        ? 'rejected'
        : r.newer
          ? 'superseded'
          : 'pending'
  return {
    id: r.id,
    sourceKind: r.sourceKind as SourceKind,
    field: r.field,
    currentPrior: r.currentPrior,
    proposedPrior: r.proposedPrior,
    precision: r.precision,
    samples: r.samples,
    periodStart: r.periodStart,
    methodVersion: r.methodVersion,
    createdAt: new Date(r.createdAt).toISOString(),
    status,
    decidedBy: r.decidedBy,
    decidedAt: r.decidedAt ? new Date(r.decidedAt).toISOString() : null,
    note: r.note,
  }
}

const selectProposals = (tx: Tx) =>
  tx
    .select(proposalColumns)
    .from(sourcePriorProposals)
    .leftJoin(sourcePriorDecisions, eq(sourcePriorDecisions.proposalId, sourcePriorProposals.id))

/**
 * Proposals newest first, optionally only one status. Cursor: the last id of the previous
 * page.
 */
export async function listPriorProposals(
  db: Database,
  opts: { status?: PriorProposalStatus; limit?: number; before?: string } = {},
): Promise<{ items: PriorProposalView[]; nextCursor: string | null }> {
  const limit = opts.limit ?? 50
  return withOpsRole(db, 'scm_ops_reader', async (tx) => {
    // Status is derived, so filter after reading; pages are small and proposals few.
    const items: PriorProposalView[] = []
    let before = opts.before
    for (;;) {
      const rows = await selectProposals(tx)
        .where(before ? lt(sourcePriorProposals.id, before) : undefined)
        .orderBy(desc(sourcePriorProposals.id))
        .limit(200)
      for (const r of rows) {
        const v = view(r as ProposalRow)
        if (!opts.status || v.status === opts.status) items.push(v)
        if (items.length > limit) break
      }
      if (items.length > limit || rows.length < 200) break
      before = rows[rows.length - 1]!.id
    }
    const page = items.slice(0, limit)
    return {
      items: page,
      nextCursor: items.length > limit ? page[page.length - 1]!.id : null,
    }
  })
}

/** Every prior in force that differs from the defaults (approved), for operators. */
export async function listAppliedPriors(db: Database) {
  return withOpsRole(db, 'scm_ops_reader', (tx) =>
    tx
      .select()
      .from(sourcePriorsApplied)
      .orderBy(sourcePriorsApplied.sourceKind, sourcePriorsApplied.field),
  )
}

/**
 * An operator approves or rejects a pending proposal. Approval writes the prior into
 * `source_priors_applied` (the next recompute uses it). Refused with `proposal_not_pending`
 * when it was decided or superseded, and with `proposal_outdated` when the prior in force is
 * no longer the one the proposal started from. Concurrent decisions: the unique decision per
 * proposal lets exactly one through.
 */
export async function decidePriorProposal(
  db: Database,
  actor: VenueActor,
  input: { proposalId: string; decision: 'approved' | 'rejected'; note?: string | null },
  opts: { now?: Date; base?: VenueTruthConfig } = {},
): Promise<PriorProposalView> {
  const now = opts.now ?? new Date()
  return withVenueWriter(db, actor, async (tx) => {
    // One decision at a time per kind and field (the applied row is per kind and field).
    const [target] = await tx
      .select({ sourceKind: sourcePriorProposals.sourceKind, field: sourcePriorProposals.field })
      .from(sourcePriorProposals)
      .where(eq(sourcePriorProposals.id, input.proposalId))
    if (!target) throw new CrawlVerificationError('proposal_not_found')
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`source_prior:${target.sourceKind}:${target.field}`}))`,
    )
    const [row] = await selectProposals(tx).where(eq(sourcePriorProposals.id, input.proposalId))
    const current = view(row as ProposalRow)
    if (current.status !== 'pending') throw new CrawlVerificationError('proposal_not_pending')
    if (input.decision === 'approved') {
      const cfg = await loadVenueTruthConfig(tx, opts.base)
      const inForce = priorOf(
        cfg,
        current.sourceKind as keyof VenueTruthConfig['sourcePriors'],
        current.field as keyof VenueTruthConfig['halfLifeDays'],
      )
      if (Math.abs(inForce - current.currentPrior) > 1e-6) {
        throw new CrawlVerificationError('proposal_outdated')
      }
    }
    const inserted = await tx
      .insert(sourcePriorDecisions)
      .values({
        proposalId: current.id,
        decision: input.decision,
        decidedBy: `${actor.kind}:${actor.id}`,
        note: input.note ?? null,
        decidedAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: sourcePriorDecisions.id })
    if (inserted.length === 0) throw new CrawlVerificationError('proposal_not_pending')
    if (input.decision === 'approved') {
      await tx
        .insert(sourcePriorsApplied)
        .values({
          sourceKind: current.sourceKind,
          field: current.field,
          prior: current.proposedPrior,
          proposalId: current.id,
          appliedAt: now,
        })
        .onConflictDoUpdate({
          target: [sourcePriorsApplied.sourceKind, sourcePriorsApplied.field],
          set: {
            prior: sql`excluded.prior`,
            proposalId: sql`excluded.proposal_id`,
            appliedAt: sql`excluded.applied_at`,
          },
        })
    }
    const [after] = await selectProposals(tx).where(eq(sourcePriorProposals.id, current.id))
    return view(after as ProposalRow)
  })
}

/** Rebuilds `source_priors_applied` from the decision log: the newest approval per key. */
export async function rebuildAppliedPriors(db: Database, actor: VenueActor) {
  return withVenueWriter(db, actor, async (tx) => {
    const approved = await tx
      .select({
        id: sourcePriorProposals.id,
        sourceKind: sourcePriorProposals.sourceKind,
        field: sourcePriorProposals.field,
        prior: sourcePriorProposals.proposedPrior,
        decidedAt: sourcePriorDecisions.decidedAt,
      })
      .from(sourcePriorDecisions)
      .innerJoin(sourcePriorProposals, eq(sourcePriorProposals.id, sourcePriorDecisions.proposalId))
      .where(eq(sourcePriorDecisions.decision, 'approved'))
      .orderBy(desc(sourcePriorDecisions.decidedAt), desc(sourcePriorDecisions.id))
    const latest = new Map<string, (typeof approved)[number]>()
    for (const a of approved) {
      const key = `${a.sourceKind}\u0000${a.field}`
      if (!latest.has(key)) latest.set(key, a)
    }
    for (const a of latest.values()) {
      await tx
        .insert(sourcePriorsApplied)
        .values({
          sourceKind: a.sourceKind,
          field: a.field,
          prior: a.prior,
          proposalId: a.id,
          appliedAt: a.decidedAt,
        })
        .onConflictDoUpdate({
          target: [sourcePriorsApplied.sourceKind, sourcePriorsApplied.field],
          set: {
            prior: sql`excluded.prior`,
            proposalId: sql`excluded.proposal_id`,
            appliedAt: sql`excluded.applied_at`,
          },
        })
    }
    return { applied: latest.size }
  })
}
