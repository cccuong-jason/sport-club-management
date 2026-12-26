import type {
  ClaimDecisionInput,
  ClaimReviewQuery,
  ClaimRevokeReason,
  MessageChannel,
  ObservationField,
  OwnerEditInput,
  RequestClaimInput,
  VenueClaim,
  VenueClaimReview,
  VenueClaimStatus,
  VenueVerificationProblemCode,
} from '@scm/contract'
import { and, asc, count, desc, eq, gt, inArray, ne, or, sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import { users } from '../../db/schema'
import { venueClaims, verificationEvents } from '../../db/venue-verification-schema'
import { observations, venues } from '../../db/venue-schema'
import { loadVenueTruthConfig } from '../../crawl-verification/repository/priors'
import { loadSourceContext } from '../../crawl-verification/repository/sources'
import { assertId, notFound } from '../../repositories/guards'
import type { VenueTruthConfig } from '../../venue-truth/domain'
import { generateClaimCode, type ClaimCodeHasher } from '../claim-code'
import {
  ACTIVE_CLAIM,
  CLAIM_CONTACT_SOURCES,
  CLAIM_CODE_TEMPLATE,
  DEFAULT_VENUE_VERIFICATION_CONFIG,
  VerificationError,
  assertClaimTransition,
  claimContact,
  codeAttemptRefusal,
  codeExpiresAt,
  codeIssueRefusal,
  isAbandonedClaim,
  maskDestination,
  statusAfterCorrectCode,
  type VenueVerificationConfig,
} from '../domain'
import { HOUR_MS } from '../domain/config'
import { vnMobileOrNull } from '@scm/contract'
import type { OtpSender } from '../../sms/otp'
import { appendEvent, clock, iso, recompute, recordObservations, venueBySlug } from './shared'
import {
  actorLabel,
  lockKey,
  withVerificationWriter,
  type UserActor,
  type VerificationActor,
} from './tx'

export type ClaimOptions = {
  now?: Date
  config?: VenueVerificationConfig
  truthConfig?: VenueTruthConfig
}

/** Owner edits carry source `owner` and `sourceRef = venue_claim:<id>`. */
export const OWNER_SOURCE = 'owner' as const
export const claimSourceRef = (id: string) => `venue_claim:${id}`

const claimColumns = {
  id: venueClaims.id,
  venueId: venueClaims.venueId,
  venueSlug: venues.slug,
  venueName: venues.displayName,
  userId: venueClaims.userId,
  status: venueClaims.status,
  channel: venueClaims.channel,
  destination: venueClaims.destination,
  codeHash: venueClaims.codeHash,
  codeExpiresAt: venueClaims.codeExpiresAt,
  codeAttempts: venueClaims.codeAttempts,
  codesSent: venueClaims.codesSent,
  verifiedAt: venueClaims.verifiedAt,
  createdAt: venueClaims.createdAt,
}

type ClaimRow = Awaited<ReturnType<typeof selectClaim>>[number]

function selectClaim(tx: Tx) {
  return tx
    .select(claimColumns)
    .from(venueClaims)
    .innerJoin(venues, eq(venues.id, venueClaims.venueId))
}

function toDto(r: ClaimRow, cfg: VenueVerificationConfig): VenueClaim {
  const pending = r.status === 'pending_code'
  return {
    id: r.id,
    venueId: r.venueId,
    venueSlug: r.venueSlug,
    venueName: r.venueName,
    status: r.status as VenueClaimStatus,
    channel: r.channel as MessageChannel,
    destinationMasked: maskDestination(r.destination),
    codeExpiresAt: pending ? iso(r.codeExpiresAt) : null,
    attemptsLeft: pending ? Math.max(0, cfg.claim.maxCodeAttempts - r.codeAttempts) : 0,
    codesLeft: pending ? Math.max(0, cfg.claim.maxCodesPerClaim - r.codesSent) : 0,
    verifiedAt: iso(r.verifiedAt),
    createdAt: iso(r.createdAt)!,
  }
}

async function loadClaim(tx: Tx, id: string): Promise<ClaimRow> {
  const [row] = await selectClaim(tx).where(eq(venueClaims.id, id))
  if (!row) throw notFound('Claim')
  return row
}

/** The claim, locked, only if it belongs to `user` (another user's claim is not found). */
async function lockOwnClaim(tx: Tx, user: UserActor, claimId: string): Promise<ClaimRow> {
  const [own] = await tx
    .select({ venueId: venueClaims.venueId })
    .from(venueClaims)
    .where(and(eq(venueClaims.id, claimId), eq(venueClaims.userId, user.id)))
  if (!own) throw notFound('Claim')
  await lockKey(tx, `claim:${own.venueId}`)
  await tx
    .select({ id: venueClaims.id })
    .from(venueClaims)
    .where(eq(venueClaims.id, claimId))
    .for('update')
  return loadClaim(tx, claimId)
}

async function lockAnyClaim(tx: Tx, claimId: string): Promise<ClaimRow> {
  const [c] = await tx
    .select({ venueId: venueClaims.venueId })
    .from(venueClaims)
    .where(eq(venueClaims.id, claimId))
  if (!c) throw notFound('Claim')
  await lockKey(tx, `claim:${c.venueId}`)
  await tx
    .select({ id: venueClaims.id })
    .from(venueClaims)
    .where(eq(venueClaims.id, claimId))
    .for('update')
  return loadClaim(tx, claimId)
}

/** Keeps `venues.owner_claimed` equal to "a verified claim exists", then recomputes status. */
async function syncOwnerClaimed(
  tx: Tx,
  venueId: string,
  now: Date,
  truthConfig?: VenueTruthConfig,
) {
  const [v] = await tx
    .select({ n: count() })
    .from(venueClaims)
    .where(and(eq(venueClaims.venueId, venueId), eq(venueClaims.status, 'verified')))
  await tx
    .update(venues)
    .set({ ownerClaimed: Number(v!.n) > 0 })
    .where(eq(venues.id, venueId))
  await recompute(tx, venueId, now, [], truthConfig)
}

function sendFailureCode(reason: string): VenueVerificationProblemCode {
  return reason === 'invalid_recipient' || reason === 'not_on_channel'
    ? 'no_contact_for_channel'
    : 'messenger_unavailable'
}

/**
 * Where this venue's claim codes go now (claimContact), read from the observations and never
 * from the listed fact, which reports and inquiries can move. Venues merged into this one
 * count, as in recomputeVenue.
 */
async function claimDestination(
  tx: Tx,
  venueId: string,
  now: Date,
  truthConfig?: VenueTruthConfig,
): Promise<string | null> {
  const cfg = truthConfig ?? (await loadVenueTruthConfig(tx))
  const { probationOrigins } = await loadSourceContext(tx, cfg)
  const members = tx.select({ id: venues.id }).from(venues).where(eq(venues.mergedIntoId, venueId))
  const rows = await tx
    .select({
      field: observations.field,
      factKey: observations.factKey,
      value: observations.value,
      source: observations.source,
      sourceRef: observations.sourceRef,
      observedAt: observations.observedAt,
      evidenceHash: observations.evidenceHash,
      extractorConfidence: observations.extractorConfidence,
      weight: observations.weight,
      reporterUserId: observations.reporterUserId,
      origin: observations.origin,
    })
    .from(observations)
    .where(
      and(
        or(eq(observations.venueId, venueId), inArray(observations.venueId, members)),
        eq(observations.field, 'phone'),
        inArray(observations.source, [...CLAIM_CONTACT_SOURCES]),
      ),
    )
  return claimContact(rows, now, probationOrigins, cfg)
}

/**
 * Starts (or resends) a claim: a one-time code goes by SMS to the venue's mobile number
 * (ADR 0030; Zalo is no longer used for codes), but only one from a source a claimant cannot
 * write (claimDestination). Only an HMAC of the code is stored. Rate limits per claim, per
 * venue and per user (codes in 24 h), and active claims per user. Serialized per user and
 * per venue. When the provider refuses, nothing is stored and the request is refused.
 */
export async function requestClaim(
  db: Database,
  user: UserActor,
  venueSlug: string,
  input: RequestClaimInput,
  deps: ClaimOptions & { otp: OtpSender; hasher: ClaimCodeHasher },
): Promise<VenueClaim> {
  assertId(user.id, 'User')
  const now = clock(deps)
  const cfg = deps.config ?? DEFAULT_VENUE_VERIFICATION_CONFIG
  const channel = input.channel ?? 'sms'
  if (!deps.otp.configured) {
    throw new VerificationError('messenger_not_configured', 'No SMS provider is configured')
  }
  return withVerificationWriter(db, user, async (tx) => {
    const venue = await venueBySlug(tx, venueSlug)
    // SMS reaches mobiles only: a listed landline cannot receive a code.
    const destination = await claimDestination(tx, venue.id, now, deps.truthConfig)
    if (!destination) {
      throw new VerificationError('no_contact_for_channel', 'No mobile number can receive a code')
    }
    await lockKey(tx, `claimant:${user.id}`)
    await lockKey(tx, `claim:${venue.id}`)

    const [existing] = await tx
      .select({ id: venueClaims.id, status: venueClaims.status, codesSent: venueClaims.codesSent })
      .from(venueClaims)
      .where(
        and(
          eq(venueClaims.venueId, venue.id),
          eq(venueClaims.userId, user.id),
          inArray(venueClaims.status, [...ACTIVE_CLAIM]),
        ),
      )
    const dayAgo = new Date(now.getTime() - 24 * HOUR_MS)
    const [venueCodes] = await tx
      .select({ n: count() })
      .from(verificationEvents)
      .where(
        and(
          eq(verificationEvents.venueId, venue.id),
          eq(verificationEvents.kind, 'claim_code_issued'),
          gt(verificationEvents.occurredAt, dayAgo),
        ),
      )
    const [userCodes] = await tx
      .select({ n: count() })
      .from(verificationEvents)
      .where(
        and(
          eq(verificationEvents.userId, user.id),
          eq(verificationEvents.kind, 'claim_code_issued'),
          gt(verificationEvents.occurredAt, dayAgo),
        ),
      )
    const [elsewhere] = await tx
      .select({ n: count() })
      .from(venueClaims)
      .where(
        and(
          eq(venueClaims.userId, user.id),
          ne(venueClaims.venueId, venue.id),
          inArray(venueClaims.status, [...ACTIVE_CLAIM]),
        ),
      )
    const refusal = codeIssueRefusal(
      {
        existing: existing
          ? { status: existing.status as VenueClaimStatus, codesSent: existing.codesSent }
          : null,
        venueCodesLastDay: Number(venueCodes!.n),
        userCodesLastDay: Number(userCodes!.n),
        userActiveClaimsElsewhere: Number(elsewhere!.n),
      },
      cfg,
    )
    if (refusal) throw new VerificationError(refusal)

    let claimId = existing?.id
    if (!claimId) {
      const [row] = await tx
        .insert(venueClaims)
        .values({
          venueId: venue.id,
          userId: user.id,
          status: 'pending_code',
          channel,
          destination,
          createdAt: now,
          updatedAt: now,
        })
        .returning({ id: venueClaims.id })
      claimId = row!.id
      await appendEvent(tx, {
        venueId: venue.id,
        subject: { claimId },
        kind: 'claim_requested',
        actor: user,
        userId: user.id,
        statusTo: 'pending_code',
        payload: { channel },
        occurredAt: now,
      })
    }

    const code = generateClaimCode()
    const expires = codeExpiresAt(now, cfg)
    const [updated] = await tx
      .update(venueClaims)
      .set({
        channel,
        destination,
        codeHash: deps.hasher.hash(claimId, code),
        codeExpiresAt: expires,
        codeAttempts: 0,
        codesSent: sql`${venueClaims.codesSent} + 1`,
        updatedAt: now,
      })
      .where(eq(venueClaims.id, claimId))
      .returning({ codesSent: venueClaims.codesSent })
    await appendEvent(tx, {
      venueId: venue.id,
      subject: { claimId },
      kind: 'claim_code_issued',
      actor: user,
      userId: user.id,
      payload: {
        channel,
        codeExpiresAt: expires.toISOString(),
        codeNumber: updated!.codesSent,
      },
      occurredAt: now,
    })
    const sent = await deps.otp.send(tx, {
      to: destination,
      messageKey: CLAIM_CODE_TEMPLATE.messageKey,
      params: { venueName: venue.displayName, code, minutes: cfg.claim.codeTtlMinutes },
      claimId,
      at: now,
    })
    if (!sent.ok) {
      // Roll everything back: no code exists that nobody received.
      throw new VerificationError(
        sendFailureCode(sent.reason),
        `The code could not be sent (${sent.reason})`,
      )
    }
    await appendEvent(tx, {
      venueId: venue.id,
      subject: { claimId },
      kind: 'claim_code_sent',
      actor: user,
      userId: user.id,
      payload: { messenger: deps.otp.id, codeNumber: updated!.codesSent },
      occurredAt: now,
    })
    return toDto(await loadClaim(tx, claimId), cfg)
  })
}

/**
 * The claimant enters the code. Right code: `verified`, or `under_review` when another
 * claim on the venue is verified or under review (an operator decides). Wrong code: one
 * attempt used (recorded even though the request is refused with `claim_code_invalid`). A code
 * sent to a number that is no longer the venue's claim number is `claim_code_expired`.
 */
export async function verifyClaim(
  db: Database,
  user: UserActor,
  claimId: string,
  code: string,
  deps: ClaimOptions & { hasher: ClaimCodeHasher },
): Promise<VenueClaim> {
  assertId(claimId, 'Claim')
  const now = clock(deps)
  const cfg = deps.config ?? DEFAULT_VENUE_VERIFICATION_CONFIG
  const outcome = await withVerificationWriter(db, user, async (tx) => {
    const c = await lockOwnClaim(tx, user, claimId)
    const refusal = codeAttemptRefusal(
      {
        status: c.status as VenueClaimStatus,
        codeExpiresAt: c.codeExpiresAt,
        codeAttempts: c.codeAttempts,
        hasCode: c.codeHash !== null,
      },
      now,
      cfg,
    )
    if (refusal) return { error: refusal }
    // The number may have changed or lost its source since the code was sent: that code no
    // longer proves anything. Uses no attempt; a new request goes to the current number.
    const current = await claimDestination(tx, c.venueId, now, deps.truthConfig)
    if (!current || vnMobileOrNull(c.destination) !== current) {
      return { error: 'claim_code_expired' as const }
    }
    if (!deps.hasher.matches(c.id, code, c.codeHash!)) {
      const attempts = c.codeAttempts + 1
      await tx
        .update(venueClaims)
        .set({ codeAttempts: attempts, updatedAt: now })
        .where(eq(venueClaims.id, c.id))
      await appendEvent(tx, {
        venueId: c.venueId,
        subject: { claimId: c.id },
        kind: 'claim_code_rejected',
        actor: user,
        userId: user.id,
        payload: { attemptsLeft: Math.max(0, cfg.claim.maxCodeAttempts - attempts) },
        occurredAt: now,
      })
      return { error: 'claim_code_invalid' as const }
    }
    const competing = await tx
      .select({ id: venueClaims.id, status: venueClaims.status })
      .from(venueClaims)
      .where(
        and(
          eq(venueClaims.venueId, c.venueId),
          ne(venueClaims.id, c.id),
          inArray(venueClaims.status, [...ACTIVE_CLAIM]),
        ),
      )
    const next = statusAfterCorrectCode(
      competing.map((x) => ({ status: x.status as VenueClaimStatus })),
    )
    assertClaimTransition('pending_code', next, 'claim_not_pending')
    await tx
      .update(venueClaims)
      .set({ status: next, codeHash: null, verifiedAt: now, updatedAt: now })
      .where(eq(venueClaims.id, c.id))
    await appendEvent(tx, {
      venueId: c.venueId,
      subject: { claimId: c.id },
      kind: next === 'verified' ? 'claim_verified' : 'claim_conflict',
      actor: user,
      userId: user.id,
      statusFrom: 'pending_code',
      statusTo: next,
      payload:
        next === 'verified'
          ? {}
          : { competing: competing.filter((x) => x.status !== 'pending_code').map((x) => x.id) },
      occurredAt: now,
    })
    if (next === 'verified') await syncOwnerClaimed(tx, c.venueId, now, deps.truthConfig)
    return { error: null }
  })
  if (outcome.error) throw new VerificationError(outcome.error)
  return getOwnClaim(db, user, claimId, cfg)
}

async function revoke(
  tx: Tx,
  actor: VerificationActor,
  c: ClaimRow,
  reason: ClaimRevokeReason,
  now: Date,
  truthConfig?: VenueTruthConfig,
) {
  assertClaimTransition(c.status as VenueClaimStatus, 'revoked', 'claim_not_revocable')
  await tx
    .update(venueClaims)
    .set({
      status: 'revoked',
      codeHash: null,
      revokedAt: now,
      revokeReason: reason,
      updatedAt: now,
    })
    .where(eq(venueClaims.id, c.id))
  await appendEvent(tx, {
    venueId: c.venueId,
    subject: { claimId: c.id },
    kind: 'claim_revoked',
    actor,
    userId: actor.kind === 'user' ? actor.id : null,
    statusFrom: c.status,
    statusTo: 'revoked',
    payload: { reason },
    occurredAt: now,
  })
  if (c.status === 'verified') await syncOwnerClaimed(tx, c.venueId, now, truthConfig)
}

/** The claimant gives up a pending, under-review or verified claim. */
export async function withdrawClaim(
  db: Database,
  user: UserActor,
  claimId: string,
  opts: ClaimOptions = {},
): Promise<VenueClaim> {
  assertId(claimId, 'Claim')
  const now = clock(opts)
  await withVerificationWriter(db, user, async (tx) => {
    const c = await lockOwnClaim(tx, user, claimId)
    await revoke(tx, user, c, 'owner_request', now, opts.truthConfig)
  })
  return getOwnClaim(db, user, claimId, opts.config ?? DEFAULT_VENUE_VERIFICATION_CONFIG)
}

/** An operator revokes a claim (fraud, ownership changed...). */
export async function revokeClaim(
  db: Database,
  actor: VerificationActor,
  claimId: string,
  reason: ClaimRevokeReason,
  opts: ClaimOptions = {},
): Promise<VenueClaimReview> {
  assertId(claimId, 'Claim')
  const now = clock(opts)
  return withVerificationWriter(db, actor, async (tx) => {
    const c = await lockAnyClaim(tx, claimId)
    await revoke(tx, actor, c, reason, now, opts.truthConfig)
    return reviewOf(tx, claimId, opts.config ?? DEFAULT_VENUE_VERIFICATION_CONFIG)
  })
}

/**
 * Operator decision on a claim under review. Approve: it becomes the venue's verified
 * claim and any other verified claim is revoked (`conflict_resolved`). Reject: `rejected`.
 */
export async function decideClaim(
  db: Database,
  actor: VerificationActor,
  claimId: string,
  input: ClaimDecisionInput,
  opts: ClaimOptions = {},
): Promise<VenueClaimReview> {
  assertId(claimId, 'Claim')
  const now = clock(opts)
  const cfg = opts.config ?? DEFAULT_VENUE_VERIFICATION_CONFIG
  return withVerificationWriter(db, actor, async (tx) => {
    const c = await lockAnyClaim(tx, claimId)
    if (c.status !== 'under_review') {
      throw new VerificationError('claim_not_reviewable', `Claim is ${c.status}`)
    }
    const next: VenueClaimStatus = input.decision === 'approve' ? 'verified' : 'rejected'
    if (next === 'verified') {
      const owners = await selectClaim(tx).where(
        and(
          eq(venueClaims.venueId, c.venueId),
          eq(venueClaims.status, 'verified'),
          ne(venueClaims.id, c.id),
        ),
      )
      for (const o of owners) await revoke(tx, actor, o, 'conflict_resolved', now, opts.truthConfig)
    }
    await tx
      .update(venueClaims)
      .set({
        status: next,
        decidedBy: actorLabel(actor),
        decidedAt: now,
        decisionReason: input.reason,
        updatedAt: now,
      })
      .where(eq(venueClaims.id, c.id))
    await appendEvent(tx, {
      venueId: c.venueId,
      subject: { claimId: c.id },
      kind: next === 'verified' ? 'claim_approved' : 'claim_rejected',
      actor,
      statusFrom: c.status,
      statusTo: next,
      payload: { reason: input.reason },
      occurredAt: now,
    })
    if (next === 'verified') await syncOwnerClaimed(tx, c.venueId, now, opts.truthConfig)
    return reviewOf(tx, claimId, cfg)
  })
}

/**
 * Owner edits: a verified claimant states facts about their venue. They become `owner`
 * observations (never direct overwrites), so the truth model still weighs them against
 * other sources and lets them decay.
 */
export async function submitOwnerEdit(
  db: Database,
  user: UserActor,
  claimId: string,
  input: OwnerEditInput,
  opts: ClaimOptions = {},
): Promise<{ insertedObservations: number }> {
  assertId(claimId, 'Claim')
  const now = clock(opts)
  return withVerificationWriter(db, user, async (tx) => {
    const c = await lockOwnClaim(tx, user, claimId)
    if (c.status !== 'verified')
      throw new VerificationError('claim_not_verified', `Claim is ${c.status}`)
    const fields: ObservationField[] = await recordObservations(
      tx,
      c.venueId,
      input.answers,
      {
        source: OWNER_SOURCE,
        sourceRef: claimSourceRef(c.id),
        observedAt: now,
        fetchedAt: now,
        extractor: null,
      },
      { claimId: c.id },
    )
    await appendEvent(tx, {
      venueId: c.venueId,
      subject: { claimId: c.id },
      kind: 'claim_owner_edit',
      actor: user,
      userId: user.id,
      payload: { fields: input.answers.map((a) => a.field), inserted: fields.length },
      occurredAt: now,
    })
    await recompute(tx, c.venueId, now, fields, opts.truthConfig)
    return { insertedObservations: fields.length }
  })
}

/** Sweep (service): pending claims whose code expired long ago become `expired`. */
export async function expireStaleClaims(
  db: Database,
  actor: VerificationActor,
  opts: ClaimOptions & { limit?: number } = {},
): Promise<{ expired: number }> {
  const now = clock(opts)
  const cfg = opts.config ?? DEFAULT_VENUE_VERIFICATION_CONFIG
  return withVerificationWriter(db, actor, async (tx) => {
    const pending = await tx
      .select({
        id: venueClaims.id,
        venueId: venueClaims.venueId,
        status: venueClaims.status,
        codeExpiresAt: venueClaims.codeExpiresAt,
        createdAt: venueClaims.createdAt,
      })
      .from(venueClaims)
      .where(eq(venueClaims.status, 'pending_code'))
      .orderBy(asc(venueClaims.createdAt))
      .limit(opts.limit ?? 500)
      .for('update', { skipLocked: true })
    let expired = 0
    for (const c of pending) {
      if (!isAbandonedClaim({ ...c, status: c.status as VenueClaimStatus }, now, cfg)) continue
      await tx
        .update(venueClaims)
        .set({ status: 'expired', codeHash: null, updatedAt: now })
        .where(eq(venueClaims.id, c.id))
      await appendEvent(tx, {
        venueId: c.venueId,
        subject: { claimId: c.id },
        kind: 'claim_expired',
        actor,
        statusFrom: 'pending_code',
        statusTo: 'expired',
        occurredAt: now,
      })
      expired++
    }
    return { expired }
  })
}

async function getOwnClaim(
  db: Database,
  user: UserActor,
  claimId: string,
  cfg: VenueVerificationConfig,
) {
  return withVerificationWriter(db, user, async (tx) => {
    const [row] = await selectClaim(tx).where(
      and(eq(venueClaims.id, claimId), eq(venueClaims.userId, user.id)),
    )
    if (!row) throw notFound('Claim')
    return toDto(row, cfg)
  })
}

export async function listMyClaims(
  db: Database,
  user: UserActor,
  opts: { config?: VenueVerificationConfig } = {},
): Promise<VenueClaim[]> {
  const cfg = opts.config ?? DEFAULT_VENUE_VERIFICATION_CONFIG
  return withVerificationWriter(db, user, async (tx) => {
    const rows = await selectClaim(tx)
      .where(eq(venueClaims.userId, user.id))
      .orderBy(desc(venueClaims.createdAt))
      .limit(100)
    return rows.map((r) => toDto(r, cfg))
  })
}

async function reviewOf(
  tx: Tx,
  claimId: string,
  cfg: VenueVerificationConfig,
): Promise<VenueClaimReview> {
  const c = await loadClaim(tx, claimId)
  const [u] = await tx.select({ name: users.name }).from(users).where(eq(users.id, c.userId))
  const competing = await tx
    .select({
      id: venueClaims.id,
      status: venueClaims.status,
      userId: venueClaims.userId,
      verifiedAt: venueClaims.verifiedAt,
    })
    .from(venueClaims)
    .where(
      and(
        eq(venueClaims.venueId, c.venueId),
        ne(venueClaims.id, c.id),
        inArray(venueClaims.status, [...ACTIVE_CLAIM]),
      ),
    )
    .orderBy(asc(venueClaims.createdAt))
  return {
    ...toDto(c, cfg),
    claimant: { userId: c.userId, name: u?.name ?? '' },
    competing: competing.map((x) => ({
      id: x.id,
      status: x.status as VenueClaimStatus,
      userId: x.userId,
      verifiedAt: iso(x.verifiedAt),
    })),
  }
}

export async function listClaimReviews(
  db: Database,
  actor: VerificationActor,
  q: Partial<ClaimReviewQuery> = {},
  opts: { config?: VenueVerificationConfig } = {},
): Promise<VenueClaimReview[]> {
  const cfg = opts.config ?? DEFAULT_VENUE_VERIFICATION_CONFIG
  return withVerificationWriter(db, actor, async (tx) => {
    const ids = await tx
      .select({ id: venueClaims.id })
      .from(venueClaims)
      .where(eq(venueClaims.status, q.status ?? 'under_review'))
      .orderBy(asc(venueClaims.createdAt))
      .limit(q.limit ?? 50)
    const out: VenueClaimReview[] = []
    for (const { id } of ids) out.push(await reviewOf(tx, id, cfg))
    return out
  })
}
