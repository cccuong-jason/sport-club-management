import {
  DomainEventCode,
  isSilentEventCode,
  vnMobileOrNull,
  type ExternalChannelKind,
  parseDomainEventParams,
  type NotifiableEventCode as Code,
} from '@scm/contract'
import { and, asc, eq, inArray, isNull, lte, sql } from 'drizzle-orm'
import type { Database, Tx } from '../../db/client'
import {
  mobileDevices,
  notificationDeliveries,
  notificationPreferences,
  notificationSettings,
  pushSubscriptions,
  scheduledReminders,
  venueFollows,
} from '../../db/notification-schema'
import { games } from '../../db/games-schema'
import { matchAttendance, matchPosts } from '../../db/schema-matches'
import { domainEvents, outboxPending } from '../../db/outbox-schema'
import { clubMembers, clubs, notifications, users } from '../../db/schema'
import { retryDelayMs } from '../domain/backoff'
import { PUSH_PLATFORMS } from '../domain/devices'
import { uuidv7 } from '../domain/ids'
import { planEvent } from '../domain/planner'
import { resolvePreferences, type ResolvedPreferences } from '../domain/preferences'
import { reminderChanges, type ReminderChanges } from '../domain/reminders'
import { ruleFor, type NotificationRule } from '../domain/rules'
import type { Recipient, StoredEvent } from '../domain/types'
import { alreadyReminded, comingTo } from './coming'
import { withNotifier } from './tx'

export const NOTIFICATIONS_CONSUMER = 'notifications'

/** After this many failed tries an outbox row is parked (failed_at) for an operator. */
export const OUTBOX_MAX_ATTEMPTS = 8
const OUTBOX_RETRY = { baseMs: 10_000, capMs: 30 * 60_000, maxAttempts: OUTBOX_MAX_ATTEMPTS }

export type DispatchOptions = {
  now?: Date
  /** Events to process in this call. */
  limit?: number
  newId?: () => string
}

/** A reminder that now exists and should get a delayed job. */
export type ScheduledReminder = { id: string; fireAt: Date }

export type OutboxDispatchResult = {
  events: number
  notifications: number
  deliveries: number
  failed: number
  remindersScheduled: ScheduledReminder[]
  remindersCancelled: number
}

type EventRow = typeof domainEvents.$inferSelect

class InvalidEventError extends Error {
  constructor(readonly code: 'invalid_params' | 'unknown_code') {
    super(code)
  }
}

function toStoredEvent(row: EventRow): StoredEvent {
  const parsedCode = DomainEventCode.safeParse(row.code)
  if (!parsedCode.success) throw new InvalidEventError('unknown_code')
  let params: unknown
  try {
    params = parseDomainEventParams(parsedCode.data, row.params)
  } catch {
    throw new InvalidEventError('invalid_params')
  }
  return {
    id: row.id,
    code: parsedCode.data,
    params,
    audienceClubIds: row.audienceClubIds,
    subjectType: row.subjectType,
    subjectId: row.subjectId,
    dedupeKey: row.dedupeKey,
    occurredAt: row.occurredAt,
    actorUserId: row.actorUserId,
  } as StoredEvent
}

const str = (v: unknown) => (typeof v === 'string' ? v : null)

type MatchAnswers = {
  /** Members can answer (and be asked) only while the match is confirmed. */
  confirmed: boolean
  /** The answer of a member as part of one club; no row means `pending`. */
  of: (clubId: string, userId: string) => 'pending' | 'going' | 'absent'
}

/** Who answered what for the event's match (ADR 0056); null for events about anything else. */
async function loadMatchAnswers(tx: Tx, event: StoredEvent): Promise<MatchAnswers | null> {
  if (event.subjectType !== 'match') return null
  const [m] = await tx
    .select({ status: matchPosts.status })
    .from(matchPosts)
    .where(eq(matchPosts.id, event.subjectId))
  const rows = await tx
    .select({
      clubId: matchAttendance.clubId,
      userId: matchAttendance.userId,
      state: matchAttendance.state,
    })
    .from(matchAttendance)
    .where(eq(matchAttendance.matchId, event.subjectId))
  const states = new Map(rows.map((r) => [`${r.clubId}/${r.userId}`, r.state]))
  return {
    confirmed: m?.status === 'confirmed',
    of: (clubId, userId) => states.get(`${clubId}/${userId}`) ?? 'pending',
  }
}

/**
 * Members who should hear about an event. Members who answered `absent` for its match are left
 * out of its reminders (ADR 0056); the answer is read now, so one given a minute earlier counts. Club ids named in params must be
 * in the event's audience (the producer was allowed to speak for those clubs
 * only); venue followers are the exception, since venue events have none.
 */
