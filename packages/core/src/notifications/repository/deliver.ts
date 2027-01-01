import { ExternalChannelKind, type DeliveryStatus, type NotificationCategory } from '@scm/contract'
import { and, asc, desc, eq, inArray, isNull, lt, lte, ne, or, sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import {
  mobileDevices,
  notificationDeliveries,
  notificationDeliveryAttempts,
  notificationRateWindows,
  pushSubscriptions,
} from '../../db/notification-schema'
import { domainEvents } from '../../db/outbox-schema'
import { notifications, users } from '../../db/schema'
import { matchAttendance } from '../../db/schema-matches'
import type { FallbackWhen } from '../../db/notification-schema'
import { DEFAULT_SMS_CAPS, type SmsCaps } from '../../sms/domain/budget'
import { recordSms, reserveSmsSlot } from '../../sms/repository/usage'
import { criticalityOf, fallbackDecision } from '../domain/channel-policy'
import {
  DEFAULT_RETRY_POLICIES,
  jitterFor,
  nextDeliveryStep,
  type RetryPolicy,
} from '../domain/backoff'
import { decideDigest } from '../domain/digest'
import { uuidv7 } from '../domain/ids'
import { DEFAULT_RATE_LIMITS, windowEnd, windowStart, type RateLimit } from '../domain/rate-limit'
import { MUTED_FOR_ABSENT_CODES } from '../domain/rules'
import type { NotificationParams } from '../domain/types'
import type {
  ChannelRegistry,
  ChannelResult,
  OutboundNotification,
  PushTarget,
} from '../channels/types'
import { comingTo } from './coming'
import { withNotifier } from './tx'

/** Same club, where null (a person's own notification) equals null. */
const sameClub = (col: Parameters<typeof eq>[0], clubId: string | null) =>
  clubId === null ? isNull(col) : eq(col, clubId)

export type DeliverOptions = {
  channels: ChannelRegistry
  now?: () => Date
  limit?: number
  /** A claimed delivery is retried by another worker if not settled within this time. */
  leaseMs?: number
  policies?: Partial<Record<ExternalChannelKind, RetryPolicy>>
  rateLimits?: Partial<Record<ExternalChannelKind, RateLimit>>
  /** Upper bound for one provider call. */
  sendTimeoutMs?: number
  /** SMS cost guards per local day (ADR 0030). */
  smsCaps?: SmsCaps
  newId?: () => string
}

export type DeliverResult = {
  sent: number
  retried: number
  failed: number
  cancelled: number
  digested: number
  rateLimited: number
  /** SMS fallbacks that were not needed (read, acknowledged or delivered by push). */
  skipped: number
  /** SMS refused by a cost guard (per-user cap or daily budget). */
  capped: number
}

type DeliveryRow = typeof notificationDeliveries.$inferSelect

const DEFAULT_LEASE_MS = 2 * 60_000

/**
 * Reserves one send in the channel's current window. False when the window is
 * full; the caller moves the delivery to the next window without counting an attempt.
 */
export async function reserveRateSlot(
  tx: Tx,
  channel: ExternalChannelKind,
  limit: RateLimit,
  now: Date,
): Promise<boolean> {
  const start = windowStart(now, limit.windowMs)
  const rows = await tx
    .insert(notificationRateWindows)
    .values({ channel, windowStart: start, used: 1 })
    .onConflictDoUpdate({
      target: [notificationRateWindows.channel, notificationRateWindows.windowStart],
      set: { used: sql`${notificationRateWindows.used} + 1` },
      setWhere: sql`${notificationRateWindows.used} < ${limit.limit}`,
    })
    .returning({ used: notificationRateWindows.used })
  return rows.length > 0
}

/**
 * Push targets of a user: one per device. A browser profile registered by two accounts in
 * turn belongs to the latest one: older registrations of the user's endpoints by others, and
 * the user's own registrations of endpoints someone else registered later, are deleted
 * first, so no device gets one account's notifications after another account took it over.
 */
async function pushTargets(tx: Tx, userId: string): Promise<PushTarget[]> {
  await tx.execute(sql`
    delete from push_subscriptions old using push_subscriptions newer
    where old.endpoint = newer.endpoint
      and old.user_id <> newer.user_id
      and old.created_at < newer.created_at
      and (old.user_id = ${userId} or newer.user_id = ${userId})`)
  const rows = await tx
    .select({
      id: pushSubscriptions.id,
      endpoint: pushSubscriptions.endpoint,
      p256dh: pushSubscriptions.p256dh,
      auth: pushSubscriptions.auth,
    })
    .from(pushSubscriptions)
    .where(
      and(
        eq(pushSubscriptions.userId, userId),
        sql`not exists (select 1 from ${pushSubscriptions} newer where newer.endpoint = ${pushSubscriptions.endpoint} and newer.user_id <> ${pushSubscriptions.userId} and newer.created_at > ${pushSubscriptions.createdAt})`,
      ),
    )
    .orderBy(desc(pushSubscriptions.createdAt))
  return rows
}

/**
 * Why a due SMS fallback is no longer needed, or null when it still goes out: the
 * notification was read or its push shown (receipt), or (for `undelivered` fallbacks) a
 * primary delivery was sent.
 */
async function fallbackNotNeeded(
  tx: Tx,
  row: DeliveryRow,
  when: FallbackWhen,
): Promise<'acknowledged' | 'primary_delivered' | null> {
  const [n] = await tx
    .select({ readAt: notifications.readAt, acknowledgedAt: notifications.acknowledgedAt })
    .from(notifications)
    .where(
      and(eq(notifications.id, row.notificationId), sameClub(notifications.clubId, row.clubId)),
    )
  const primaries = await tx
    .select({ status: notificationDeliveries.status })
    .from(notificationDeliveries)
    .where(
      and(
        eq(notificationDeliveries.notificationId, row.notificationId),
        ne(notificationDeliveries.id, row.id),
        isNull(notificationDeliveries.fallbackWhen),
      ),
    )
  const d = fallbackDecision({
    when,
    readAt: n?.readAt ?? null,
    acknowledgedAt: n?.acknowledgedAt ?? null,
    primaryStatuses: primaries.map((p) => p.status as DeliveryStatus),
  })
  return d.send ? null : d.reason
}

/**
 * A reminder of a game that waited (quiet hours, a retry) while the person left, or the game was
 * cancelled or moved (ADR 0086).
 */
async function gameReminderIsOver(tx: Tx, row: DeliveryRow): Promise<boolean> {
  if (row.category !== 'reminders') return false
  const [e] = await tx
    .select({ gameId: domainEvents.subjectId, params: domainEvents.params })
    .from(notifications)
    .innerJoin(domainEvents, eq(domainEvents.id, notifications.eventId))
    .where(
      and(
        eq(notifications.id, row.notificationId),
        isNull(notifications.clubId),
        eq(domainEvents.code, 'game.starting_soon'),
      ),
    )
  if (!e) return false
  return !(await comingTo(tx, e.gameId, String(e.params.startsAt))).has(row.recipientId)
}

/**
 * The recipient answered `absent` for the match after this message was queued (held by quiet
 * hours, an SMS fallback, a retry), and it is a reminder absent members do not get (ADR 0056).
 */
async function recipientIsAbsent(tx: Tx, row: DeliveryRow): Promise<boolean> {
  if (row.clubId === null) return gameReminderIsOver(tx, row)
  const rows = await tx
    .select({ userId: matchAttendance.userId })
    .from(notifications)
    .innerJoin(domainEvents, eq(domainEvents.id, notifications.eventId))
    .innerJoin(
      matchAttendance,
      and(
        eq(matchAttendance.matchId, domainEvents.subjectId),
        eq(matchAttendance.clubId, notifications.clubId),
        eq(matchAttendance.userId, notifications.recipientId),
      ),
    )
    .where(
      and(
        eq(notifications.id, row.notificationId),
        eq(notifications.clubId, row.clubId),
        eq(domainEvents.subjectType, 'match'),
        inArray(domainEvents.code, [...MUTED_FOR_ABSENT_CODES]),
        eq(matchAttendance.state, 'absent'),
      ),
    )
    .limit(1)
  return rows.length > 0
}

type Claimed = { message: OutboundNotification; row: DeliveryRow; items: number }

/** Claims the next due delivery and builds its message, or settles it without sending. */
async function claimNext(
  tx: Tx,
  opts: Required<Pick<DeliverOptions, 'leaseMs'>> & DeliverOptions,
  now: Date,
  result: DeliverResult,
): Promise<Claimed | 'idle' | 'settled'> {
  const [row] = await tx
    .select()
    .from(notificationDeliveries)
    .where(
      or(
        and(
          eq(notificationDeliveries.status, 'pending'),
          lte(notificationDeliveries.nextAttemptAt, now),
          // `zalo` rows are history (retired channel, ADR 0030); nothing sends them.
          inArray(notificationDeliveries.channel, ExternalChannelKind.options),
        ),
        and(
          eq(notificationDeliveries.status, 'sending'),
          lt(notificationDeliveries.leaseUntil, now),
          inArray(notificationDeliveries.channel, ExternalChannelKind.options),
        ),
      ),
    )
    .orderBy(asc(notificationDeliveries.nextAttemptAt), asc(notificationDeliveries.id))
    .limit(1)
    .for('update', { skipLocked: true })
  if (!row) return 'idle'
  const channel = row.channel as ExternalChannelKind
  const byId = eq(notificationDeliveries.id, row.id)

  if (row.expiresAt && row.expiresAt.getTime() <= now.getTime()) {
    await tx
      .update(notificationDeliveries)
      .set({ status: 'cancelled', lastErrorCode: 'expired', leaseUntil: null, updatedAt: now })
      .where(byId)
    result.cancelled++
    return 'settled'
  }

  if (await recipientIsAbsent(tx, row)) {
    await tx
      .update(notificationDeliveries)
      .set({
        status: 'cancelled',
        lastErrorCode: 'recipient_absent',
        leaseUntil: null,
        updatedAt: now,
      })
      .where(byId)
    result.cancelled++
    return 'settled'
  }

  if (row.fallbackWhen) {
    const skip = await fallbackNotNeeded(tx, row, row.fallbackWhen as FallbackWhen)
    if (skip) {
      await tx
        .update(notificationDeliveries)
        .set({ status: 'cancelled', lastErrorCode: skip, leaseUntil: null, updatedAt: now })
        .where(byId)
      result.skipped++
      return 'settled'
    }
  }

  const limit = opts.rateLimits?.[channel] ?? DEFAULT_RATE_LIMITS[channel]
  if (!(await reserveRateSlot(tx, channel, limit, now))) {
    await tx
      .update(notificationDeliveries)
      .set({
        status: 'pending',
        leaseUntil: null,
        nextAttemptAt: windowEnd(now, limit.windowMs),
        updatedAt: now,
      })
      .where(byId)
    result.rateLimited++
    return 'settled'
  }

  if (channel === 'sms') {
    // Every attempt that reaches the provider counts (a failed one may still be billed).
    const refusal = await reserveSmsSlot(tx, {
      at: now,
      userId: row.recipientId,
      caps: opts.smsCaps ?? DEFAULT_SMS_CAPS,
    })
    if (refusal) {
      await tx
        .update(notificationDeliveries)
        .set({ status: 'failed', lastErrorCode: refusal, leaseUntil: null, updatedAt: now })
        .where(byId)
      result.capped++
      return 'settled'
    }
  }

  // A summary: due digestible siblings for the same person, channel and club.
  let memberIds: string[] = []
  const already = await tx
    .select({ id: notificationDeliveries.id })
    .from(notificationDeliveries)
    .where(eq(notificationDeliveries.digestedInto, row.id))
  if (already.length > 0) {
    memberIds = [row.id, ...already.map((a) => a.id)]
  } else if (row.digestible && row.attempts === 0) {
    const group = await tx
      .select({
        id: notificationDeliveries.id,
        category: notificationDeliveries.category,
        digestible: notificationDeliveries.digestible,
      })
      .from(notificationDeliveries)
      .where(
        and(
          eq(notificationDeliveries.status, 'pending'),
          eq(notificationDeliveries.digestible, true),
          eq(notificationDeliveries.recipientId, row.recipientId),
          eq(notificationDeliveries.channel, row.channel),
          sameClub(notificationDeliveries.clubId, row.clubId),
          eq(notificationDeliveries.attempts, 0),
          lte(notificationDeliveries.nextAttemptAt, now),
        ),
      )
      .orderBy(asc(notificationDeliveries.nextAttemptAt), asc(notificationDeliveries.id))
      .limit(100)
      .for('update', { skipLocked: true })
    const d = decideDigest(
      { id: row.id, category: row.category as NotificationCategory, digestible: row.digestible },
      group.map((g) => ({ ...g, category: g.category as NotificationCategory })),
    )
    if (d.mode === 'digest') {
      memberIds = d.memberIds
      const others = d.memberIds.filter((id) => id !== row.id)
      await tx
        .update(notificationDeliveries)
        .set({ status: 'digested', digestedInto: row.id, leaseUntil: null, updatedAt: now })
        .where(inArray(notificationDeliveries.id, others))
      result.digested += others.length
    }
  }

  const [n] = await tx
    .select({
      messageKey: notifications.messageKey,
      params: notifications.params,
      link: notifications.link,
    })
    .from(notifications)
    .where(
      and(eq(notifications.id, row.notificationId), sameClub(notifications.clubId, row.clubId)),
    )
  const [contact] = await tx
    .select({ email: users.email, phone: users.phoneNumber })
    .from(users)
    .where(eq(users.id, row.recipientId))
  const push = channel === 'web_push' ? await pushTargets(tx, row.recipientId) : []
  const devices =
    channel === 'mobile_push'
      ? await tx
          .select({
            id: mobileDevices.id,
            platform: mobileDevices.platform,
            token: mobileDevices.token,
            locale: mobileDevices.locale,
          })
          .from(mobileDevices)
          .where(eq(mobileDevices.userId, row.recipientId))
          .orderBy(desc(mobileDevices.lastSeenAt))
      : []

  const attempt = row.attempts + 1
  const [claimed] = await tx
    .update(notificationDeliveries)
    .set({
      status: 'sending',
      attempts: attempt,
      leaseUntil: new Date(now.getTime() + opts.leaseMs),
      updatedAt: now,
    })
    .where(byId)
    .returning()

  const digest = memberIds.length > 1
  let params: NotificationParams = n?.params ?? {}
  if (digest) {
    const cats = await tx
      .selectDistinct({ category: notificationDeliveries.category })
      .from(notificationDeliveries)
      .where(inArray(notificationDeliveries.id, memberIds))
    params = { count: memberIds.length, category: cats.length === 1 ? cats[0]!.category : 'mixed' }
  }
  return {
    row: claimed!,
    items: Math.max(1, memberIds.length),
    message: {
      deliveryId: row.id,
      attempt,
      channel,
      clubId: row.clubId,
      notificationId: row.notificationId,
      category: row.category as NotificationCategory,
      messageKey: digest ? 'digest' : (n?.messageKey ?? 'legacy'),
      params,
      link: digest ? null : (n?.link ?? null),
      criticality: digest ? 'low' : criticalityOf(n?.messageKey ?? 'legacy'),
      timeCritical: row.timeCritical,
      expiresAt: row.expiresAt,
      recipient: {
        userId: row.recipientId,
        email: contact?.email ?? null,
        phone: contact?.phone ?? null,
        push,
        devices,
      },
    },
  }
}

async function sendWithTimeout(
  opts: DeliverOptions,
  message: OutboundNotification,
): Promise<ChannelResult> {
  const timeoutMs = opts.sendTimeoutMs ?? 20_000
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      opts.channels[message.channel].send(message),
      new Promise<ChannelResult>((resolve) => {
        timer = setTimeout(() => resolve({ ok: false, code: 'timeout' }), timeoutMs)
      }),
    ])
  } catch {
    // Adapters classify their own errors; a throw is a bug in the adapter, retried as unknown.
    return { ok: false, code: 'unknown' }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** Records the attempt and moves the delivery to its next state. Ignores a lost lease. */
async function settle(
  tx: Tx,
  claimed: Claimed,
  outcome: ChannelResult,
  startedAt: Date,
  finishedAt: Date,
  opts: DeliverOptions,
  newId: () => string,
): Promise<'sent' | 'retried' | 'failed' | 'lost'> {
  const { row, message } = claimed
  const channel = message.channel
  const policy = opts.policies?.[channel] ?? DEFAULT_RETRY_POLICIES[channel]
  const step = nextDeliveryStep({
    outcome,
    attempt: message.attempt,
    policy,
    now: finishedAt,
    jitter: jitterFor(row.id, message.attempt),
    expiresAt: row.expiresAt,
  })
  // Only the claim that still holds the row may settle it (another worker may have taken over).
  const [current] = await tx
    .select({ status: notificationDeliveries.status, attempts: notificationDeliveries.attempts })
    .from(notificationDeliveries)
    .where(eq(notificationDeliveries.id, row.id))
    .for('update')
  if (!current || current.status !== 'sending' || current.attempts !== message.attempt)
    return 'lost'

  await tx.insert(notificationDeliveryAttempts).values({
    id: newId(),
    deliveryId: row.id,
    attempt: message.attempt,
    channel,
    outcome: step.status === 'sent' ? 'sent' : step.status === 'pending' ? 'retry' : 'failed',
    errorCode: outcome.ok ? null : outcome.code,
    providerMessageId: outcome.ok ? (outcome.providerMessageId ?? null) : null,
    itemCount: claimed.items,
    startedAt,
    durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
  })
  const byId = eq(notificationDeliveries.id, row.id)
  switch (step.status) {
    case 'sent':
      await tx
        .update(notificationDeliveries)
        .set({
          status: 'sent',
          sentAt: finishedAt,
          leaseUntil: null,
          lastErrorCode: null,
          providerMessageId: outcome.ok ? (outcome.providerMessageId ?? null) : null,
          updatedAt: finishedAt,
        })
        .where(byId)
      break
    case 'pending':
      await tx
        .update(notificationDeliveries)
        .set({
          status: 'pending',
          nextAttemptAt: step.nextAttemptAt,
          leaseUntil: null,
          lastErrorCode: step.errorCode,
          updatedAt: finishedAt,
        })
        .where(byId)
      break
    case 'failed':
      await tx
        .update(notificationDeliveries)
        .set({
          status: 'failed',
          leaseUntil: null,
          lastErrorCode: step.errorCode,
          updatedAt: finishedAt,
        })
        .where(byId)
      break
  }
  if (outcome.ok && outcome.sms) {
    await recordSms(tx, {
      id: outcome.sms.id,
      purpose: 'notification',
      messageKey: message.messageKey,
      provider: outcome.sms.provider,
      providerMessageId: outcome.sms.providerMessageId,
      to: outcome.sms.to,
      segments: outcome.sms.segments,
      at: finishedAt,
      recipientUserId: row.recipientId,
      deliveryId: row.id,
    })
  }
  const addresses = channel === 'mobile_push' ? mobileDevices : pushSubscriptions
  if (outcome.goneSubscriptionIds?.length) {
    await tx.delete(addresses).where(inArray(addresses.id, outcome.goneSubscriptionIds))
  }
  if (outcome.deliveredSubscriptionIds?.length) {
    await tx
      .update(addresses)
      .set({ lastSuccessAt: finishedAt })
      .where(inArray(addresses.id, outcome.deliveredSubscriptionIds))
  }
  return step.status === 'pending' ? 'retried' : step.status
}

/**
 * Sends due deliveries: claim (short transaction, lease), send (no transaction
 * open), settle (attempt row + next state). At least once: if a worker dies
 * between send and settle, the lease runs out and another worker sends again.
 */
export async function deliverDue(db: Database, opts: DeliverOptions): Promise<DeliverResult> {
  const clock = opts.now ?? (() => new Date())
  const limit = opts.limit ?? 100
  const newId = opts.newId ?? (() => uuidv7())
  const full = { leaseMs: DEFAULT_LEASE_MS, ...opts }
  const result: DeliverResult = {
    sent: 0,
    retried: 0,
    failed: 0,
    cancelled: 0,
    digested: 0,
    rateLimited: 0,
    skipped: 0,
    capped: 0,
  }
  for (let i = 0; i < limit; i++) {
    const startedAt = clock()
    const claimed = await withNotifier(db, (tx) => claimNext(tx, full, startedAt, result))
    if (claimed === 'idle') break
    if (claimed === 'settled') continue
    const outcome = await sendWithTimeout(opts, claimed.message)
    const finishedAt = clock()
    const r = await withNotifier(db, (tx) =>
      settle(tx, claimed, outcome, startedAt, finishedAt, opts, newId),
    )
    if (r !== 'lost') result[r]++
  }
  return result
}
