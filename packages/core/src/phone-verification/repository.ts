import {
  ConfirmPhoneVerificationInput as ConfirmInputSchema,
  StartPhoneVerificationInput as StartInputSchema,
  vnMobileNetwork,
  vnReachableMobileOrNull,
  type ConfirmPhoneVerificationInput,
  type StartPhoneVerificationInput,
  type VnMobileNetwork,
} from '@scm/contract'
import { and, desc, eq, gt, sql } from 'drizzle-orm'
import type { Database, Tx } from '../db/client'
import { phoneVerifications } from '../db/phone-verification-schema'
import { users } from '../db/schema'
import { uuidv7 } from '../db/uuidv7'
import type { UserContext } from '../domain/context'
import { isUniqueViolation } from '../matches/repository/tx'
import type { RateLimiter } from '../ops/domain/rate-limit'
import { pgRateLimiter } from '../ops/repository/rate-limit'
import { notFound } from '../repositories/guards'
import type { OtpSender } from '../sms/otp'
import { maskDestination } from '../venue-verification/domain/claims'
import { generatePhoneCode, phoneCodeHasher } from './code'
import {
  phoneAttemptRefusal,
  phoneCodeExpiresAt,
  DEFAULT_PHONE_VERIFICATION_CONFIG,
  phoneIssueDecision,
  PHONE_CODE_MESSAGE_KEY,
  phoneVerificationRemaining,
  phoneResendAvailableAt,
  type PendingPhoneVerification,
  type PhoneVerificationConfig,
} from './domain'
import { PhoneVerificationError } from './errors'

/*
 * Phone verification (ADR 0041). Runs as scm_phone_verifier with app.user_id set: the
 * user's own verification rows (RLS), the number columns of their own users row (column
 * grants; filtered by id here) and the SMS budget and record. The user row is locked
 * first, so a user's concurrent requests serialize.
 */

export type PhoneLimiters = {
  perNumber: RateLimiter
  perIp: RateLimiter
  confirmPerUser: RateLimiter
}

export type PhoneVerificationDeps = {
  otp: OtpSender
  /** PHONE_VERIFICATION_SECRET (>= 32 characters). */
  codeSecret: string | undefined
  /** Shared budgets (ADR 0031); phoneVerificationLimiters(db) builds them. */
  limiters?: PhoneLimiters
  config?: PhoneVerificationConfig
  /** Tests only: a fixed code. */
  newCode?: () => string
}

/** The shared limiter budgets of phone verification, from the config. */
export function phoneVerificationLimiters(
  db: Database,
  cfg: PhoneVerificationConfig = DEFAULT_PHONE_VERIFICATION_CONFIG,
): PhoneLimiters {
  return {
    perNumber: pgRateLimiter(db, { scope: 'phone_otp:number', ...cfg.limits.perNumber }),
    perIp: pgRateLimiter(db, { scope: 'phone_otp:ip', ...cfg.limits.perIp }),
    confirmPerUser: pgRateLimiter(db, { scope: 'phone_otp:confirm', ...cfg.limits.confirmPerUser }),
  }
}

export type PhoneVerificationDto = {
  phoneMasked: string
  network: VnMobileNetwork
  expiresAt: Date
  resendAvailableAt: Date
  attemptsLeft: number
  sendsLeft: number
}

export type PhoneStatusDto = {
  phoneNumber: string | null
  verified: boolean
  verifiedAt: Date | null
  pending: PhoneVerificationDto | null
}

type VerificationRow = typeof phoneVerifications.$inferSelect

