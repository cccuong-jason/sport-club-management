import { type PgBoss } from 'pg-boss'
import {
  channelsFromEnv,
  deliverDue,
  dispatchOutbox,
  expireDevices,
  fireDueReminders,
  fireReminder,
  upcomingReminders,
  type ChannelRegistry,
  type Database,
  type ScheduledReminder,
  type SmsCaps,
} from '@scm/core'
import type { JobName } from '@scm/contract'
import type { JobContext, JobHandler } from './scheduler'

/*
 * The notification runtime (ADR 0029) on pg-boss. Three of its jobs are the
 * scheduler's (ADR 0031), each under a lease with a run log:
 * - notify_dispatch drains the outbox into notifications, deliveries and
 *   reminders, and arms a delayed notify-reminder job per new reminder.
 * - notify_deliver sends due deliveries through the configured channels.
 * - notify_sweep fires reminders whose job was lost, re-arms upcoming ones and deletes devices
 *   whose app has not been opened for 60 days (ADR 0082).
 * notify-reminder (one job per reminder, at its time) stays here: a cancelled or
 * late reminder is a no-op. Dispatch and deliver run on a cron floor (every
 * minute) and on an in-process tick that kicks their queues; the queues keep at
 * most one queued job, so ticks never pile up. Correctness never depends on
 * pg-boss: the outbox, deliveries and reminders are rows with their own state.
 */

export const NOTIFY_QUEUES = {
  dispatch: 'notify-dispatch',
  deliver: 'notify-deliver',
  reminder: 'notify-reminder',
  sweep: 'notify-sweep',
} as const

const REMINDER_QUEUE_OPTIONS = {
  policy: 'exclusive',
  retryLimit: 5,
  retryDelay: 10,
  retryBackoff: true,
  expireInSeconds: 120,
} as const

/** Reminders are armed this far ahead by the sweep; dispatch arms new ones at once. */
export const ARM_HORIZON_MS = 7 * 24 * 3_600_000
/** Batches per job, so one job cannot run forever when a backlog builds up. */
const MAX_BATCHES = 20
const BATCH = 100

/** Queues one run of a scheduler job (no-op when one is already queued). */
export type Kick = (job: JobName) => Promise<unknown>

export type NotifyOptions = {
  kick: Kick
  /** In-process tick for dispatch and deliver; 0 disables it (cron only). */
  tickSeconds?: number
  pollingIntervalSeconds?: number
  now?: () => Date
  log?: (event: Record<string, unknown>) => void
}

/** Gives every reminder a delayed job; a reminder already queued keeps its one job. */
export async function armReminders(boss: PgBoss, reminders: ScheduledReminder[]) {
  let armed = 0
  for (const r of reminders) {
    const id = await boss.send(
      NOTIFY_QUEUES.reminder,
      { reminderId: r.id },
      { singletonKey: r.id, startAfter: r.fireAt },
    )
    if (id) armed++
  }
  return armed
}

/** The scheduler handlers. Each stops between batches when its lease is lost. */
export function notifyHandlers(
  db: Database,
  boss: PgBoss,
  deps: {
    channels?: ChannelRegistry
    /** SMS cost guards (ADR 0030); default from the core defaults. */
    smsCaps?: SmsCaps
    kick: Kick
  },
): Record<'notify_dispatch' | 'notify_deliver' | 'notify_sweep', JobHandler> {
  const channels = deps.channels ?? channelsFromEnv({}).channels
  return {
    async notify_dispatch({ now, signal }: JobContext) {
      const total = {
        events: 0,
        notifications: 0,
        deliveries: 0,
        failed: 0,
        armed: 0,
        cancelled: 0,
      }
      for (let i = 0; i < MAX_BATCHES && !signal.aborted; i++) {
        const r = await dispatchOutbox(db, { now: now(), limit: BATCH })
        total.events += r.events
        total.notifications += r.notifications
        total.deliveries += r.deliveries
        total.failed += r.failed
        total.cancelled += r.remindersCancelled
        total.armed += await armReminders(boss, r.remindersScheduled)
        if (r.events + r.failed < BATCH) break
      }
      if (total.deliveries > 0) await deps.kick('notify_deliver')
      return total
    },

    async notify_deliver({ now, signal }: JobContext) {
      const total = {
        sent: 0,
        retried: 0,
        failed: 0,
        cancelled: 0,
        digested: 0,
        skipped: 0,
        capped: 0,
        rateLimited: 0,
      }
      for (let i = 0; i < MAX_BATCHES && !signal.aborted; i++) {
        const r = await deliverDue(db, { channels, now, limit: BATCH, smsCaps: deps.smsCaps })
        for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += r[k]
        const handled =
          r.sent + r.retried + r.failed + r.cancelled + r.digested + r.skipped + r.capped
        if (handled < BATCH) break
      }
      return total
    },

    async notify_sweep({ now }: JobContext) {
      const at = now()
      const fired = await fireDueReminders(db, at)
      const armed = await armReminders(
        boss,
        await upcomingReminders(db, new Date(at.getTime() + ARM_HORIZON_MS)),
      )
      if (fired.fired > 0) await deps.kick('notify_dispatch')
      return { ...fired, armed, devicesExpired: await expireDevices(db, at) }
    },
  }
}

/** The reminder queue and the in-process tick. */
export async function startNotifications(db: Database, boss: PgBoss, opts: NotifyOptions) {
  const log = opts.log ?? (() => {})
  const now = opts.now ?? (() => new Date())
  if (!(await boss.getQueue(NOTIFY_QUEUES.reminder))) {
    await boss.createQueue(NOTIFY_QUEUES.reminder, REMINDER_QUEUE_OPTIONS)
  }
  await boss.work<{ reminderId: string }>(
    NOTIFY_QUEUES.reminder,
    { batchSize: 1, pollingIntervalSeconds: opts.pollingIntervalSeconds ?? 2 },
    async ([job]) => {
      if (!job) return
      const result = await fireReminder(db, job.data.reminderId, now())
      log({ event: 'notify_reminder', result })
      if (result === 'fired') await opts.kick('notify_dispatch')
    },
  )

  const tickSeconds = opts.tickSeconds ?? 5
  const timer =
    tickSeconds > 0
      ? setInterval(() => {
          void Promise.all([opts.kick('notify_dispatch'), opts.kick('notify_deliver')]).catch(
            (e: unknown) =>
              log({ event: 'notify_tick_error', name: e instanceof Error ? e.name : 'unknown' }),
          )
        }, tickSeconds * 1000)
      : null
  timer?.unref()

  return {
    stop() {
      if (timer) clearInterval(timer)
    },
  }
}