export async function resolveRecipients(
  tx: Tx,
  event: StoredEvent,
  rule: Pick<NotificationRule, 'recipients' | 'mutedForAbsent' | 'onlyWhileComing'>,
): Promise<Recipient[]> {
  const params = event.params as Record<string, unknown>
  const audience = new Set(event.audienceClubIds)
  const answers = await loadMatchAnswers(tx, event)
  const out: Recipient[] = []
  for (const spec of rule.recipients) {
    let clubIds: string[] = []
    let onlyUser: string | null = null
    switch (spec.kind) {
      case 'audience':
        clubIds = [...audience]
        break
      case 'attendance_pending':
        clubIds = answers?.confirmed ? [...audience] : []
        break
      case 'club_param': {
        const c = str(params[spec.param])
        clubIds = c && audience.has(c) ? [c] : []
        break
      }
      case 'user_param': {
        const c = str(params[spec.clubParam])
        onlyUser = str(params[spec.userParam])
        clubIds = c && onlyUser && audience.has(c) ? [c] : []
        break
      }
      case 'game_users': {
        // Only the game's organiser and people who hold or held a place in it (ADR 0053).
        if (event.subjectType !== 'game') break
        const named = params[spec.param]
        const ids = Array.isArray(named)
          ? named.filter((x): x is string => typeof x === 'string')
          : []
        if (ids.length === 0) break
        const [g] = await tx
          .select({ organiserId: games.organiserId, memberIds: games.memberIds })
          .from(games)
          .where(eq(games.id, event.subjectId))
        if (!g) break
        const allowed = rule.onlyWhileComing
          ? await comingTo(tx, event.subjectId, str(params.startsAt) ?? '')
          : new Set([g.organiserId, ...g.memberIds])
        const had = rule.onlyWhileComing
          ? await alreadyReminded(tx, event.subjectId, str(params.startsAt) ?? '', ids)
          : new Set<string>()
        for (const userId of [...new Set(ids)].sort()) {
          if (allowed.has(userId) && !had.has(userId))
            out.push({ clubId: null, userId, role: 'member' })
        }
        break
      }
      case 'venue_followers': {
        const venueId = str(params[spec.param])
        if (!venueId) break
        const rows = await tx
          .select({ clubId: venueFollows.clubId })
          .from(venueFollows)
          .where(eq(venueFollows.venueId, venueId))
        clubIds = rows.map((r) => r.clubId)
        break
      }
    }
    if (clubIds.length === 0) continue
    const admins = 'roles' in spec && spec.roles === 'admins'
    const rows = await tx
      .select({ clubId: clubMembers.clubId, userId: clubMembers.userId, role: clubMembers.role })
      .from(clubMembers)
      .where(
        and(
          inArray(clubMembers.clubId, clubIds),
          eq(clubMembers.status, 'active'),
          admins ? eq(clubMembers.role, 'admin') : undefined,
          onlyUser ? eq(clubMembers.userId, onlyUser) : undefined,
        ),
      )
      .orderBy(asc(clubMembers.clubId), asc(clubMembers.userId))
    for (const r of rows) {
      const state = answers?.of(r.clubId, r.userId)
      if (state === 'absent' && rule.mutedForAbsent) continue
      if (spec.kind === 'attendance_pending' && state !== 'pending') continue
      const attendance = answers?.confirmed && state !== 'absent' ? state : undefined
      out.push(attendance ? { ...r, attendance } : r)
    }
  }
  return out
}

async function loadPreferences(
  tx: Tx,
  userIds: string[],
): Promise<Map<string, ResolvedPreferences>> {
  if (userIds.length === 0) return new Map()
  const [prefs, settings] = await Promise.all([
    tx
      .select({
        userId: notificationPreferences.userId,
        category: notificationPreferences.category,
        channel: notificationPreferences.channel,
        enabled: notificationPreferences.enabled,
      })
      .from(notificationPreferences)
      .where(inArray(notificationPreferences.userId, userIds)),
    tx.select().from(notificationSettings).where(inArray(notificationSettings.userId, userIds)),
  ])
  const byUser = new Map<string, ResolvedPreferences>()
  for (const id of userIds) {
    const rows = prefs.filter((p) => p.userId === id) as Parameters<typeof resolvePreferences>[0]
    const s = settings.find((x) => x.userId === id) ?? null
    byUser.set(id, resolvePreferences(rows, s))
  }
  return byUser
}

