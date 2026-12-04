import type {
  AnswerWaiverInput,
  CancelReason,
  DisputeResolution,
  MarkObligationPaidInput,
  MatchEventActor,
  MatchEventCode,
  MatchSide,
  ObligationListQuery,
  ObligationRole,
  OpenDisputeInput,
  ProposeWaiverInput,
  ResolveDisputeInput,
} from '@scm/contract'
import {
  AnswerWaiverInput as AnswerWaiverInputSchema,
  MarkObligationPaidInput as MarkObligationPaidInputSchema,
  ObligationListQuery as ObligationListQuerySchema,
  OpenDisputeInput as OpenDisputeInputSchema,
  ProposeWaiverInput as ProposeWaiverInputSchema,
  ResolveDisputeInput as ResolveDisputeInputSchema,
} from '@scm/contract'
import { and, asc, desc, eq, or } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import { deposits, matchParticipants, matchPosts } from '../../db/schema-matches'
import { matchEvents, settlementObligations, settlementWaivers } from '../../db/schema-settlement'
import type { ClubContext } from '../../domain/context'
import { assertId, notFound, requireAdmin } from '../../repositories/guards'
import { MatchError } from '../domain/errors'
import { generateReferenceCode, OBLIGATION_REFERENCE_PREFIX } from '../domain/reference'
import {
  decideObligation,
  decideWaiverAnswer,
  decideWaiverProposal,
  faultOf,
  isPastDue,
  obligationDueAt,
  planSettlement,
  settlementReputationDelta,
  type ObligationActor,
  type ObligationCommand,
  type ObligationState,
  type PlannedObligation,
  type SettlementPlan,
  type WaiverState,
} from '../domain/settlement'
import { isTerminal, settledDepositStatus, type TerminalStatus } from '../domain/state-machine'
import { buildVietQr } from '../domain/vietqr'
import { publishObligationOverdue } from '../../notifications/producers/settlement'
import { recordSettlementDelta, removeReliability, type UnpaidObligationChange } from './reputation'
import { isUniqueViolation, withMatchClub } from './tx'

type PostRow = typeof matchPosts.$inferSelect
type ObligationRow = typeof settlementObligations.$inferSelect
type WaiverRow = typeof settlementWaivers.$inferSelect
type EventParams = Record<string, string | number | boolean | null>

// ---------------------------------------------------------------------------
// DTOs

export type SettlementObligationDto = {
  id: string
  matchId: string
  debtorClubId: string
  creditorClubId: string
  viewerRole: ObligationRole
  kind: ObligationRow['kind']
  reason: ObligationRow['reason']
  amount: number
  referenceCode: string
  dueAt: Date
  status: ObligationRow['status']
  pastDue: boolean
  overdueSince: Date | null
  markedPaidAt: Date | null
  bankReference: string | null
  confirmedAt: Date | null
  settledLate: boolean
  dispute: {
    reason: NonNullable<ObligationRow['disputeReason']>
    openedBy: ObligationRole
    openedAt: Date
  } | null
  resolution: ObligationRow['resolution']
  resolvedBy: ObligationRow['resolvedBy']
  resolvedAt: Date | null
  version: number
  creditorAccount: { bankBin: string; accountNumber: string; accountName: string } | null
  vietQr: string | null
}

export type SettlementWaiverDto = {
  reason: WaiverRow['reason']
  proposedBy: MatchSide
  proposedAt: Date
  status: WaiverRow['status']
  answeredAt: Date | null
}

export type MatchEventDto = {
  id: string
  code: MatchEventCode
  actor: MatchEventActor
  obligationId: string | null
  at: Date
  params: EventParams
}

export function toObligationState(r: ObligationRow): ObligationState {
  return {
    status: r.status,
    amount: r.amount,
    dueAt: r.dueAt,
    markedPaidAt: r.markedPaidAt,
    bankReference: r.bankReference,
    confirmedAt: r.confirmedAt,
    settledLate: r.settledLate,
    overdueAt: r.overdueAt,
    dispute:
      r.disputeReason && r.disputeOpenedBy && r.disputedAt
        ? { reason: r.disputeReason, openedBy: r.disputeOpenedBy, openedAt: r.disputedAt }
        : null,
    resolution: r.resolution,
    resolvedBy: r.resolvedBy,
    resolvedAt: r.resolvedAt,
    version: r.version,
  }
}

