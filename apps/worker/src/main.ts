import { describeConfig, loadEnv } from './env'
import { startMatchSweeper } from './match-sweeper'
import { scheduleRecrawls } from './queue'
import { createRuntime } from './runtime'
import { scheduleVerification } from './verification'

/*
 * The long-running crawl worker: works every crawl queue and owns the
 * recrawl schedules from config/areas.json. Logs are JSON lines without
 * secret values. Stops gracefully on SIGINT/SIGTERM.
 */

const log = (e: Record<string, unknown>) =>
  process.stdout.write(`${JSON.stringify({ at: new Date().toISOString(), ...e })}\n`)

const config = loadEnv(process.env)
log({ event: 'config', ...describeConfig(config) })
const rt = await createRuntime(config, { log })
if (config.CRAWL_SCHEDULES) {
  log({ event: 'schedules', count: await scheduleRecrawls(rt.boss, rt.areas) })
}
if (config.MATCH_SWEEPER) {
  await startMatchSweeper(rt.boss, rt.db, { cron: config.MATCH_SWEEP_CRON, log })
  log({ event: 'match_sweeper_started', cron: config.MATCH_SWEEP_CRON })
}
if (config.VERIFICATION_SCHEDULE) {
  await scheduleVerification(rt.boss)
  log({ event: 'verification_schedule', cron: 'every 10 minutes' })
}
log({ event: 'worker_started' })

let stopping = false
const stop = async (signal: string) => {
  if (stopping) return
  stopping = true
  log({ event: 'worker_stopping', signal })
  await rt.stop()
  process.exit(0)
}
process.on('SIGINT', () => void stop('SIGINT'))
process.on('SIGTERM', () => void stop('SIGTERM'))