/** External channels each user has an address for. */
async function loadReachability(
  tx: Tx,
  userIds: string[],
): Promise<Map<string, Set<ExternalChannelKind>>> {
  const out = new Map<string, Set<ExternalChannelKind>>()
  if (userIds.length === 0) return out
  const [contact, push, devices] = await Promise.all([
    tx
      .select({ id: users.id, email: users.email, phone: users.phoneNumber })
      .from(users)
      .where(inArray(users.id, userIds)),
    tx
      .selectDistinct({ userId: pushSubscriptions.userId })
      .from(pushSubscriptions)
      .where(inArray(pushSubscriptions.userId, userIds)),
    // Only phones a push can be sent to: an iPhone alone leaves the SMS going out at once.
    tx
      .selectDistinct({ userId: mobileDevices.userId })
      .from(mobileDevices)
      .where(
        and(
          inArray(mobileDevices.userId, userIds),
          inArray(mobileDevices.platform, [...PUSH_PLATFORMS]),
        ),
      ),
  ])
  for (const u of contact) {
    const s = new Set<ExternalChannelKind>()
    if (u.email) s.add('email')
    // SMS reaches mobiles only; a landline or malformed number is not an address.
    if (vnMobileOrNull(u.phone)) s.add('sms')
    out.set(u.id, s)
  }
  for (const p of push) out.get(p.userId)?.add('web_push')
  for (const d of devices) out.get(d.userId)?.add('mobile_push')
  return out
}

async function loadClubNames(tx: Tx, event: StoredEvent): Promise<Map<string, string>> {
  const p = event.params as Record<string, unknown>
  const ids = [
    ...new Set(
      [...event.audienceClubIds, str(p.hostClubId), str(p.guestClubId)].filter(
        (x): x is string => !!x,
      ),
    ),
  ]
  if (ids.length === 0) return new Map()
  const rows = await tx
    .select({ id: clubs.id, name: clubs.name })
    .from(clubs)
    .where(inArray(clubs.id, ids))
  return new Map(rows.map((r) => [r.id, r.name]))
}

/** Applies an event's reminder changes; returns the reminders that were created. */
async function applyReminderChanges(
  tx: Tx,
  event: StoredEvent,
  changes: ReminderChanges,
  newId: () => string,
): Promise<{ scheduled: ScheduledReminder[]; cancelled: number }> {
  const scheduled: ScheduledReminder[] = []
  for (const r of changes.schedule) {
    const rows = await tx
      .insert(scheduledReminders)
      .values({
        id: newId(),
        kind: r.kind,
        subjectId: r.subjectId,
        clubId: r.clubId,
        dedupeKey: r.dedupeKey,
        eventCode: r.eventCode,
        params: r.params as Record<string, unknown>,
        audienceClubIds: r.audienceClubIds,
        fireAt: r.fireAt,
        dueAt: r.dueAt,
        sourceEventId: event.id,
      })
      .onConflictDoNothing()
      .returning({ id: scheduledReminders.id, fireAt: scheduledReminders.fireAt })
    scheduled.push(...rows)
  }
  let cancelled = 0
  for (const c of changes.cancel) {
    const rows = await tx
      .update(scheduledReminders)
      .set({ status: 'cancelled', updatedAt: sql`now()` })
      .where(
        and(
          eq(scheduledReminders.subjectId, c.subjectId),
          eq(scheduledReminders.status, 'scheduled'),
          c.kinds ? inArray(scheduledReminders.kind, c.kinds) : undefined,
          c.clubId ? eq(scheduledReminders.clubId, c.clubId) : undefined,
        ),
      )
      .returning({ id: scheduledReminders.id })
    cancelled += rows.length
  }
  return { scheduled, cancelled }
}

type Processed = {
  notifications: number
  deliveries: number
  scheduled: ScheduledReminder[]
  cancelled: number
}