function columnsOf(s: ObligationState) {
  return {
    status: s.status,
    markedPaidAt: s.markedPaidAt,
    bankReference: s.bankReference,
    confirmedAt: s.confirmedAt,
    settledLate: s.settledLate,
    overdueAt: s.overdueAt,
    disputeReason: s.dispute?.reason ?? null,
    disputeOpenedBy: s.dispute?.openedBy ?? null,
    disputedAt: s.dispute?.openedAt ?? null,
    resolution: s.resolution,
    resolvedBy: s.resolvedBy,
    resolvedAt: s.resolvedAt,
    version: s.version,
  }
}

type Account = { bankBin: string; accountNumber: string; accountName: string }

async function participantAccounts(tx: Tx, matchId: string) {
  const parts = await tx
    .select()
    .from(matchParticipants)
    .where(eq(matchParticipants.matchId, matchId))
  const out = new Map<string, Account>()
  for (const p of parts) {
    if (p.payeeBankBin && p.payeeAccountNumber && p.payeeAccountName) {
      out.set(p.clubId, {
        bankBin: p.payeeBankBin,
        accountNumber: p.payeeAccountNumber,
        accountName: p.payeeAccountName,
      })
    }
  }
  return out
}

function toObligationDto(
  r: ObligationRow,
  ctx: ClubContext,
  accounts: Map<string, Account>,
  now: Date,
): SettlementObligationDto {
  const s = toObligationState(r)
  const viewerRole: ObligationRole = r.debtorClubId === ctx.clubId ? 'debtor' : 'creditor'
  const admin = ctx.role === 'admin'
  const account = accounts.get(r.creditorClubId) ?? null
  const payable = admin && viewerRole === 'debtor' && r.status === 'pending' && account !== null
  return {
    id: r.id,
    matchId: r.matchId,
    debtorClubId: r.debtorClubId,
    creditorClubId: r.creditorClubId,
    viewerRole,
    kind: r.kind,
    reason: r.reason,
    amount: r.amount,
    referenceCode: r.referenceCode,
    dueAt: r.dueAt,
    status: r.status,
    pastDue: isPastDue(s, now),
    overdueSince: r.overdueAt,
    markedPaidAt: r.markedPaidAt,
    bankReference: r.bankReference,
    confirmedAt: r.confirmedAt,
    settledLate: r.settledLate,
    dispute: s.dispute,
    resolution: r.resolution,
    resolvedBy: r.resolvedBy,
    resolvedAt: r.resolvedAt,
    version: r.version,
    creditorAccount: admin ? account : null,
    vietQr: payable
      ? buildVietQr({ ...account, amount: r.amount, purpose: r.referenceCode })
      : null,
  }
}

function toWaiverDto(w: WaiverRow): SettlementWaiverDto {
  return {
    reason: w.reason,
    proposedBy: w.proposedBy,
    proposedAt: w.proposedAt,
    status: w.status,
    answeredAt: w.answeredAt,
  }
}

const toWaiverState = (w: WaiverRow | undefined): WaiverState | null =>
  w
    ? {
        status: w.status,
        proposedBy: w.proposedBy,
        reason: w.reason,
        proposedAt: w.proposedAt,
        answeredAt: w.answeredAt,
      }
    : null

/** Obligations and waiver of one match, for the match view. */
export async function settlementOfMatch(tx: Tx, ctx: ClubContext, matchId: string, now: Date) {
  const rows = await tx
    .select()
    .from(settlementObligations)
    .where(eq(settlementObligations.matchId, matchId))
    .orderBy(asc(settlementObligations.createdAt), asc(settlementObligations.id))
  const accounts = rows.length > 0 ? await participantAccounts(tx, matchId) : new Map()
  const [waiver] = await tx
    .select()
    .from(settlementWaivers)
    .where(eq(settlementWaivers.matchId, matchId))
  return {
    obligations: rows.map((r) => toObligationDto(r, ctx, accounts, now)),
    waiver: waiver ? toWaiverDto(waiver) : null,
  }
}

