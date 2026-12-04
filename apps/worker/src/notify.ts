import { type PgBoss } from 'pg-boss'
import {
  channelsFromEnv,
  deliverDue,
  dispatchOutbox,
  fireDueReminders,
  fireReminder,
  upcomingReminders,
  type ChannelRegistry,
  type Database,
  type ScheduledReminder,
  type SmsCaps,
} from '@scm/core'
import { SCHEDULE_TZ } from './queue'

/*
 * The notification runtime (ADR 0029) on pg-boss:
 * - notify-dispatch drains the outbox into notifications, deliveries and
 *   reminders, and arms a delayed notify-reminder job per new reminder.
 * - notify-deliver sends due deliveries through the configured channels.
 * - notify-reminder fires one reminder at its time; a cancelled or late one is a no-op.
 * - notify-sweep fires reminders whose job was lost and re-arms upcoming ones.
 * Dispatch and deliver run on a cron floor (every minute) and on an
 * in-process tick; the `stately` policy keeps at most one queued and one
 * active job each, so ticks never pile up. Correctness never depends on pg-boss:
 * the outbox, deliveries and reminders are rows with their own state.
 */

export const NOTIFY_QUEUES = {
  dispatch: 'notify-dispatch',
  deliver: 'notify-deliver',
  reminder: 'notify-reminder',
  sweep: 'notify-sweep',
} as const
type NotifyQueue = (typeof NOTIFY_QUEUES)[keyof typeof NOTIFY_QUEUES]

const QUEUE_SETUP: Record<NotifyQueue, Parameters<PgBoss['createQueue']>[1]> = {
  'notify-dispatch': { policy: 'stately', retryLimit: 3, retryDelay: 5, expireInSeconds: 300 },
  'notify-deliver': { policy: 'stately', retryLimit: 3, retryDelay: 5, expireInSeconds: 600 },
  'notify-reminder': {
    policy: 'exclusive',
    retryLimit: 5,
    retryDelay: 10,
    retryBackoff: true,
    expireInSeconds: 120,
  },
  'notify-sweep': { policy: 'stately', retryLimit: 1, expireInSeconds: 300 },
}

/** Reminders are armed this far ahead by the sweep; dispatch arms new ones at once. */
export const ARM_HORIZON_MS = 7 * 24 * 3_600_000
/** Batches per job, so one job cannot run forever when a backlog builds up. */
const MAX_BATCHES = 20
const BATCH = 100

export type NotifyOptions = {
  channels?: ChannelRegistry
  /** SMS cost guards (ADR 0030); default from the core defaults. */
  smsCaps?: SmsCaps
  /** In-process tick for dispatch and deliver; 0 disables it (cron only). */
  tickSeconds?: number
  pollingIntervalSeconds?: number
  now?: () => Date
  log?: (event: Record<string, unknown>) => void
}

export async function createNotifyQueues(boss: PgBoss) {
  for (const [name, options] of Object.entries(QUEUE_SETUP)) {
    if (!(await boss.getQueue(name))) await boss.createQueue(name, options)
  }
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

const kick = (boss: PgBoss, queue: NotifyQueue) => boss.send(queue, {})

export async function startNotifications(db: Database, boss: PgBoss, opts: NotifyOptions = {}) {
  const log = opts.log ?? (() => {})
  const now = opts.now ?? (() => new Date())
  const channels = opts.channels ?? channelsFromEnv({}).channels
  const polling = { pollingIntervalSeconds: opts.pollingIntervalSeconds ?? 2 }
  await createNotifyQueues(boss)

  await boss.work(NOTIFY_QUEUES.dispatch, { batchSize: 1, ...polling }, async () => {
    let deliveries = 0
    for (let i = 0; i < MAX_BATCHES; i++) {
      const r = await dispatchOutbox(db, { now: now(), limit: BATCH })
      deliveries += r.deliveries
      await armReminders(boss, r.remindersScheduled)
      if (r.events + r.failed > 0 || r.remindersCancelled > 0) {
        log({
          event: 'notify_dispatch',
          events: r.events,
          notifications: r.notifications,
          deliveries: r.deliveries,
          failed: r.failed,
          remindersScheduled: r.remindersScheduled.length,
          remindersCancelled: r.remindersCancelled,
        })
      }
      if (r.events + r.failed < BATCH) break
    }
    if (deliveries > 0) await kick(boss, NOTIFY_QUEUES.deliver)
  })

  await boss.work(NOTIFY_QUEUES.deliver, { batchSize: 1, ...polling }, async () => {
    for (let i = 0; i < MAX_BATCHES; i++) {
      const r = await deliverDue(db, { channels, now, limit: BATCH, smsCaps: opts.smsCaps })
      const handled =
        r.sent + r.retried + r.failed + r.cancelled + r.digested + r.skipped + r.capped
      if (handled + r.rateLimited > 0) log({ event: 'notify_deliver', ...r })
      if (handled < BATCH) break
    }
  })

  await boss.work<{ reminderId: string }>(
    NOTIFY_QUEUES.reminder,
    { batchSize: 1, ...polling },
    async ([job]) => {
      if (!job) return
      const result = await fireReminder(db, job.data.reminderId, now())
      log({ event: 'notify_reminder', result })
      if (result === 'fired') await kick(boss, NOTIFY_QUEUES.dispatch)
    },
  )

  await boss.work(NOTIFY_QUEUES.sweep, { batchSize: 1, ...polling }, async () => {
    const at = now()
    const fired = await fireDueReminders(db, at)
    const armed = await armReminders(
      boss,
      await upcomingReminders(db, new Date(at.getTime() + ARM_HORIZON_MS)),
    )
    if (fired.fired + fired.skipped + armed > 0) log({ event: 'notify_sweep', ...fired, armed })
    if (fired.fired > 0) await kick(boss, NOTIFY_QUEUES.dispatch)
  })

  const tz = { tz: SCHEDULE_TZ }
  await boss.schedule(NOTIFY_QUEUES.dispatch, '* * * * *', {}, tz)
  await boss.schedule(NOTIFY_QUEUES.deliver, '* * * * *', {}, tz)
  await boss.schedule(NOTIFY_QUEUES.sweep, '*/5 * * * *', {}, tz)

  const tickSeconds = opts.tickSeconds ?? 5
  const timer =
    tickSeconds > 0
      ? setInterval(() => {
          void Promise.all([
            kick(boss, NOTIFY_QUEUES.dispatch),
            kick(boss, NOTIFY_QUEUES.deliver),
          ]).catch((e: unknown) =>
            log({ event: 'notify_tick_error', name: e instanceof Error ? e.name : 'unknown' }),
          )
        }, tickSeconds * 1000)
      : null
  timer?.unref()

  return {
    channels,
    stop() {
      if (timer) clearInterval(timer)
    },
  }
}
