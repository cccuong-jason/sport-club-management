import { DomainEventCode } from '@scm/contract'
import { and, asc, eq, lte, sql } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { scheduledReminders } from '../../db/notification-schema'
import { fireDecision, type FireDecision } from '../domain/reminders'
import { publishEvent } from './outbox'
import { withNotifier } from './tx'

export type FireResult = 'fired' | 'skipped' | 'not_scheduled' | 'not_found'

/**
 * Fires one reminder: publishes its event into the outbox and marks it fired,
 * in one transaction. A reminder that was cancelled (the deposit was paid, the
 * match was cancelled) or whose due time passed becomes a no-op, so a late or
 * repeated job never notifies anyone.
 */
export async function fireReminder(
  db: Database,
  reminderId: string,
  now: Date = new Date(),
): Promise<FireResult> {
  return withNotifier(db, async (tx) => {
    const [r] = await tx
      .select()
      .from(scheduledReminders)
      .where(eq(scheduledReminders.id, reminderId))
      .for('update')
    if (!r) return 'not_found'
    const decision: FireDecision = fireDecision(r, now)
    if (decision === 'skip_not_scheduled') return 'not_scheduled'
    if (decision === 'skip_due_passed') {
      await tx
        .update(scheduledReminders)
        .set({ status: 'skipped', updatedAt: now })
        .where(eq(scheduledReminders.id, r.id))
      return 'skipped'
    }
    const code = DomainEventCode.parse(r.eventCode)
    const eventId = await publishEvent(tx, {
      code,
      params: r.params,
      audienceClubIds: r.audienceClubIds,
      subject: { type: 'match', id: r.subjectId },
      dedupeKey: `reminder:${r.id}`,
      occurredAt: now,
      actorUserId: null,
    } as Parameters<typeof publishEvent>[1])
    await tx
      .update(scheduledReminders)
      .set({ status: 'fired', firedEventId: eventId, updatedAt: now })
      .where(eq(scheduledReminders.id, r.id))
    return 'fired'
  })
}

/**
 * Safety net for lost delayed jobs: fires every reminder that is due. Run on a
 * schedule; reminders already fired by their job are skipped.
 */
export async function fireDueReminders(
  db: Database,
  now: Date = new Date(),
  limit = 200,
): Promise<{ fired: number; skipped: number }> {
  const due = await withNotifier(db, (tx) =>
    tx
      .select({ id: scheduledReminders.id })
      .from(scheduledReminders)
      .where(and(eq(scheduledReminders.status, 'scheduled'), lte(scheduledReminders.fireAt, now)))
      .orderBy(asc(scheduledReminders.fireAt))
      .limit(limit),
  )
  let fired = 0
  let skipped = 0
  for (const { id } of due) {
    const r = await fireReminder(db, id, now)
    if (r === 'fired') fired++
    else if (r === 'skipped') skipped++
  }
  return { fired, skipped }
}

/** Scheduled reminders firing before `until` (the worker re-arms delayed jobs from these). */
export async function upcomingReminders(db: Database, until: Date, limit = 1000) {
  return withNotifier(db, (tx) =>
    tx
      .select({ id: scheduledReminders.id, fireAt: scheduledReminders.fireAt })
      .from(scheduledReminders)
      .where(
        and(
          eq(scheduledReminders.status, 'scheduled'),
          sql`${scheduledReminders.fireAt} < ${until}`,
        ),
      )
      .orderBy(asc(scheduledReminders.fireAt))
      .limit(limit),
  )
}