// ---------------------------------------------------------------------------
// Event log

export async function appendMatchEvent(
  tx: Tx,
  match: Pick<PostRow, 'id' | 'clubId' | 'guestClubId'>,
  e: {
    code: MatchEventCode
    actor: MatchEventActor
    at: Date
    obligationId?: string | null
    actorUserId?: string | null
    operatorId?: string | null
    params?: EventParams
  },
) {
  await tx.insert(matchEvents).values({
    matchId: match.id,
    hostClubId: match.clubId,
    guestClubId: match.guestClubId,
    obligationId: e.obligationId ?? null,
    code: e.code,
    actor: e.actor,
    actorUserId: e.actorUserId || null,
    operatorId: e.operatorId ?? null,
    at: e.at,
    params: e.params ?? {},
  })
}

/** Command and actor as stored in an event, so foldObligation can replay it. */
function commandParams(actor: ObligationActor, cmd: ObligationCommand): EventParams {
  switch (cmd.type) {
    case 'mark_paid':
      return { by: actor, command: cmd.type, bankReference: cmd.bankReference }
    case 'open_dispute':
      return { by: actor, command: cmd.type, reason: cmd.reason }
    case 'resolve_dispute':
      return { by: actor, command: cmd.type, outcome: cmd.outcome }
    case 'confirm_receipt':
    case 'write_off':
    case 'mark_overdue':
      return { by: actor, command: cmd.type }
  }
}

const eventActor = (
  match: Pick<PostRow, 'clubId' | 'guestClubId'>,
  r: ObligationRow,
  actor: ObligationActor,
): MatchEventActor => {
  if (actor === 'operator' || actor === 'system') return actor
  const clubId = actor === 'debtor' ? r.debtorClubId : r.creditorClubId
  return clubId === match.clubId ? 'host' : 'guest'
}

// ---------------------------------------------------------------------------
// Creating obligations when a match ends

async function insertObligation(
  tx: Tx,
  match: PostRow,
  o: PlannedObligation,
  now: Date,
  actor: MatchEventActor,
) {
  const clubOf = (s: MatchSide) => (s === 'host' ? match.clubId : match.guestClubId!)
  const dueAt = obligationDueAt(now)
  const row = await insertWithFreshReference(tx, {
    matchId: match.id,
    hostClubId: match.clubId,
    guestClubId: match.guestClubId!,
    debtorClubId: clubOf(o.debtor),
    creditorClubId: clubOf(o.creditor),
    kind: o.kind,
    reason: o.reason,
    amount: o.amount,
    dueAt,
  })
  await appendMatchEvent(tx, match, {
    code: 'settlement_obligation_created',
    actor,
    at: now,
    obligationId: row.id,
    params: {
      kind: o.kind,
      reason: o.reason,
      amount: o.amount,
      debtorSide: o.debtor,
      dueAt: dueAt.toISOString(),
    },
  })
  return row
}

/** The unique constraint on obligation reference codes (Drizzle's default name). */
export const OBLIGATION_REFERENCE_KEY = 'settlement_obligations_reference_code_unique'
const REFERENCE_ATTEMPTS = 5

/**
 * Inserts an obligation with a new random reference code. A reference
 * collision (40 random bits) is retried inside a savepoint; any other
 * violation, such as a second open obligation for the match, is a real error.
 */
async function insertWithFreshReference(
  tx: Tx,
  values: Omit<typeof settlementObligations.$inferInsert, 'referenceCode'>,
): Promise<ObligationRow> {
  for (let attempt = 1; ; attempt++) {
    try {
      const [row] = await tx.transaction((sp) =>
        sp
          .insert(settlementObligations)
          .values({
            ...values,
            referenceCode: generateReferenceCode(undefined, OBLIGATION_REFERENCE_PREFIX),
          })
          .returning(),
      )
      return row!
    } catch (e) {
      if (!isUniqueViolation(e, OBLIGATION_REFERENCE_KEY) || attempt >= REFERENCE_ATTEMPTS) throw e
    }
  }
}

/**
 * Settles the deposit of a match that just reached a terminal state, in the
 * caller's transaction (match row locked): deposit status, and the obligation
 * the Art. 328 rules give (ADR 0026).
 */
