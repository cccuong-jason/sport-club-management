import { type PgBoss } from 'pg-boss'
import { z } from 'zod'
import {
  findSweepWork,
  runSweepItem,
  SWEEP_KINDS,
  type Database,
  type SweepItem,
  type SweepKind,
  type SweepOutcome,
} from '@scm/core'

/*
 * The match deadline sweeper on pg-boss (ADR 0026).
 *
 * A cron job (`match-sweep-scan`, every minute by default, Asia/Ho_Chi_Minh)
 * finds every due deadline and enqueues one job per item on the queue of its
 * kind. The item jobs act through core's runSweepItem, which locks the row and
 * re-checks the deadline against the clock, so a retry, a duplicate or an item
 * already handled lazily by a request changes nothing. Each queue uses the
 * `exclusive` policy with `<kind>:<id>` as singletonKey: one queued or active
 * job per item. Every change is logged with its domain event code.
 */

export const MATCH_QUEUES = {
  scan: 'match-sweep-scan',
  close_acceptance: 'match-close-acceptance',
  expire_unpaid_deposit: 'match-expire-unpaid-deposit',
  auto_confirm_result: 'match-auto-confirm-result',
  mark_obligation_overdue: 'settlement-mark-overdue',
} as const satisfies Record<SweepKind | 'scan', string>

export type MatchQueueName = (typeof MATCH_QUEUES)[keyof typeof MATCH_QUEUES]

const ITEM_QUEUES = SWEEP_KINDS.map((k) => MATCH_QUEUES[k])

/** Retries with backoff; an item job is cheap and idempotent, so retrying is always safe. */
export const MATCH_QUEUE_OPTIONS = {
  retryLimit: 5,
  retryDelay: 15,
  retryBackoff: true,
  expireInSeconds: 120,
} as const

export const MATCH_SWEEP_CRON = '* * * * *'
export const MATCH_SWEEP_TZ = 'Asia/Ho_Chi_Minh'

export const SweepJob = z.object({
  kind: z.enum(SWEEP_KINDS),
  id: z.uuid(),
  clubId: z.uuid(),
})

export const sweepKey = (item: SweepItem) => `${item.kind}:${item.id}`

export type MatchSweeperDeps = {
  db: Database
  /** Enqueues an item job; false when one with the same key is already queued or active. */
  enqueue: (queue: MatchQueueName, data: SweepItem, key: string) => Promise<boolean>
  now: () => Date
  log?: (event: Record<string, unknown>) => void
  /** Most items per kind per scan. */
  batch?: number
}

export function createMatchSweeper(deps: MatchSweeperDeps) {
  const log = deps.log ?? (() => {})
  return {
    /** Finds due deadlines and enqueues one job per item. */
    async scan(): Promise<{ found: number; enqueued: number }> {
      const items = await findSweepWork(deps.db, deps.now(), deps.batch ?? 500)
      let enqueued = 0
      for (const item of items) {
        if (await deps.enqueue(MATCH_QUEUES[item.kind], item, sweepKey(item))) enqueued++
      }
      if (items.length > 0) log({ event: 'match_sweep_scan', found: items.length, enqueued })
      return { found: items.length, enqueued }
    },

    /** Handles one item job. Invalid payloads fail without retry value; the job ends. */
    async handle(data: unknown): Promise<SweepOutcome> {
      const item = SweepJob.parse(data)
      const outcome = await runSweepItem(deps.db, item, deps.now())
      log({
        event: outcome.event ? 'match_sweep_applied' : 'match_sweep_noop',
        kind: item.kind,
        id: item.id,
        code: outcome.event,
      })
      return outcome
    },
  }
}

export type MatchSweeper = ReturnType<typeof createMatchSweeper>

export async function createMatchQueues(boss: PgBoss) {
  for (const name of [MATCH_QUEUES.scan, ...ITEM_QUEUES]) {
    if (await boss.getQueue(name)) await boss.updateQueue(name, MATCH_QUEUE_OPTIONS)
    else await boss.createQueue(name, { policy: 'exclusive', ...MATCH_QUEUE_OPTIONS })
  }
}

export function bossMatchEnqueue(boss: PgBoss): MatchSweeperDeps['enqueue'] {
  return async (queue, data, key) => (await boss.send(queue, data, { singletonKey: key })) !== null
}

export async function registerMatchSweeper(
  boss: PgBoss,
  sweeper: MatchSweeper,
  opts: { pollingIntervalSeconds?: number } = {},
) {
  const pollingIntervalSeconds = opts.pollingIntervalSeconds ?? 2
  await boss.work(MATCH_QUEUES.scan, { batchSize: 1, pollingIntervalSeconds }, async () => {
    await sweeper.scan()
  })
  for (const name of ITEM_QUEUES) {
    await boss.work(
      name,
      { batchSize: 1, localConcurrency: 2, pollingIntervalSeconds },
      async ([job]) => {
        if (job) await sweeper.handle(job.data)
      },
    )
  }
}

/** The recurring scan. The key makes re-registration on every start a no-op update. */
export async function scheduleMatchSweep(boss: PgBoss, cron: string = MATCH_SWEEP_CRON) {
  await boss.schedule(MATCH_QUEUES.scan, cron, null, { key: 'match-sweep', tz: MATCH_SWEEP_TZ })
}

/** Queues, workers and the schedule, for the long-running worker. */
export async function startMatchSweeper(
  boss: PgBoss,
  db: Database,
  opts: {
    cron?: string
    now?: () => Date
    log?: (event: Record<string, unknown>) => void
    pollingIntervalSeconds?: number
    schedule?: boolean
  } = {},
) {
  await createMatchQueues(boss)
  const sweeper = createMatchSweeper({
    db,
    enqueue: bossMatchEnqueue(boss),
    now: opts.now ?? (() => new Date()),
    log: opts.log,
  })
  await registerMatchSweeper(boss, sweeper, { pollingIntervalSeconds: opts.pollingIntervalSeconds })
  if (opts.schedule ?? true) await scheduleMatchSweep(boss, opts.cron)
  return sweeper
}
