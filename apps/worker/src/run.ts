import { getCrawlRun, finishCrawlRun, type CrawlRun } from '@scm/core/crawler'
import type { Runtime } from './runtime'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Works the queue in this process until the run is finished (or the timeout
 * passes, which stops the run with reason `timeout`). Delayed jobs (retries,
 * the finalizer) are picked up as they become due.
 */
export async function runUntilFinished(
  rt: Runtime,
  runId: string,
  opts: { timeoutMs: number; pollMs?: number },
): Promise<CrawlRun> {
  const until = Date.now() + opts.timeoutMs
  for (;;) {
    await rt.boss.drain({ timeoutSeconds: Math.max(1, Math.ceil((until - Date.now()) / 1000)) })
    const run = await getCrawlRun(rt.db, runId)
    if (!run) throw new Error('Run disappeared')
    if (run.status !== 'running') return run
    if (Date.now() >= until) {
      await finishCrawlRun(rt.db, runId, 'stopped', 'timeout')
      return (await getCrawlRun(rt.db, runId))!
    }
    await sleep(opts.pollMs ?? 500)
  }
}