export async function settleClosedMatch(
  tx: Tx,
  match: PostRow,
  terminal: TerminalStatus,
  lateCancel: boolean,
  now: Date,
  actor: MatchEventActor,
): Promise<SettlementPlan> {
  const [dep] = await tx.select().from(deposits).where(eq(deposits.matchId, match.id)).for('update')
  const plan = planSettlement({
    terminal,
    lateCancel,
    depositAmount: match.depositAmount,
    depositPaid: dep?.status === 'paid',
    penaltyWaived: false,
  })
  if (dep) {
    const status = settledDepositStatus(
      dep.status,
      plan.deposit === 'forfeit' ? 'forfeit' : 'refund',
    )
    if (status !== dep.status) {
      await tx.update(deposits).set({ status, settledAt: now }).where(eq(deposits.id, dep.id))
    }
  }
  for (const o of plan.obligations) await insertObligation(tx, match, o, now, actor)
  return plan
}

// ---------------------------------------------------------------------------
// Obligation commands

async function lockObligation(tx: Tx, ctx: ClubContext, obligationId: string) {
  const [row] = await tx
    .select()
    .from(settlementObligations)
    .where(
      and(
        eq(settlementObligations.id, obligationId),
        or(
          eq(settlementObligations.debtorClubId, ctx.clubId),
          eq(settlementObligations.creditorClubId, ctx.clubId),
        ),
      ),
    )
    .for('update')
  if (!row) throw notFound('Obligation')
  return row
}

async function matchParties(tx: Tx, matchId: string) {
  const [m] = await tx
    .select({ id: matchPosts.id, clubId: matchPosts.clubId, guestClubId: matchPosts.guestClubId })
    .from(matchPosts)
    .where(eq(matchPosts.id, matchId))
  if (!m) throw notFound('Match')
  return m
}

/**
 * Applies one command to a locked obligation: projection, event and the
 * debtor's reputation, all in the caller's transaction. A replay changes nothing.
 */
export async function applyObligationCommand(
  tx: Tx,
  row: ObligationRow,
  actor: ObligationActor,
  cmd: ObligationCommand,
  now: Date,
  who: { userId?: string | null; operatorId?: string | null } = {},
): Promise<ObligationRow> {
  const before = toObligationState(row)
  const d = decideObligation(before, actor, cmd, now)
  if (!d.ok) throw new MatchError(d.code)
  if (!d.event) return row
  const [updated] = await tx
    .update(settlementObligations)
    .set(columnsOf(d.next))
    .where(
      and(eq(settlementObligations.id, row.id), eq(settlementObligations.version, row.version)),
    )
    .returning()
  // The row is locked, so the version cannot have moved; this guards against misuse.
  if (!updated) throw new MatchError('invalid_transition')
  const match = await matchParties(tx, row.matchId)
  await appendMatchEvent(tx, match, {
    code: d.event,
    actor: eventActor(match, row, actor),
    at: now,
    obligationId: row.id,
    actorUserId: who.userId ?? null,
    operatorId: actor === 'operator' ? (who.operatorId ?? 'operator') : null,
    params: commandParams(actor, cmd),
  })
  const delta = settlementReputationDelta(before, d.next)
  if (delta.overdue !== 0 || delta.settled !== 0 || delta.settledLate !== 0) {
    const change: UnpaidObligationChange | null =
      delta.overdue === 1
        ? { type: 'flagged', obligationId: row.id, overdueAt: d.next.overdueAt ?? now }
        : delta.overdue === -1
          ? { type: 'cleared', obligationId: row.id }
          : null
    await recordSettlementDelta(tx, row.debtorClubId, delta, change)
  }
  if (d.event === 'settlement_obligation_overdue') {
    await publishObligationOverdue(tx, updated, d.next.overdueAt ?? now)
  }
  return updated
}

async function obligationCommand(
  db: Database,
  ctx: ClubContext,
  obligationId: string,
  cmdFor: (role: ObligationRole) => ObligationCommand,
  now: Date,
): Promise<SettlementObligationDto> {
  requireAdmin(ctx)
  const id = assertId(obligationId, 'Obligation')
  return withMatchClub(db, ctx, async (tx) => {
    const row = await lockObligation(tx, ctx, id)
    const role: ObligationRole = row.debtorClubId === ctx.clubId ? 'debtor' : 'creditor'
    const updated = await applyObligationCommand(tx, row, role, cmdFor(role), now, {
      userId: ctx.userId,
    })
    return toObligationDto(updated, ctx, await participantAccounts(tx, row.matchId), now)
  })
}

