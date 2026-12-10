import type { SmsProviderId, SmsPurpose } from '@scm/contract'
import { sql } from 'drizzle-orm'
import type { Tx } from '../../db/client'
import { smsDailyUsage, smsMessages } from '../../db/sms-schema'
import { maskDestination } from '../../venue-verification/domain/claims'
import type { SmsCapRefusal, SmsCaps } from '../domain/budget'
import { localDay } from '../domain/time'

class CapReached extends Error {
  constructor(readonly refusal: SmsCapRefusal) {
    super(refusal)
  }
}

/** Takes one unit of a counter unless it is at `cap`; false when full. */
async function take(tx: Tx, day: string, scope: string, cap: number): Promise<boolean> {
  if (cap <= 0) return false
  const rows = await tx
    .insert(smsDailyUsage)
    .values({ localDay: day, scope, used: 1 })
    .onConflictDoUpdate({
      target: [smsDailyUsage.localDay, smsDailyUsage.scope],
      set: { used: sql`${smsDailyUsage.used} + 1` },
      setWhere: sql`${smsDailyUsage.used} < ${cap}`,
    })
    .returning({ used: smsDailyUsage.used })
  return rows.length > 0
}

/**
 * Reserves one SMS against the platform's daily budget and, for a user recipient, the
 * user's daily cap (local days, Asia/Ho_Chi_Minh). Atomic across workers (conditional
 * upserts); both counters move together or not at all (savepoint). Runs in the caller's
 * transaction, so a send that rolls back gives the unit back. Null when reserved.
 */
export async function reserveSmsSlot(
  tx: Tx,
  input: { at: Date; userId: string | null; caps: SmsCaps },
): Promise<SmsCapRefusal | null> {
  const day = localDay(input.at)
  try {
    await tx.transaction(async (sp) => {
      if (!(await take(sp, day, 'global', input.caps.globalPerDay))) {
        throw new CapReached('sms_budget_exhausted')
      }
      if (input.userId && !(await take(sp, day, input.userId, input.caps.perUserPerDay))) {
        throw new CapReached('sms_user_cap')
      }
    })
    return null
  } catch (e) {
    if (e instanceof CapReached) return e.refusal
    throw e
  }
}

export type SmsRecord = {
  id: string
  purpose: SmsPurpose
  messageKey: string
  provider: SmsProviderId
  providerMessageId: string | null
  /** E.164; only a masked form is stored. */
  to: string
  segments: number
  at: Date
  recipientUserId?: string | null
  deliveryId?: string | null
  claimId?: string | null
  phoneVerificationId?: string | null
}

/** Records an SMS the provider accepted (never its text: a claim code must not be stored). */
export async function recordSms(tx: Tx, r: SmsRecord): Promise<void> {
  await tx.insert(smsMessages).values({
    id: r.id,
    purpose: r.purpose,
    messageKey: r.messageKey,
    provider: r.provider,
    providerMessageId: r.providerMessageId,
    destinationMasked: maskDestination(r.to),
    recipientUserId: r.recipientUserId ?? null,
    deliveryId: r.deliveryId ?? null,
    claimId: r.claimId ?? null,
    phoneVerificationId: r.phoneVerificationId ?? null,
    segments: Math.min(10, Math.max(1, r.segments)),
    localDay: localDay(r.at),
    createdAt: r.at,
  })
}