/** Everything one event causes, in the caller's transaction. Idempotent under replays. */
export async function processEvent(
  tx: Tx,
  event: StoredEvent,
  now: Date,
  newId: () => string,
): Promise<Processed> {
  // Silent codes are never queued for notifications (trigger); a stray row is a no-op.
  if (isSilentEventCode(event.code)) {
    return { notifications: 0, deliveries: 0, scheduled: [], cancelled: 0 }
  }
  const rule = ruleFor(event.code as Code)
  const recipients = await resolveRecipients(tx, event, rule as unknown as NotificationRule)
  const userIds = [...new Set(recipients.map((r) => r.userId))]
  const [preferences, reachable, clubNames] = await Promise.all([
    loadPreferences(tx, userIds),
    loadReachability(tx, userIds),
    loadClubNames(tx, event),
  ])
  const plan = planEvent({
    event,
    rule,
    recipients,
    preferences,
    defaults: resolvePreferences([], null),
    reachable,
    clubNames,
    now,
    newId,
  })

  let inserted = new Set<string>()
  if (plan.notifications.length > 0) {
    const rows = await tx
      .insert(notifications)
      .values(
        plan.notifications.map((n) => ({
          id: n.id,
          clubId: n.clubId,
          recipientId: n.recipientId,
          type: n.type,
          messageKey: n.messageKey,
          params: n.params,
          link: n.link,
          category: n.category,
          eventId: n.eventId,
          dedupeKey: n.dedupeKey,
          createdAt: now,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: notifications.id })
    inserted = new Set(rows.map((r) => r.id))
  }
  // Deliveries only for notifications this call created: a replay adds nothing.
  const deliveries = plan.deliveries.filter((d) => inserted.has(d.notificationId))
  if (deliveries.length > 0) {
    await tx.insert(notificationDeliveries).values(
      deliveries.map((d) => ({
        id: d.id,
        clubId: d.clubId,
        notificationId: d.notificationId,
        recipientId: d.recipientId,
        channel: d.channel,
        category: d.category,
        timeCritical: d.timeCritical,
        digestible: d.digestible,
        notBefore: d.notBefore,
        nextAttemptAt: d.notBefore,
        expiresAt: d.expiresAt,
        fallbackWhen: d.fallbackWhen,
      })),
    )
  }
  const reminders = await applyReminderChanges(tx, event, reminderChanges(event, now), newId)
  return {
    notifications: inserted.size,
    deliveries: deliveries.length,
    scheduled: reminders.scheduled,
    cancelled: reminders.cancelled,
  }
}

/**
 * Processes due outbox rows for the notifications consumer, one event per
 * transaction. Concurrent dispatchers skip each other's rows (SKIP LOCKED);
 * a crash before commit leaves the row for the next run (at least once), and
 * dedupe keys make the replay harmless. A failing event is retried with
 * backoff and parked after OUTBOX_MAX_ATTEMPTS; it never blocks the others.
 */
export async function dispatchOutbox(
  db: Database,
  opts: DispatchOptions = {},
): Promise<OutboxDispatchResult> {
  const limit = opts.limit ?? 100
  const newId = opts.newId ?? (() => uuidv7())
  const result: OutboxDispatchResult = {
    events: 0,
    notifications: 0,
    deliveries: 0,
    failed: 0,
    remindersScheduled: [],
    remindersCancelled: 0,
  }
  for (let i = 0; i < limit; i++) {
    const now = opts.now ?? new Date()
    const done = await withNotifier(db, async (tx) => {
      const [pending] = await tx
        .select()
        .from(outboxPending)
        .where(
          and(
            eq(outboxPending.consumer, NOTIFICATIONS_CONSUMER),
            isNull(outboxPending.failedAt),
            lte(outboxPending.availableAt, now),
          ),
        )
        .orderBy(asc(outboxPending.availableAt), asc(outboxPending.eventId))
        .limit(1)
        .for('update', { skipLocked: true })
      if (!pending) return false
      const where = and(
        eq(outboxPending.consumer, pending.consumer),
        eq(outboxPending.eventId, pending.eventId),
      )
      try {
        const processed = await tx.transaction(async (sp) => {
          const [row] = await sp
            .select()
            .from(domainEvents)
            .where(eq(domainEvents.id, pending.eventId))
          // The FK makes a missing event impossible; treat it as done if retention removed it.
          if (!row) return null
          return processEvent(sp, toStoredEvent(row), now, newId)
        })
        await tx.delete(outboxPending).where(where)
        result.events++
        if (processed) {
          result.notifications += processed.notifications
          result.deliveries += processed.deliveries
          result.remindersScheduled.push(...processed.scheduled)
          result.remindersCancelled += processed.cancelled
        }
      } catch (e) {
        const attempts = pending.attempts + 1
        const permanent = e instanceof InvalidEventError
        const code = e instanceof InvalidEventError ? e.code : 'processing_failed'
        await tx
          .update(outboxPending)
          .set({
            attempts,
            lastErrorCode: code,
            availableAt: new Date(now.getTime() + retryDelayMs(attempts, OUTBOX_RETRY, 0.5)),
            failedAt: permanent || attempts >= OUTBOX_MAX_ATTEMPTS ? now : null,
          })
          .where(where)
        result.failed++
      }
      return true
    })
    if (!done) break
  }
  return result
}

/** Outbox health for monitoring: due, parked and oldest due age. */
export async function outboxStats(db: Database, now: Date = new Date()) {
  return withNotifier(db, async (tx) => {
    const [r] = await tx
      .select({
        due: sql<number>`count(*) filter (where ${outboxPending.failedAt} is null and ${outboxPending.availableAt} <= ${now.toISOString()}::timestamptz)::int`,
        parked: sql<number>`count(*) filter (where ${outboxPending.failedAt} is not null)::int`,
        oldestDueAt: sql<Date | null>`min(${outboxPending.availableAt}) filter (where ${outboxPending.failedAt} is null)`,
      })
      .from(outboxPending)
    return {
      due: r?.due ?? 0,
      parked: r?.parked ?? 0,
      oldestDueAt: r?.oldestDueAt ? new Date(r.oldestDueAt) : null,
    }
  })
}