export async function listObligations(
  db: Database,
  ctx: ClubContext,
  rawQuery: ObligationListQuery = {},
  now: Date = new Date(),
): Promise<SettlementObligationDto[]> {
  const q = ObligationListQuerySchema.parse(rawQuery)
  return withMatchClub(db, ctx, async (tx) => {
    const mine =
      q.role === 'debtor'
        ? eq(settlementObligations.debtorClubId, ctx.clubId)
        : q.role === 'creditor'
          ? eq(settlementObligations.creditorClubId, ctx.clubId)
          : or(
              eq(settlementObligations.debtorClubId, ctx.clubId),
              eq(settlementObligations.creditorClubId, ctx.clubId),
            )
    const rows = await tx
      .select()
      .from(settlementObligations)
      .where(q.status ? and(mine, eq(settlementObligations.status, q.status)) : mine)
      .orderBy(desc(settlementObligations.dueAt), desc(settlementObligations.id))
      .limit(200)
    const out: SettlementObligationDto[] = []
    const cache = new Map<string, Map<string, Account>>()
    for (const r of rows) {
      let accounts = cache.get(r.matchId)
      if (!accounts) {
        accounts = await participantAccounts(tx, r.matchId)
        cache.set(r.matchId, accounts)
      }
      out.push(toObligationDto(r, ctx, accounts, now))
    }
    return out
  })
}

export async function getObligation(
  db: Database,
  ctx: ClubContext,
  obligationId: string,
  now: Date = new Date(),
): Promise<SettlementObligationDto> {
  const id = assertId(obligationId, 'Obligation')
  return withMatchClub(db, ctx, async (tx) => {
    const [row] = await tx
      .select()
      .from(settlementObligations)
      .where(
        and(
          eq(settlementObligations.id, id),
          or(
            eq(settlementObligations.debtorClubId, ctx.clubId),
            eq(settlementObligations.creditorClubId, ctx.clubId),
          ),
        ),
      )
    if (!row) throw notFound('Obligation')
    return toObligationDto(row, ctx, await participantAccounts(tx, row.matchId), now)
  })
}

/** The debtor reports its transfer; the creditor still confirms. */
export function markObligationPaid(
  db: Database,
  ctx: ClubContext,
  obligationId: string,
  raw: MarkObligationPaidInput = {},
  now: Date = new Date(),
) {
  const input = MarkObligationPaidInputSchema.parse(raw)
  return obligationCommand(
    db,
    ctx,
    obligationId,
    () => ({ type: 'mark_paid', bankReference: input.bankReference ?? null }),
    now,
  )
}

/** The creditor confirms the money arrived (SePay cannot see transfers between clubs). */
export function confirmObligationReceipt(
  db: Database,
  ctx: ClubContext,
  obligationId: string,
  now: Date = new Date(),
) {
  return obligationCommand(db, ctx, obligationId, () => ({ type: 'confirm_receipt' }), now)
}

export function openObligationDispute(
  db: Database,
  ctx: ClubContext,
  obligationId: string,
  raw: OpenDisputeInput,
  now: Date = new Date(),
) {
  const input = OpenDisputeInputSchema.parse(raw)
  return obligationCommand(
    db,
    ctx,
    obligationId,
    () => ({ type: 'open_dispute', reason: input.reason }),
    now,
  )
}

/** A side concedes: the debtor accepts it is unpaid; the creditor confirms or forgives. */
export function resolveObligationDispute(
  db: Database,
  ctx: ClubContext,
  obligationId: string,
  raw: ResolveDisputeInput,
  now: Date = new Date(),
) {
  const input = ResolveDisputeInputSchema.parse(raw)
  return obligationCommand(
    db,
    ctx,
    obligationId,
    () => ({ type: 'resolve_dispute', outcome: input.outcome }),
    now,
  )
}