export function withPhoneVerifier<T>(
  db: Database,
  user: UserContext,
  fn: (tx: Tx) => PromiseLike<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role scm_phone_verifier`)
    await tx.execute(
      sql`select set_config('app.club_id', '', true), set_config('app.user_id', ${user.userId}, true)`,
    )
    return fn(tx)
  })
}

const pendingOf = (r: VerificationRow): PendingPhoneVerification => ({
  phoneE164: r.phoneE164,
  expiresAt: r.expiresAt,
  attempts: r.attempts,
  sends: r.sends,
  lastSentAt: r.lastSentAt,
})

function verificationDto(r: VerificationRow, cfg: PhoneVerificationConfig): PhoneVerificationDto {
  return {
    phoneMasked: maskDestination(r.phoneE164),
    network: r.network as VnMobileNetwork,
    expiresAt: r.expiresAt,
    resendAvailableAt: phoneResendAvailableAt(r.lastSentAt, cfg),
    ...phoneVerificationRemaining(pendingOf(r), cfg),
  }
}

async function lockUser(tx: Tx, userId: string) {
  const [u] = await tx
    .select({
      id: users.id,
      phoneNumber: users.phoneNumber,
      phoneVerifiedAt: users.phoneVerifiedAt,
    })
    .from(users)
    .where(eq(users.id, userId))
    .for('update')
  if (!u) throw notFound('User')
  return u
}

async function lockPending(tx: Tx, userId: string) {
  const [row] = await tx
    .select()
    .from(phoneVerifications)
    .where(and(eq(phoneVerifications.userId, userId), eq(phoneVerifications.status, 'pending')))
    .for('update')
  return row
}

async function statusOf(
  tx: Tx,
  userId: string,
  cfg: PhoneVerificationConfig,
): Promise<PhoneStatusDto> {
  const [u] = await tx
    .select({ phoneNumber: users.phoneNumber, phoneVerifiedAt: users.phoneVerifiedAt })
    .from(users)
    .where(eq(users.id, userId))
  if (!u) throw notFound('User')
  const [pending] = await tx
    .select()
    .from(phoneVerifications)
    .where(and(eq(phoneVerifications.userId, userId), eq(phoneVerifications.status, 'pending')))
  return {
    phoneNumber: u.phoneNumber,
    verified: u.phoneVerifiedAt !== null,
    verifiedAt: u.phoneVerifiedAt,
    pending: pending ? verificationDto(pending, cfg) : null,
  }
}

/** The caller's number, whether it is verified, and a pending code. */
export async function getPhoneStatus(
  db: Database,
  user: UserContext,
  cfg: PhoneVerificationConfig = DEFAULT_PHONE_VERIFICATION_CONFIG,
): Promise<PhoneStatusDto> {
  return withPhoneVerifier(db, user, (tx) => statusOf(tx, user.userId, cfg))
}

async function takeBudget(limiter: RateLimiter | undefined, key: string, now: Date) {
  if (!limiter) return
  const d = await limiter.take(key, now.getTime())
  if (!d.allowed) {
    throw new PhoneVerificationError('phone_verification_rate_limited', Math.max(1000, d.resetMs))
  }
}

/**
 * Sends a code to `phoneNumber` for the caller: a first code, a resend (after the
 * cooldown, up to the per-verification cap), or a new verification that replaces a
 * pending one for another number. The number becomes the user's only once a code is
 * confirmed. When the provider refuses, nothing is stored (the transaction rolls back).
 * An already verified number answers its status and sends nothing.
 */
export async function startPhoneVerification(
  db: Database,
  user: UserContext,
  raw: StartPhoneVerificationInput,
  deps: PhoneVerificationDeps,
  opts: { ip?: string | null; now?: Date } = {},
): Promise<PhoneStatusDto> {
  const cfg = deps.config ?? DEFAULT_PHONE_VERIFICATION_CONFIG
  const now = opts.now ?? new Date()
  const input = StartInputSchema.parse(raw)
  const e164 = vnReachableMobileOrNull(input.phoneNumber)
  if (!e164) throw new PhoneVerificationError('phone_not_mobile')
  if (!deps.otp.configured) throw new PhoneVerificationError('phone_verification_not_configured')
  const hasher = phoneCodeHasher(deps.codeSecret)

  const already = await withPhoneVerifier(db, user, async (tx) => {
    const u = await lockUser(tx, user.userId)
    return u.phoneNumber === e164 && u.phoneVerifiedAt !== null
  })
  if (already) return getPhoneStatus(db, user, cfg)

  // Budgets before anything is stored or sent: per number (whoever asks) and per address.
  await takeBudget(deps.limiters?.perNumber, `number:${e164}`, now)
  if (opts.ip) await takeBudget(deps.limiters?.perIp, `ip:${opts.ip}`, now)

  return withPhoneVerifier(db, user, async (tx) => {
    await lockUser(tx, user.userId)
    const pending = await lockPending(tx, user.userId)
    const [day] = await tx
      .select({ n: sql<number>`coalesce(sum(${phoneVerifications.sends}), 0)::int` })
      .from(phoneVerifications)
      .where(
        and(
          eq(phoneVerifications.userId, user.userId),
          gt(phoneVerifications.lastSentAt, new Date(now.getTime() - 86_400_000)),
        ),
      )
    const decision = phoneIssueDecision(
      pending ? pendingOf(pending) : null,
      e164,
      Number(day?.n ?? 0),
      now,
      cfg,
    )
    if (decision.kind === 'refused') {
      throw new PhoneVerificationError(decision.code, decision.retryAfterMs ?? null)
    }
    const code = deps.newCode?.() ?? generatePhoneCode()
    const expiresAt = phoneCodeExpiresAt(now, cfg)
    let id: string
    if (decision.kind === 'resend') {
      id = pending!.id
      await tx
        .update(phoneVerifications)
        .set({
          codeHash: hasher.hash(id, e164, code),
          expiresAt,
          attempts: 0,
          sends: pending!.sends + 1,
          lastSentAt: now,
        })
        .where(eq(phoneVerifications.id, id))
    } else {
      if (pending) {
        await tx
          .update(phoneVerifications)
          .set({ status: 'superseded' })
          .where(eq(phoneVerifications.id, pending.id))
      }
      id = uuidv7(now.getTime())
      await tx.insert(phoneVerifications).values({
        id,
        userId: user.userId,
        phoneE164: e164,
        network: vnMobileNetwork(e164)!,
        status: 'pending',
        codeHash: hasher.hash(id, e164, code),
        expiresAt,
        attempts: 0,
        sends: 1,
        lastSentAt: now,
        createdAt: now,
      })
    }
    const sent = await deps.otp.send(tx, {
      to: e164,
      messageKey: PHONE_CODE_MESSAGE_KEY,
      params: { code, minutes: cfg.codeTtlMinutes },
      phoneVerificationId: id,
      at: now,
    })
    if (!sent.ok) {
      throw new PhoneVerificationError(
        sent.reason === 'invalid_recipient' ? 'phone_not_mobile' : 'phone_sms_failed',
      )
    }
    return statusOf(tx, user.userId, cfg)
  })
}

type ConfirmOutcome =
  { ok: true; status: PhoneStatusDto } | { ok: false; error: PhoneVerificationError }

/**
 * Checks a code. Right: the number becomes the user's verified number (unless another
 * account verified it first: `phone_in_use`). Wrong: one attempt is used (and kept, even
 * though the request fails). A replay of the right code after success answers the status.
 */
export async function confirmPhoneVerification(
  db: Database,
  user: UserContext,
  raw: ConfirmPhoneVerificationInput,
  deps: PhoneVerificationDeps,
  opts: { now?: Date } = {},
): Promise<PhoneStatusDto> {
  const cfg = deps.config ?? DEFAULT_PHONE_VERIFICATION_CONFIG
  const now = opts.now ?? new Date()
  const input = ConfirmInputSchema.parse(raw)
  const hasher = phoneCodeHasher(deps.codeSecret)
  await takeBudget(deps.limiters?.confirmPerUser, `user:${user.userId}`, now)

  const outcome = await withPhoneVerifier<ConfirmOutcome>(db, user, async (tx) => {
    await lockUser(tx, user.userId)
    const pending = await lockPending(tx, user.userId)
    if (!pending) {
      // A replay of the right code shortly after it verified the number.
      const [last] = await tx
        .select()
        .from(phoneVerifications)
        .where(eq(phoneVerifications.userId, user.userId))
        .orderBy(desc(phoneVerifications.createdAt))
        .limit(1)
      if (
        last?.status === 'verified' &&
        now.getTime() < last.expiresAt.getTime() &&
        hasher.matches(last.id, last.phoneE164, input.code, last.codeHash)
      ) {
        return { ok: true, status: await statusOf(tx, user.userId, cfg) }
      }
      return { ok: false, error: new PhoneVerificationError('phone_verification_not_pending') }
    }
    const refusal = phoneAttemptRefusal(pendingOf(pending), now, cfg)
    if (refusal) return { ok: false, error: new PhoneVerificationError(refusal) }
    if (!hasher.matches(pending.id, pending.phoneE164, input.code, pending.codeHash)) {
      await tx
        .update(phoneVerifications)
        .set({ attempts: pending.attempts + 1 })
        .where(eq(phoneVerifications.id, pending.id))
      return { ok: false, error: new PhoneVerificationError('phone_code_invalid') }
    }
    try {
      await tx.transaction((sp) =>
        sp
          .update(users)
          .set({ phoneNumber: pending.phoneE164, phoneVerifiedAt: now })
          .where(eq(users.id, user.userId)),
      )
    } catch (e) {
      if (!isUniqueViolation(e, 'users_verified_phone_key')) throw e
      return { ok: false, error: new PhoneVerificationError('phone_in_use') }
    }
    await tx
      .update(phoneVerifications)
      .set({ status: 'verified', verifiedAt: now })
      .where(eq(phoneVerifications.id, pending.id))
    return { ok: true, status: await statusOf(tx, user.userId, cfg) }
  })
  if (!outcome.ok) throw outcome.error
  return outcome.status
}

/**
 * Refuses a commitment that needs a reachable person (ADR 0041) when the acting user has
 * no verified number. Reads users in the caller's transaction (any role that may read
 * users.phone_verified_at).
 */
export async function hasVerifiedPhone(tx: Tx, userId: string): Promise<boolean> {
  const [u] = await tx.select({ at: users.phoneVerifiedAt }).from(users).where(eq(users.id, userId))
  return Boolean(u?.at)
}
