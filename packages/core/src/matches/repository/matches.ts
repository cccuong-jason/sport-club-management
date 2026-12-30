import { randomBytes } from 'node:crypto'
import type {
  AnswerWaiverInput,
  GameAmenity,
  GameFormat,
  GenderMix,
  HostReliability,
  PostState,
  CancelMatchInput,
  CheckinInput,
  FairPlayInput,
  FairPlayTag,
  MatchPostInput,
  MatchResultInput,
  MatchSide,
  MatchStatus,
  ProposeWaiverInput,
} from '@scm/contract'
import {
  CancelMatchInput as CancelMatchInputSchema,
  FairPlayInput as FairPlayInputSchema,
  MatchPostInput as MatchPostInputSchema,
  MatchResultInput as MatchResultInputSchema,
  CheckinInput as CheckinInputSchema,
} from '@scm/contract'
import { and, asc, desc, eq, gt, inArray, isNotNull, ne, or, sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import { clubs } from '../../db/schema'
import { venues } from '../../db/venue-schema'
import {
  checkins,
  deposits,
  fairPlayRatings,
  matchParticipants,
  matchPosts,
  matchResults,
  paymentAccounts,
  sports,
} from '../../db/schema-matches'
import type { ClubContext } from '../../domain/context'
import { noteForVisitor } from '../../domain/visitor'
import { clubHostReliability } from '../../host-reliability/repository'
import { assertId, notFound, requireAdmin } from '../../repositories/guards'
import { placeDistricts } from '../../venue-truth/repository/districts'
import {
  noopVenueObservationSink,
  validateCheckin,
  type VenueObservationSink,
} from '../domain/checkin'
import { MatchError } from '../domain/errors'
import { generateReferenceCode } from '../domain/reference'
import { DAY_MS, MATCH_RULES } from '../domain/rules'
import {
  acceptBy,
  applyResultReport,
  autoConfirmDue,
  decide,
  depositDueAt,
  depositPayers,
  dueTimeout,
  feeShares,
  isTerminal,
  lateCancelFrom,
  otherSide,
  type MatchActor,
  type MatchCommand,
  type MatchFacts,
  type ResultProposal,
  type TerminalStatus,
} from '../domain/state-machine'
import { postState } from '../domain/post-state'
import { buildVietQr } from '../domain/vietqr'
import { finalizationDue } from '../domain/result-dispute'
import {
  DEFAULT_PHONE_VERIFICATION_CONFIG,
  type PhoneVerificationConfig,
} from '../../phone-verification/domain'
import { hasVerifiedPhone } from '../../phone-verification/repository'
import { loadAttendanceParts, type AttendanceParts } from './attendance-store'
import { recordFairPlay, recordPlayedResult, recordReliability } from './reputation'
import {
  applyDisputeCommand,
  assertResultOpenToClubs,
  lockDisputeOfMatch,
  recordCounterClaim,
  toDisputeState,
  type DisputeRow,
} from './result-dispute-store'
import {
  answerSettlementWaiver as answerWaiver,
  appendMatchEvent,
  proposeNoFaultAfterCancel,
  proposeSettlementWaiver as proposeWaiver,
  settleClosedMatch,
  settlementOfMatch,
  type SettlementObligationDto,
  type SettlementWaiverDto,
} from './settlement'
import { isUniqueViolation, withMatchClub, withShareToken } from './tx'
import {
  publishDepositPaid,
  publishMatchAccepted,
  publishMatchClosed,
} from '../../notifications/producers/matches'

type PostRow = typeof matchPosts.$inferSelect
type DepositRow = typeof deposits.$inferSelect
type ResultRow = typeof matchResults.$inferSelect

// ---------------------------------------------------------------------------
// DTOs

export type MatchPostPublicView = {
  id: string
  shareToken: string
  status: MatchStatus
  hostClubId: string
  hostClubName: string
  hostReliability: HostReliability
  venue: {
    venueId: string | null
    name: string
    address: string | null
    district: string | null
    location: { lat: number; lng: number } | null
  }
  startsAt: Date
  endsAt: Date
  sport: string
  format: GameFormat
  pitchType: PostRow['pitchType']
  levelMin: number
  levelMax: number
  postState: PostState
  genderMix: GenderMix | null
  amenities: GameAmenity[]
  postedAt: Date
  feeSplit: PostRow['feeSplit']
  pitchFee: number | null
  feeShares: { host: number; guest: number } | null
  depositAmount: number
  lateCancelHours: number
  visibility: PostRow['visibility']
  note: string | null
  acceptBy: Date
}

export type DepositDto = {
  id: string
  payerSide: MatchSide
  payerClubId: string
  payeeClubId: string
  amount: number
  status: DepositRow['status']
  referenceCode: string
  dueAt: Date
  paidAt: Date | null
  payee: { bankBin: string; accountNumber: string; accountName: string } | null
  vietQr: string | null
}

export type MatchResultDto = {
  outcome: ResultRow['outcome']
  hostScore: number | null
  guestScore: number | null
  proposedBy: MatchSide
  proposedAt: Date
  confirmedAt: Date | null
  confirmedBy: ResultRow['confirmedBy']
  disputed: boolean
}

export type MatchViewDto = MatchPostPublicView & {
  viewerSide: MatchSide
  guestClubId: string | null
  guestClubName: string | null
  acceptedAt: Date | null
  depositDueAt: Date | null
  lateCancelFrom: Date
  closedAt: Date | null
  cancelReason: PostRow['cancelReason']
  deposits: DepositDto[]
  result: MatchResultDto | null
  myCheckins: number
  obligations: SettlementObligationDto[]
  waiver: SettlementWaiverDto | null
} & AttendanceParts

const facts = (r: PostRow): MatchFacts => ({
  status: r.status,
  startsAt: r.startsAt,
  endsAt: r.endsAt,
  depositAmount: r.depositAmount,
  lateCancelHours: r.lateCancelHours,
  depositDueAt: r.depositDueAt,
})

/** Fee shares from the post's own terms (never from the result, ADR 0031). */
export function postFeeShares(
  r: Pick<PostRow, 'feeSplit' | 'pitchFee' | 'hostFeeShare' | 'guestFeeShare'>,
) {
  const custom =
    r.hostFeeShare !== null && r.guestFeeShare !== null
      ? { host: r.hostFeeShare, guest: r.guestFeeShare }
      : null
  return feeShares(r.feeSplit, r.pitchFee, custom)
}

/** What a post shows beyond its own row (ADR 0057). */
type PostExtras = { hostReliability: HostReliability; district: string | null }

async function postExtras(tx: Tx, rows: readonly PostRow[]): Promise<PostExtras[]> {
  const hosts = await clubHostReliability(
    tx,
    rows.map((r) => r.clubId),
  )
  const districts = await placeDistricts(
    tx,
    rows.map((r) => ({ venueId: r.venueId, address: r.venueAddress })),
  )
  return rows.map((r, i) => ({
    hostReliability: hosts.get(r.clubId)!,
    district: districts[i] ?? null,
  }))
}

function toPublic(r: PostRow, x: PostExtras): MatchPostPublicView {
  return {
    id: r.id,
    shareToken: r.shareToken,
    status: r.status,
    hostClubId: r.clubId,
    hostClubName: r.hostClubName,
    hostReliability: x.hostReliability,
    venue: {
      venueId: r.venueId,
      name: r.venueName,
      address: r.venueAddress,
      district: x.district,
      location:
        r.venueLat !== null && r.venueLng !== null ? { lat: r.venueLat, lng: r.venueLng } : null,
    },
    startsAt: r.startsAt,
    endsAt: r.endsAt,
    sport: r.sport,
    format: r.format,
    pitchType: r.pitchType,
    levelMin: r.levelMin,
    levelMax: r.levelMax,
    postState: postState(r.status),
    genderMix: r.genderMix,
    amenities: r.amenities,
    postedAt: r.createdAt,
    feeSplit: r.feeSplit,
    pitchFee: r.pitchFee,
    feeShares: postFeeShares(r),
    depositAmount: r.depositAmount,
    lateCancelHours: r.lateCancelHours,
    visibility: r.visibility,
    note: r.note,
    acceptBy: acceptBy(facts(r)),
  }
}

const sideOf = (r: PostRow, clubId: string): MatchSide | null =>
  r.clubId === clubId ? 'host' : r.guestClubId === clubId ? 'guest' : null

function toProposal(r: ResultRow | undefined): ResultProposal | null {
  if (!r || r.confirmedAt) return null
  return {
    outcome: r.outcome,
    hostScore: r.hostScore,
    guestScore: r.guestScore,
    proposedBy: r.proposedBy,
    proposedAt: r.proposedAt,
    disputed: r.disputed,
  }
}

/** `parts` comes preloaded when many matches are read at once. */
export async function buildView(
  tx: Tx,
  ctx: ClubContext,
  r: PostRow,
  now: Date = new Date(),
  extras?: PostExtras,
  parts?: AttendanceParts,
): Promise<MatchViewDto> {
  const side = sideOf(r, ctx.clubId)!
  // Sequential on purpose: one transaction is one connection.
  const sides = await tx.select().from(matchParticipants).where(eq(matchParticipants.matchId, r.id))
  const deps = await tx
    .select()
    .from(deposits)
    .where(eq(deposits.matchId, r.id))
    .orderBy(desc(deposits.payerSide))
  const [result] = await tx.select().from(matchResults).where(eq(matchResults.matchId, r.id))
  const [mine] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(checkins)
    .where(and(eq(checkins.clubId, ctx.clubId), eq(checkins.matchId, r.id)))
  const admin = ctx.role === 'admin'
  const settlement = await settlementOfMatch(tx, ctx, r.id, now)
  const x = extras ?? (await postExtras(tx, [r]))[0]!
  const attendance = parts ?? (await loadAttendanceParts(tx, ctx, [r], now)).get(r.id)!
  return {
    ...toPublic(r, x),
    viewerSide: side,
    guestClubId: r.guestClubId,
    guestClubName: sides.find((p) => p.side === 'guest')?.clubName ?? null,
    acceptedAt: r.acceptedAt,
    depositDueAt: r.depositDueAt,
    lateCancelFrom: lateCancelFrom(facts(r)),
    closedAt: r.closedAt,
    cancelReason: r.cancelReason,
    deposits: deps.map((d) => toDepositDto(d, side, admin)),
    result: result
      ? {
          outcome: result.outcome,
          hostScore: result.hostScore,
          guestScore: result.guestScore,
          proposedBy: result.proposedBy,
          proposedAt: result.proposedAt,
          confirmedAt: result.confirmedAt,
          confirmedBy: result.confirmedBy,
          disputed: result.disputed,
        }
      : null,
    myCheckins: mine?.n ?? 0,
    obligations: settlement.obligations,
    waiver: settlement.waiver,
    ...attendance,
  }
}

function toDepositDto(d: DepositRow, viewerSide: MatchSide, admin: boolean): DepositDto {
  const payee = {
    bankBin: d.payeeBankBin,
    accountNumber: d.payeeAccountNumber,
    accountName: d.payeeAccountName,
  }
  const payable = admin && d.status === 'pending' && d.payerSide === viewerSide
  return {
    id: d.id,
    payerSide: d.payerSide,
    payerClubId: d.payerClubId,
    payeeClubId: d.payeeClubId,
    amount: d.amount,
    status: d.status,
    referenceCode: d.referenceCode,
    dueAt: d.dueAt,
    paidAt: d.paidAt,
    payee: admin ? payee : null,
    vietQr: payable ? buildVietQr({ ...payee, amount: d.amount, purpose: d.referenceCode }) : null,
  }
}

// ---------------------------------------------------------------------------
// Internals shared by every operation

/** Loads a match the acting club takes part in, locked, with due timeouts applied. */
export async function loadForUpdate(tx: Tx, ctx: ClubContext, matchId: string, now: Date) {
  const [row] = await tx
    .select()
    .from(matchPosts)
    .where(
      and(
        eq(matchPosts.id, matchId),
        or(eq(matchPosts.clubId, ctx.clubId), eq(matchPosts.guestClubId, ctx.clubId)),
      ),
    )
    .for('update')
  if (!row) throw notFound('Match')
  const current = await applyTimeouts(tx, row, now)
  return { row: current, side: sideOf(current, ctx.clubId)! }
}

function decideOrThrow(r: PostRow, actor: MatchActor, cmd: MatchCommand, now: Date) {
  const d = decide(facts(r), actor, cmd, now)
  if (!d.ok) throw new MatchError(d.code)
  return d
}

/**
 * Lazy timeouts: an expired post or unpaid deposit, or a result nobody
 * answered, takes effect the next time anyone touches the match (a sweeper
 * job can call the same code later).
 */
export async function applyTimeouts(tx: Tx, r: PostRow, now: Date): Promise<PostRow> {
  if (dueTimeout(facts(r), now)) {
    const closed = await closeMatch(tx, r, 'expired', false, now, { actor: 'system' })
    await appendMatchEvent(tx, closed, {
      code: r.status === 'pending_deposit' ? 'match_deposit_expired' : 'match_acceptance_closed',
      actor: 'system',
      at: now,
      params: { from: r.status },
    })
    return closed
  }
  if (r.status === 'confirmed') {
    const [res] = await tx.select().from(matchResults).where(eq(matchResults.matchId, r.id))
    const proposal = toProposal(res)
    if (proposal && autoConfirmDue(proposal, r.endsAt, now)) {
      await tx
        .update(matchResults)
        .set({ confirmedAt: now, confirmedBy: 'auto' })
        .where(eq(matchResults.matchId, r.id))
      // The event comes first so the timeline reads: confirmed, then the obligation it created.
      await appendMatchEvent(tx, r, {
        code: 'match_result_auto_confirmed',
        actor: 'system',
        at: now,
        params: { outcome: proposal.outcome, proposedBy: proposal.proposedBy },
      })
      return closeMatch(tx, r, proposal.outcome, false, now, { result: proposal, actor: 'system' })
    }
    // A decided dispute becomes final when its appeal window passes (ADR 0041).
    const dispute = await lockDisputeOfMatch(tx, r.id)
    if (dispute && finalizationDue(toDisputeState(dispute), now)) {
      return finalizeDisputedResult(tx, r, dispute, now)
    }
  }
  return r
}

/**
 * Makes a decided dispute final and closes the match on the decision, in the caller's
 * transaction (match row locked): a result is confirmed as `operator`, a void closes the
 * match as `voided` (no fault, deposit refunded, no rating). Effects apply once: the
 * dispute is final afterwards and the match terminal. Not due: the match is returned as is.
 */
export async function finalizeDisputedResult(
  tx: Tx,
  r: PostRow,
  dispute: DisputeRow,
  now: Date,
): Promise<PostRow> {
  if (r.status !== 'confirmed') return r
  const { state, event } = await applyDisputeCommand(tx, r, dispute, { type: 'finalize' }, now, {
    actor: 'system',
  })
  if (!event || state.status !== 'final' || !state.decision) return r
  const d = state.decision
  if (d.verdict === 'void') {
    decideOrThrow(r, 'system', { type: 'void' }, now)
    return closeMatch(tx, r, 'voided', false, now, { actor: 'system', disputeId: dispute.id })
  }
  decideOrThrow(r, 'system', { type: 'finalize', outcome: d.outcome }, now)
  await tx
    .update(matchResults)
    .set({
      outcome: d.outcome,
      hostScore: d.hostScore,
      guestScore: d.guestScore,
      confirmedAt: now,
      confirmedBy: 'operator',
    })
    .where(eq(matchResults.matchId, r.id))
  return closeMatch(tx, r, d.outcome, false, now, {
    result: { hostScore: d.hostScore, guestScore: d.guestScore },
    actor: 'system',
  })
}

/**
 * Ends a match: status, deposit settlement and obligations (Art. 328, ADR 0026)
 * and reputation, in the caller's transaction. The score only feeds the level
 * rating; it never changes who owes what.
 */
async function closeMatch(
  tx: Tx,
  r: PostRow,
  terminal: TerminalStatus,
  lateCancel: boolean,
  now: Date,
  opts: {
    actor: 'host' | 'guest' | 'system'
    result?: Pick<ResultProposal, 'hostScore' | 'guestScore'>
    cancelReason?: PostRow['cancelReason']
    /** The dispute an operator voided the match in (ADR 0041). */
    disputeId?: string
  },
): Promise<PostRow> {
  const result = opts.result
  const [updated] = await tx
    .update(matchPosts)
    .set({ status: terminal, closedAt: now, lateCancel, cancelReason: opts.cancelReason ?? null })
    .where(eq(matchPosts.id, r.id))
    .returning()
  await publishMatchClosed(tx, updated!, terminal, lateCancel, now, result, opts.disputeId)

  await settleClosedMatch(tx, updated!, terminal, lateCancel, now, opts.actor)

  if (r.guestClubId) {
    const clubOf = (s: MatchSide) => (s === 'host' ? r.clubId : r.guestClubId!)
    switch (terminal) {
      case 'played':
        await recordReliability(tx, r.clubId, 'showed', r.startsAt)
        await recordReliability(tx, r.guestClubId, 'showed', r.startsAt)
        if (result && result.hostScore !== null && result.guestScore !== null) {
          await recordPlayedResult(
            tx,
            r.clubId,
            r.guestClubId,
            result.hostScore,
            result.guestScore,
            r.startsAt,
          )
        }
        break
      case 'no_show_host':
      case 'no_show_guest': {
        const absent: MatchSide = terminal === 'no_show_host' ? 'host' : 'guest'
        await recordReliability(tx, clubOf(absent), 'no_show', r.startsAt)
        await recordReliability(tx, clubOf(otherSide(absent)), 'showed', r.startsAt)
        break
      }
      case 'cancelled_by_host':
      case 'cancelled_by_guest':
        if (lateCancel) {
          await recordReliability(
            tx,
            clubOf(terminal === 'cancelled_by_host' ? 'host' : 'guest'),
            'late_cancel',
            now,
          )
        }
        break
      // A void decides nothing about attendance or level (ADR 0041).
      case 'expired':
      case 'voided':
        break
    }
  }
  return updated!
}

/** Marks a deposit paid and confirms the match when every required deposit is in. */
export async function markDepositPaid(
  tx: Tx,
  match: PostRow,
  depositId: string,
  how: { paidAt: Date; reconciledTxId?: string | null; confirmedBy?: string | null },
) {
  await tx
    .update(deposits)
    .set({
      status: 'paid',
      paidAt: how.paidAt,
      reconciledTxId: how.reconciledTxId ?? null,
      confirmedBy: how.confirmedBy ?? null,
    })
    .where(and(eq(deposits.id, depositId), eq(deposits.status, 'pending')))
  await publishDepositPaid(tx, match, depositId, how.paidAt)
  const [open] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(deposits)
    .where(and(eq(deposits.matchId, match.id), ne(deposits.status, 'paid')))
  if (open?.n === 0 && match.status === 'pending_deposit') {
    const d = decideOrThrow(match, 'system', { type: 'deposits_paid' }, how.paidAt)
    await tx.update(matchPosts).set({ status: d.next }).where(eq(matchPosts.id, match.id))
  }
}

function newShareToken() {
  return randomBytes(16).toString('base64url')
}

async function insertDeposit(tx: Tx, values: Omit<typeof deposits.$inferInsert, 'referenceCode'>) {
  // 40 random bits per code; a collision is astronomically rare but still retried.
  for (let attempt = 0; ; attempt++) {
    try {
      await tx.transaction((sp) =>
        sp.insert(deposits).values({ ...values, referenceCode: generateReferenceCode() }),
      )
      return
    } catch (e) {
      if (!isUniqueViolation(e) || attempt >= 4) throw e
    }
  }
}

// ---------------------------------------------------------------------------
// Host

/**
 * Rules that depend on the sport row (ADR 0052): the sport exists and is active, allows the
 * format, and the post names a pitch size exactly when the sport has them.
 */
async function checkSport(
  tx: Tx,
  input: { sport: string; format: GameFormat; pitchType?: PostRow['pitchType'] | null },
) {
  const [sport] = await tx.select().from(sports).where(eq(sports.id, input.sport))
  if (!sport || !sport.active) throw new MatchError('sport_not_supported')
  if (!sport.formats.includes(input.format)) throw new MatchError('format_not_supported')
  const pitch = input.pitchType ?? null
  if (
    sport.pitchTypes.length > 0
      ? pitch === null || !sport.pitchTypes.includes(pitch)
      : pitch !== null
  )
    throw new MatchError('pitch_type_mismatch')
}

/** Creates a draft. A deposit needs the club's receiving account (snapshotted now). */
export async function createMatchPost(
  db: Database,
  ctx: ClubContext,
  raw: MatchPostInput,
  now: Date = new Date(),
): Promise<MatchViewDto> {
  requireAdmin(ctx)
  const input = MatchPostInputSchema.parse(raw)
  return withMatchClub(db, ctx, async (tx) => {
    const [club] = await tx.select({ name: clubs.name }).from(clubs).where(eq(clubs.id, ctx.clubId))
    if (!club) throw notFound('Club')
    const [account] = await tx
      .select()
      .from(paymentAccounts)
      .where(eq(paymentAccounts.clubId, ctx.clubId))
    if (input.depositAmount > 0 && !account) throw new MatchError('payment_account_required')
    if (input.venueId) {
      // Venues are public rows (scm_app may read them); an unknown id is a 404, not an FK error.
      const [venue] = await tx
        .select({ id: venues.id })
        .from(venues)
        .where(eq(venues.id, input.venueId))
      if (!venue) throw notFound('Venue')
    }
    await checkSport(tx, input)
    const startsAt = new Date(input.startsAt)
    if (startsAt <= now) throw new MatchError('match_already_started')
    const [row] = await tx
      .insert(matchPosts)
      .values({
        clubId: ctx.clubId,
        hostClubName: club.name,
        createdBy: ctx.userId,
        status: 'draft',
        visibility: input.visibility,
        shareToken: newShareToken(),
        venueId: input.venueId ?? null,
        venueName: input.venueName,
        venueAddress: input.venueAddress ?? null,
        venueLat: input.venueLocation?.lat ?? null,
        venueLng: input.venueLocation?.lng ?? null,
        startsAt,
        endsAt: new Date(input.endsAt),
        sport: input.sport,
        format: input.format,
        pitchType: input.pitchType ?? null,
        levelMin: input.levelMin,
        levelMax: input.levelMax,
        genderMix: input.genderMix ?? null,
        amenities: input.amenities,
        feeSplit: input.feeSplit,
        pitchFee: input.pitchFee ?? null,
        hostFeeShare: input.feeSplit === 'custom' ? (input.customFeeShares?.host ?? null) : null,
        guestFeeShare: input.feeSplit === 'custom' ? (input.customFeeShares?.guest ?? null) : null,
        depositAmount: input.depositAmount,
        lateCancelHours: input.lateCancelHours,
        note: input.note ?? null,
        payeeBankBin: input.depositAmount > 0 ? account!.bankBin : null,
        payeeAccountNumber: input.depositAmount > 0 ? account!.accountNumber : null,
        payeeAccountName: input.depositAmount > 0 ? account!.accountName : null,
      })
      .returning()
    return buildView(tx, ctx, row!, now)
  })
}

/** Publishes a draft: from now on it can be accepted through its link (or the feed if public). */
export async function openMatchPost(
  db: Database,
  ctx: ClubContext,
  matchId: string,
  now: Date = new Date(),
): Promise<MatchViewDto> {
  requireAdmin(ctx)
  const id = assertId(matchId, 'Match')
  return withMatchClub(db, ctx, async (tx) => {
    const { row, side } = await loadForUpdate(tx, ctx, id, now)
    const d = decideOrThrow(row, side, { type: 'open' }, now)
    const [updated] = await tx
      .update(matchPosts)
      .set({ status: d.next })
      .where(eq(matchPosts.id, id))
      .returning()
    return buildView(tx, ctx, updated!, now)
  })
}

const ACTIVE: MatchStatus[] = ['draft', 'open', 'pending_deposit', 'confirmed']

/** The club's matches as host or guest. Members see them too (to check in). */
export async function listClubMatches(
  db: Database,
  ctx: ClubContext,
  scope: 'active' | 'past' = 'active',
  now: Date = new Date(),
): Promise<MatchViewDto[]> {
  return withMatchClub(db, ctx, async (tx) => {
    const rows = await tx
      .select()
      .from(matchPosts)
      .where(or(eq(matchPosts.clubId, ctx.clubId), eq(matchPosts.guestClubId, ctx.clubId)))
      .orderBy(scope === 'active' ? asc(matchPosts.startsAt) : desc(matchPosts.startsAt))
      .limit(200)
      .for('update')
    const current: PostRow[] = []
    for (const r of rows) current.push(await applyTimeouts(tx, r, now))
    const wanted = current.filter((r) => ACTIVE.includes(r.status) === (scope === 'active'))
    const page = wanted.slice(0, 100)
    const parts = await loadAttendanceParts(tx, ctx, page, now)
    const views: MatchViewDto[] = []
    const extras = await postExtras(tx, page)
    for (const [i, r] of page.entries())
      views.push(await buildView(tx, ctx, r, now, extras[i], parts.get(r.id)))
    return views
  })
}

export async function getClubMatch(
  db: Database,
  ctx: ClubContext,
  matchId: string,
  now: Date = new Date(),
): Promise<MatchViewDto> {
  const id = assertId(matchId, 'Match')
  return withMatchClub(db, ctx, async (tx) => {
    const { row } = await loadForUpdate(tx, ctx, id, now)
    return buildView(tx, ctx, row, now)
  })
}

/** A finished match of the acting club, seen from its side. */
export type ClubResultDto = {
  matchId: string
  sport: string
  startsAt: Date
  ourName: string
  theirName: string
  ourScore: number
  theirScore: number
}

/**
 * The club's latest match with a confirmed score, or null. A report nobody confirmed yet, a
 * disputed one and a walkover have no score to show. Read only: due timeouts are not applied.
 */
export async function getLatestClubResult(
  db: Database,
  ctx: ClubContext,
): Promise<ClubResultDto | null> {
  return withMatchClub(db, ctx, async (tx) => {
    const [row] = await tx
      .select({ post: matchPosts, host: matchResults.hostScore, guest: matchResults.guestScore })
      .from(matchPosts)
      .innerJoin(matchResults, eq(matchResults.matchId, matchPosts.id))
      .where(
        and(
          or(eq(matchPosts.clubId, ctx.clubId), eq(matchPosts.guestClubId, ctx.clubId)),
          eq(matchPosts.status, 'played'),
          eq(matchResults.outcome, 'played'),
          isNotNull(matchResults.confirmedAt),
        ),
      )
      .orderBy(desc(matchPosts.startsAt), desc(matchPosts.id))
      .limit(1)
    if (!row || row.host === null || row.guest === null) return null
    const scores = { host: row.host, guest: row.guest }
    const [guest] = await tx
      .select({ name: matchParticipants.clubName })
      .from(matchParticipants)
      .where(and(eq(matchParticipants.matchId, row.post.id), eq(matchParticipants.side, 'guest')))
    const names = { host: row.post.hostClubName, guest: guest?.name ?? '' }
    const ours = sideOf(row.post, ctx.clubId)!
    const theirs = otherSide(ours)
    return {
      matchId: row.post.id,
      sport: row.post.sport,
      startsAt: row.post.startsAt,
      ourName: names[ours],
      theirName: names[theirs],
      ourScore: scores[ours],
      theirScore: scores[theirs],
    }
  })
}

/** Public open posts of other clubs that can still be accepted, soonest first. */
export async function listOpenMatchPosts(
  db: Database,
  ctx: ClubContext,
  now: Date = new Date(),
): Promise<MatchPostPublicView[]> {
  return withMatchClub(db, ctx, async (tx) => {
    const rows = await tx
      .select()
      .from(matchPosts)
      .where(
        and(
          eq(matchPosts.status, 'open'),
          eq(matchPosts.visibility, 'public'),
          ne(matchPosts.clubId, ctx.clubId),
          gt(matchPosts.startsAt, now),
        ),
      )
      .orderBy(asc(matchPosts.startsAt))
      .limit(100)
    const open = rows.filter((r) => acceptBy(facts(r)) > now)
    const extras = await postExtras(tx, open)
    return open.map((r, i) => toPublic(r, extras[i]!))
  })
}

/**
 * The share-link preview. Needs no sign-in: it shows the post, never bank
 * details or people, nor a note with a way to contact somebody (domain/visitor.ts). Unknown tokens and posts no longer open are not found.
 */
export async function getMatchPostByShareToken(
  db: Database,
  shareToken: string,
  now: Date = new Date(),
): Promise<MatchPostPublicView> {
  if (typeof shareToken !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(shareToken)) {
    throw notFound('Match')
  }
  return withShareToken(db, shareToken, async (tx) => {
    const [row] = await tx.select().from(matchPosts).where(eq(matchPosts.shareToken, shareToken))
    if (!row) throw notFound('Match')
    const post = toPublic(row, (await postExtras(tx, [row]))[0]!)
    const view = { ...post, note: noteForVisitor(post.note) }
    return view.acceptBy <= now ? { ...view, status: 'expired' } : view
  })
}

// ---------------------------------------------------------------------------
// Guest

/**
 * Accepts an open post through its share token. The acting club becomes the guest. A post
 * with a deposit needs an acting admin with a verified phone number while the policy
 * flag is on (the default, ADR 0041): the host must be able to reach a person.
 */
export async function acceptMatchPost(
  db: Database,
  ctx: ClubContext,
  shareToken: string,
  now: Date = new Date(),
  policy: Pick<
    PhoneVerificationConfig,
    'requireVerifiedPhoneForDeposits'
  > = DEFAULT_PHONE_VERIFICATION_CONFIG,
): Promise<MatchViewDto> {
  requireAdmin(ctx)
  if (typeof shareToken !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(shareToken)) {
    throw notFound('Match')
  }
  return withMatchClub(
    db,
    ctx,
    async (tx) => {
      const [row] = await tx
        .select()
        .from(matchPosts)
        .where(eq(matchPosts.shareToken, shareToken))
        .for('update')
      if (!row) throw notFound('Match')
      const actor: MatchActor = sideOf(row, ctx.clubId) ?? 'outsider'
      const d = decideOrThrow(row, actor, { type: 'accept' }, now)

      const [guest] = await tx
        .select({ name: clubs.name })
        .from(clubs)
        .where(eq(clubs.id, ctx.clubId))
      const [guestAccount] = await tx
        .select()
        .from(paymentAccounts)
        .where(eq(paymentAccounts.clubId, ctx.clubId))
      const payers = depositPayers(facts(row))
      // Refunds and double refunds are paid to the guest's own account (ADR 0026).
      if (payers.length > 0 && !guestAccount) throw new MatchError('payment_account_required')
      if (
        payers.length > 0 &&
        policy.requireVerifiedPhoneForDeposits &&
        !(await hasVerifiedPhone(tx, ctx.userId))
      ) {
        throw new MatchError('phone_verification_required')
      }

      const dueAt = payers.length > 0 ? depositDueAt(now, row.startsAt) : null
      const [accepted] = await tx
        .update(matchPosts)
        .set({
          guestClubId: ctx.clubId,
          acceptedAt: now,
          acceptedBy: ctx.userId,
          depositDueAt: dueAt,
          status: d.next,
        })
        .where(and(eq(matchPosts.id, row.id), eq(matchPosts.status, 'open')))
        .returning()
      if (!accepted) throw new MatchError('match_not_open')

      const parties = { matchId: row.id, hostClubId: row.clubId, guestClubId: ctx.clubId }
      const hostPayee = {
        bankBin: row.payeeBankBin,
        accountNumber: row.payeeAccountNumber,
        accountName: row.payeeAccountName,
      }
      await tx.insert(matchParticipants).values([
        {
          ...parties,
          side: 'host',
          clubId: row.clubId,
          clubName: row.hostClubName,
          joinedBy: row.createdBy,
          payeeBankBin: hostPayee.bankBin,
          payeeAccountNumber: hostPayee.accountNumber,
          payeeAccountName: hostPayee.accountName,
        },
        {
          ...parties,
          side: 'guest',
          clubId: ctx.clubId,
          clubName: guest!.name,
          joinedBy: ctx.userId,
          payeeBankBin: guestAccount?.bankBin ?? null,
          payeeAccountNumber: guestAccount?.accountNumber ?? null,
          payeeAccountName: guestAccount?.accountName ?? null,
        },
      ])
      for (const payer of payers) {
        // The guest's match hold deposit goes straight to the host's own account.
        await insertDeposit(tx, {
          ...parties,
          payerSide: payer,
          payerClubId: ctx.clubId,
          payeeClubId: row.clubId,
          amount: row.depositAmount,
          payeeBankBin: hostPayee.bankBin!,
          payeeAccountNumber: hostPayee.accountNumber!,
          payeeAccountName: hostPayee.accountName!,
          dueAt: dueAt!,
        })
      }
      await publishMatchAccepted(tx, accepted, payers, now)
      return buildView(tx, ctx, accepted, now)
    },
    shareToken,
  )
}

// ---------------------------------------------------------------------------
// Either side

/**
 * Cancels as host or guest. Inside the late window a confirmed match carries the
 * Art. 328 penalty; a weather or venue-closed reason proposes waiving it, which
 * the other side confirms (ADR 0026).
 */
export async function cancelMatch(
  db: Database,
  ctx: ClubContext,
  matchId: string,
  now: Date = new Date(),
  raw: CancelMatchInput = undefined,
): Promise<MatchViewDto> {
  requireAdmin(ctx)
  const id = assertId(matchId, 'Match')
  const input = CancelMatchInputSchema.parse(raw)
  return withMatchClub(db, ctx, async (tx) => {
    const { row, side } = await loadForUpdate(tx, ctx, id, now)
    const d = decideOrThrow(row, side, { type: 'cancel' }, now)
    const closed = await closeMatch(tx, row, d.next as TerminalStatus, d.lateCancel, now, {
      actor: side,
      cancelReason: input.reason,
    })
    await proposeNoFaultAfterCancel(tx, ctx, closed, side, input.reason, now)
    return buildView(tx, ctx, closed, now)
  })
}

const loadParticipant = (tx: Tx, ctx: ClubContext, matchId: string, now: Date) =>
  loadForUpdate(tx, ctx, matchId, now)

/** Proposes waiving the penalty of an ended match (mutual agreement, weather, venue closed). */
export async function proposeSettlementWaiver(
  db: Database,
  ctx: ClubContext,
  matchId: string,
  raw: ProposeWaiverInput,
  now: Date = new Date(),
): Promise<MatchViewDto> {
  await proposeWaiver(db, ctx, matchId, raw, now, loadParticipant)
  return getClubMatch(db, ctx, matchId, now)
}

/** Accepts or declines the other side's waiver; accepting turns the penalty into a plain refund. */
export async function answerSettlementWaiver(
  db: Database,
  ctx: ClubContext,
  matchId: string,
  raw: AnswerWaiverInput,
  now: Date = new Date(),
): Promise<MatchViewDto> {
  await answerWaiver(db, ctx, matchId, raw, now, loadParticipant)
  return getClubMatch(db, ctx, matchId, now)
}

/**
 * Reports the result. The first report is a proposal; the same report from
 * the other side confirms it; a different one replaces it and marks the
 * result disputed. An unanswered, undisputed proposal is confirmed
 * MATCH_RULES.resultConfirmHours after the match ends (or after the report, if later).
 */
export async function reportMatchResult(
  db: Database,
  ctx: ClubContext,
  matchId: string,
  raw: MatchResultInput,
  now: Date = new Date(),
): Promise<MatchViewDto> {
  requireAdmin(ctx)
  const id = assertId(matchId, 'Match')
  const input = MatchResultInputSchema.parse(raw)
  return withMatchClub(db, ctx, async (tx) => {
    const { row, side } = await loadForUpdate(tx, ctx, id, now)
    decideOrThrow(row, side, { type: 'finalize', outcome: input.outcome }, now)
    // An operator's decision stands until the appeal window passes (ADR 0041).
    const dispute = await assertResultOpenToClubs(tx, id)
    const [existing] = await tx
      .select()
      .from(matchResults)
      .where(eq(matchResults.matchId, id))
      .for('update')
    const report = {
      outcome: input.outcome,
      hostScore: input.hostScore ?? null,
      guestScore: input.guestScore ?? null,
    }
    const step = applyResultReport(toProposal(existing), report, side, now)
    let current = row
    switch (step.kind) {
      case 'refused':
        throw new MatchError(step.code)
      case 'proposed':
        await tx.insert(matchResults).values({
          matchId: id,
          hostClubId: row.clubId,
          guestClubId: row.guestClubId!,
          ...step.proposal,
          proposedByUser: ctx.userId,
        })
        break
      case 'countered':
        await tx
          .update(matchResults)
          .set({ ...step.proposal, proposedByUser: ctx.userId })
          .where(eq(matchResults.matchId, id))
        // Different results from the two clubs: an operator will decide (ADR 0041).
        await recordCounterClaim(
          tx,
          row,
          {
            side: existing!.proposedBy,
            claim: {
              outcome: existing!.outcome,
              hostScore: existing!.hostScore,
              guestScore: existing!.guestScore,
              at: existing!.proposedAt,
            },
          },
          { side, claim: report },
          now,
          { actor: side, userId: ctx.userId },
        )
        break
      case 'confirmed':
        // The clubs agree after all: the dispute is settled by them.
        if (dispute) {
          await applyDisputeCommand(tx, row, dispute, { type: 'settle', side }, now, {
            actor: side,
            userId: ctx.userId,
          })
        }
        await tx
          .update(matchResults)
          .set({ confirmedAt: now, confirmedBy: side })
          .where(eq(matchResults.matchId, id))
        current = await closeMatch(tx, row, report.outcome, false, now, {
          result: report,
          actor: side,
        })
        break
    }
    return buildView(tx, ctx, current, now)
  })
}

/** Confirms the other side's proposed result as it stands. */
export async function confirmMatchResult(
  db: Database,
  ctx: ClubContext,
  matchId: string,
  now: Date = new Date(),
): Promise<MatchViewDto> {
  requireAdmin(ctx)
  const id = assertId(matchId, 'Match')
  return withMatchClub(db, ctx, async (tx) => {
    const { row, side } = await loadForUpdate(tx, ctx, id, now)
    const [existing] = await tx
      .select()
      .from(matchResults)
      .where(eq(matchResults.matchId, id))
      .for('update')
    const proposal = toProposal(existing)
    if (!proposal)
      throw new MatchError(isTerminal(row.status) ? 'match_finished' : 'no_result_to_confirm')
    if (proposal.proposedBy === side) throw new MatchError('cannot_confirm_own_result')
    decideOrThrow(row, side, { type: 'finalize', outcome: proposal.outcome }, now)
    const dispute = await assertResultOpenToClubs(tx, id)
    if (dispute) {
      await applyDisputeCommand(tx, row, dispute, { type: 'settle', side }, now, {
        actor: side,
        userId: ctx.userId,
      })
    }
    await tx
      .update(matchResults)
      .set({ confirmedAt: now, confirmedBy: side })
      .where(eq(matchResults.matchId, id))
    const closed = await closeMatch(tx, row, proposal.outcome, false, now, {
      result: proposal,
      actor: side,
    })
    return buildView(tx, ctx, closed, now)
  })
}

const RATEABLE: MatchStatus[] = ['played', 'no_show_host', 'no_show_guest']

/** Rates the opponent's fair play, once per match, within the rating window. */
export async function rateOpponent(
  db: Database,
  ctx: ClubContext,
  matchId: string,
  raw: FairPlayInput,
  now: Date = new Date(),
): Promise<{ id: string; score: number; tags: FairPlayTag[] }> {
  requireAdmin(ctx)
  const id = assertId(matchId, 'Match')
  const input = FairPlayInputSchema.parse(raw)
  return withMatchClub(db, ctx, async (tx) => {
    const { row, side } = await loadForUpdate(tx, ctx, id, now)
    const absent =
      row.status === 'no_show_host' ? 'host' : row.status === 'no_show_guest' ? 'guest' : null
    if (!RATEABLE.includes(row.status) || absent === side)
      throw new MatchError('invalid_transition')
    if (now.getTime() > row.endsAt.getTime() + MATCH_RULES.ratingWindowDays * DAY_MS) {
      throw new MatchError('rating_window_closed')
    }
    const [inserted] = await tx
      .insert(fairPlayRatings)
      .values({
        matchId: id,
        hostClubId: row.clubId,
        guestClubId: row.guestClubId!,
        raterSide: side,
        score: input.score,
        tags: input.tags,
        createdBy: ctx.userId,
      })
      .onConflictDoNothing()
      .returning({ id: fairPlayRatings.id })
    if (!inserted) throw new MatchError('already_rated')
    await recordFairPlay(tx, side === 'host' ? row.guestClubId! : row.clubId, input.score)
    return { id: inserted.id, score: input.score, tags: input.tags }
  })
}

const CHECKIN_STATUSES: MatchStatus[] = ['confirmed', 'played', 'no_show_host', 'no_show_guest']

/**
 * Checks the acting player in at the pitch. A valid check-in at a directory
 * venue is passed on as a venue observation (after commit; the sink must not
 * fail the check-in).
 */
export async function checkInToMatch(
  db: Database,
  ctx: ClubContext,
  matchId: string,
  raw: CheckinInput,
  sink: VenueObservationSink = noopVenueObservationSink,
  now: Date = new Date(),
): Promise<{ id: string; at: Date; distanceM: number | null }> {
  const id = assertId(matchId, 'Match')
  const input = CheckinInputSchema.parse(raw)
  const { checkin, venueId } = await withMatchClub(db, ctx, async (tx) => {
    const { row } = await loadForUpdate(tx, ctx, id, now)
    if (!CHECKIN_STATUSES.includes(row.status)) throw new MatchError('match_not_confirmed')
    const venueLocation =
      row.venueLat !== null && row.venueLng !== null
        ? { lat: row.venueLat, lng: row.venueLng }
        : null
    const v = validateCheckin(
      { startsAt: row.startsAt, endsAt: row.endsAt, venueLocation },
      input,
      now,
    )
    if (!v.ok) throw new MatchError(v.code)
    const [inserted] = await tx
      .insert(checkins)
      .values({
        clubId: ctx.clubId,
        matchId: id,
        userId: ctx.userId,
        lat: input.lat,
        lng: input.lng,
        accuracyM: input.accuracyM,
        distanceM: v.distanceM,
        checkedInAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: checkins.id })
    if (!inserted) throw new MatchError('already_checked_in')
    return { checkin: { id: inserted.id, at: now, distanceM: v.distanceM }, venueId: row.venueId }
  })
  if (venueId) {
    try {
      await sink.record({
        venueId,
        source: 'player_checkin',
        observedAt: now,
        location: { lat: input.lat, lng: input.lng },
        accuracyM: input.accuracyM,
        distanceM: checkin.distanceM,
        matchId: id,
      })
    } catch {
      // The check-in is committed; a lost observation only delays venue verification.
    }
  }
  return checkin
}

// ---------------------------------------------------------------------------
// Deposits

export async function listMatchDeposits(
  db: Database,
  ctx: ClubContext,
  matchId: string,
  now: Date = new Date(),
): Promise<DepositDto[]> {
  return getClubMatch(db, ctx, matchId, now).then((m) => m.deposits)
}

/** The payee confirms by hand that a deposit reached its account. */
export async function confirmDepositReceived(
  db: Database,
  ctx: ClubContext,
  matchId: string,
  depositId: string,
  now: Date = new Date(),
): Promise<MatchViewDto> {
  requireAdmin(ctx)
  const id = assertId(matchId, 'Match')
  const depId = assertId(depositId, 'Deposit')
  return withMatchClub(db, ctx, async (tx) => {
    const { row } = await loadForUpdate(tx, ctx, id, now)
    const [d] = await tx
      .select()
      .from(deposits)
      .where(and(eq(deposits.id, depId), eq(deposits.matchId, id)))
      .for('update')
    if (!d) throw notFound('Deposit')
    if (d.payeeClubId !== ctx.clubId) throw new MatchError('not_deposit_payee')
    if (d.status !== 'pending') throw new MatchError('deposit_not_pending')
    await markDepositPaid(tx, row, d.id, { paidAt: now, confirmedBy: ctx.userId })
    const [fresh] = await tx.select().from(matchPosts).where(eq(matchPosts.id, id))
    return buildView(tx, ctx, fresh!, now)
  })
}

/** Deposits of a payee club with any of these reference codes (for reconciliation). */
export async function depositsByReference(tx: Tx, payeeClubId: string, refs: string[]) {
  if (refs.length === 0) return []
  return tx
    .select()
    .from(deposits)
    .where(and(eq(deposits.payeeClubId, payeeClubId), inArray(deposits.referenceCode, refs)))
}

/** Locks a match by id inside a club-scoped transaction and applies due timeouts. */
export async function lockMatchForPayee(tx: Tx, clubId: string, matchId: string, now: Date) {
  const [row] = await tx
    .select()
    .from(matchPosts)
    .where(
      and(
        eq(matchPosts.id, matchId),
        or(eq(matchPosts.clubId, clubId), eq(matchPosts.guestClubId, clubId)),
      ),
    )
    .for('update')
  return row ? applyTimeouts(tx, row, now) : null
}