/** The creditor forgives an unpaid obligation. */
export function writeOffObligation(
  db: Database,
  ctx: ClubContext,
  obligationId: string,
  now: Date = new Date(),
) {
  return obligationCommand(db, ctx, obligationId, () => ({ type: 'write_off' }), now)
}

// ---------------------------------------------------------------------------
// Penalty waiver

type MatchLoader = (
  tx: Tx,
  ctx: ClubContext,
  matchId: string,
  now: Date,
) => Promise<{ row: PostRow; side: MatchSide }>

async function penaltyContext(tx: Tx, row: PostRow) {
  const fault = isTerminal(row.status) ? faultOf(row.status, row.lateCancel) : null
  const [dep] = await tx.select().from(deposits).where(eq(deposits.matchId, row.id)).for('update')
  const [waiver] = await tx
    .select()
    .from(settlementWaivers)
    .where(eq(settlementWaivers.matchId, row.id))
    .for('update')
  const open = await tx
    .select()
    .from(settlementObligations)
    .where(eq(settlementObligations.matchId, row.id))
    .orderBy(desc(settlementObligations.createdAt))
    .for('update')
  const penalty = open.find((o) => o.kind === 'double_refund')
  return {
    fault,
    waived: waiver?.status === 'accepted',
    depositPaid: dep !== undefined && dep.paidAt !== null,
    deposit: dep,
    penalty,
    waiver,
  }
}

/**
 * Proposes waiving the penalty of an ended match (both sides must agree).
 * Returns the updated match view through `view`.
 */
export async function proposeWaiverInTx(
  tx: Tx,
  ctx: ClubContext,
  row: PostRow,
  side: MatchSide,
  input: ProposeWaiverInput,
  now: Date,
) {
  const p = await penaltyContext(tx, row)
  const decision = decideWaiverProposal(
    {
      fault: p.fault,
      waived: p.waived,
      depositPaid: p.depositPaid,
      penaltyObligationPending: p.penalty ? p.penalty.status === 'pending' : null,
    },
    toWaiverState(p.waiver),
    side,
    input.reason,
    now,
  )
  if (!decision.ok) throw new MatchError(decision.code)
  if (!decision.changed) return
  const values = {
    status: decision.next.status,
    proposedBy: decision.next.proposedBy,
    reason: decision.next.reason,
    proposedAt: decision.next.proposedAt,
    answeredAt: null,
  }
  if (p.waiver) {
    await tx
      .update(settlementWaivers)
      .set({ ...values, version: p.waiver.version + 1 })
      .where(eq(settlementWaivers.id, p.waiver.id))
  } else {
    await tx.insert(settlementWaivers).values({
      ...values,
      matchId: row.id,
      hostClubId: row.clubId,
      guestClubId: row.guestClubId!,
    })
  }
  await appendMatchEvent(tx, row, {
    code: 'settlement_waiver_proposed',
    actor: side,
    at: now,
    actorUserId: ctx.userId,
    params: { reason: input.reason },
  })
}

export async function proposeSettlementWaiver(
  db: Database,
  ctx: ClubContext,
  matchId: string,
  raw: ProposeWaiverInput,
  now: Date,
  load: MatchLoader,
) {
  requireAdmin(ctx)
  const id = assertId(matchId, 'Match')
  const input = ProposeWaiverInputSchema.parse(raw)
  return withMatchClub(db, ctx, async (tx) => {
    const { row, side } = await load(tx, ctx, id, now)
    await proposeWaiverInTx(tx, ctx, row, side, input, now)
    return row
  })
}

