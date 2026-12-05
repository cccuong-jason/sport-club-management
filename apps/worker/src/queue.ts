import { type PgBoss } from 'pg-boss'
import {
  JOB_SCHEMAS,
  QUEUE_OPTIONS,
  QUEUES,
  type Area,
  type Enqueuer,
  type Pipeline,
  type QueueName,
} from '@scm/crawler'

/*
 * pg-boss as the crawl job queue. Every queue uses the `exclusive` policy and
 * the job's idempotency key as singletonKey, so a key can be queued or active
 * only once. Retries, backoff and expiry come from QUEUE_OPTIONS.
 */

const ALL_QUEUES = Object.values(QUEUES) as QueueName[]

/** Jobs per process at once; requests to one host are still spaced by the host limiter. */
const CONCURRENCY: Record<QueueName, number> = {
  'crawl-discover': 1,
  'crawl-fetch': 4,
  'crawl-extract': 2,
  'crawl-emit': 4,
  'crawl-finalize': 1,
  'crawl-recrawl': 1,
}

export const SCHEDULE_TZ = 'Asia/Ho_Chi_Minh'

export async function createQueues(boss: PgBoss) {
  for (const name of ALL_QUEUES) {
    const options = { policy: 'exclusive' as const, ...QUEUE_OPTIONS[name] }
    if (await boss.getQueue(name)) await boss.updateQueue(name, QUEUE_OPTIONS[name])
    else await boss.createQueue(name, options)
  }
}

export function bossEnqueuer(boss: PgBoss): Enqueuer {
  return {
    async send(queue, data, { key, startAfterSeconds, priority }) {
      const id = await boss.send(queue, data, {
        singletonKey: key,
        ...(startAfterSeconds ? { startAfter: startAfterSeconds } : {}),
        // Higher first within a queue: what a source ranks as likely venues goes first.
        ...(priority !== undefined ? { priority } : {}),
      })
      return id !== null
    },
  }
}

export async function registerWorkers(
  boss: PgBoss,
  pipeline: Pipeline,
  opts: { pollingIntervalSeconds?: number } = {},
) {
  for (const name of ALL_QUEUES) {
    await boss.work(
      name,
      {
        batchSize: 1,
        includeMetadata: true,
        localConcurrency: CONCURRENCY[name],
        pollingIntervalSeconds: opts.pollingIntervalSeconds ?? 2,
      },
      async ([job]) => {
        if (!job) return
        await pipeline.handle(name, job.data, {
          retryCount: job.retryCount,
          retryLimit: job.retryLimit,
        })
      },
    )
  }
}

/** One schedule per area and source with a cron in config/areas.json. */
export async function scheduleRecrawls(boss: PgBoss, areas: Area[]) {
  let n = 0
  for (const area of areas) {
    for (const [source, cron] of Object.entries(area.recrawl)) {
      const data = JOB_SCHEMAS[QUEUES.recrawl].safeParse({ areaId: area.id, source })
      if (!cron || !data.success) continue
      await boss.schedule(QUEUES.recrawl, cron, data.data, {
        key: `${area.id}/${source}`,
        tz: SCHEDULE_TZ,
      })
      n++
    }
  }
  return n
}