/** The other side answers; accepting turns the penalty into a plain refund. */
export async function answerSettlementWaiver(
  db: Database,
  ctx: ClubContext,
  matchId: string,
  raw: AnswerWaiverInput,
  now: Date,
  load: MatchLoader,
) {
  requireAdmin(ctx)
  const id = assertId(matchId, 'Match')
  const input = AnswerWaiverInputSchema.parse(raw)
  return withMatchClub(db, ctx, async (tx) => {
    const { row, side } = await load(tx, ctx, id, now)
    const p = await penaltyContext(tx, row)
    const decision = decideWaiverAnswer(toWaiverState(p.waiver), side, input.accept, now)
    if (!decision.ok) throw new MatchError(decision.code)
    if (!decision.changed) return row
    if (input.accept) {
      // Re-check under the locks: the penalty must still be in force and unpaid.
      if (p.fault === null || !p.depositPaid) throw new MatchError('no_penalty_to_waive')
      if (p.penalty && p.penalty.status !== 'pending') {
        throw new MatchError('obligation_not_pending')
      }
    }
    await tx
      .update(settlementWaivers)
      .set({ status: decision.next.status, answeredAt: now, version: p.waiver!.version + 1 })
      .where(eq(settlementWaivers.id, p.waiver!.id))
    await appendMatchEvent(tx, row, {
      code: input.accept ? 'settlement_waiver_accepted' : 'settlement_waiver_declined',
      actor: side,
      at: now,
      actorUserId: ctx.userId,
      params: { reason: decision.next.reason },
    })
    if (input.accept) {
      await applyWaiver(tx, row, p.deposit, p.penalty, now)
      if (decision.next.reason !== 'mutual_agreement') await excuseFault(tx, row, p.fault!)
    }
    return row
  })
}

/**
 * A confirmed no-fault waiver (weather, venue closed) also takes the no-show or
 * late cancel out of the at-fault team's reliability record. A waiver by mutual
 * agreement waives the money only: the record stays.
 */
async function excuseFault(tx: Tx, row: PostRow, fault: MatchSide) {
  const clubId = fault === 'host' ? row.clubId : row.guestClubId!
  const noShow = row.status === 'no_show_host' || row.status === 'no_show_guest'
  await removeReliability(
    tx,
    clubId,
    noShow ? 'no_show' : 'late_cancel',
    noShow ? row.startsAt : (row.closedAt ?? row.startsAt),
  )
}

/** Replaces the penalty with the no-fault settlement (plain refund). */
async function applyWaiver(
  tx: Tx,
  row: PostRow,
  dep: typeof deposits.$inferSelect | undefined,
  penalty: ObligationRow | undefined,
  now: Date,
) {
  const plan = planSettlement({
    terminal: row.status as TerminalStatus,
    lateCancel: row.lateCancel,
    depositAmount: row.depositAmount,
    depositPaid: dep !== undefined && dep.paidAt !== null,
    penaltyWaived: true,
  })
  if (penalty) await applyObligationCommand(tx, penalty, 'system', { type: 'write_off' }, now)
  if (dep && dep.status === 'forfeited') {
    await tx
      .update(deposits)
      .set({ status: 'refunded', settledAt: now })
      .where(eq(deposits.id, dep.id))
  }
  for (const o of plan.obligations) await insertObligation(tx, row, o, now, 'system')
}

/** A cancel for weather or a closed venue: propose the no-fault settlement right away. */
export async function proposeNoFaultAfterCancel(
  tx: Tx,
  ctx: ClubContext,
  row: PostRow,
  side: MatchSide,
  reason: CancelReason,
  now: Date,
) {
  if (reason === 'team_decision') return
  if (faultOf(row.status as TerminalStatus, row.lateCancel) === null) return
  await proposeWaiverInTx(tx, ctx, row, side, { reason }, now)
}

// ---------------------------------------------------------------------------
// Event log reads

export async function listMatchEvents(
  db: Database,
  ctx: ClubContext,
  matchId: string,
): Promise<MatchEventDto[]> {
  const id = assertId(matchId, 'Match')
  return withMatchClub(db, ctx, async (tx) => {
    const [m] = await tx
      .select({ id: matchPosts.id })
      .from(matchPosts)
      .where(
        and(
          eq(matchPosts.id, id),
          or(eq(matchPosts.clubId, ctx.clubId), eq(matchPosts.guestClubId, ctx.clubId)),
        ),
      )
    if (!m) throw notFound('Match')
    const rows = await tx
      .select()
      .from(matchEvents)
      .where(eq(matchEvents.matchId, id))
      .orderBy(asc(matchEvents.at), asc(matchEvents.id))
      .limit(500)
    return rows.map((r) => ({
      id: r.id,
      code: r.code,
      actor: r.actor,
      obligationId: r.obligationId,
      at: r.at,
      params: r.params,
    }))
  })
}

export type { DisputeResolution }
