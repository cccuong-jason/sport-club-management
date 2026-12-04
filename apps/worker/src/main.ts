import { describeConfig, loadEnv } from './env'
import { scheduleRecrawls } from './queue'
import { createRuntime } from './runtime'

/*
 * The long-running worker: works every crawl queue, owns the recrawl schedules
 * from config/areas.json and the scheduler's cron entries (ADR 0031). Logs are JSON lines without
 * secret values. Stops gracefully on SIGINT/SIGTERM.
 */

const log = (e: Record<string, unknown>) =>
  process.stdout.write(`${JSON.stringify({ at: new Date().toISOString(), ...e })}\n`)

const config = loadEnv(process.env)
log({ event: 'config', ...describeConfig(config) })
const rt = await createRuntime(config, { log, schedules: true })
if (config.CRAWL_SCHEDULES) {
  log({ event: 'schedules', count: await scheduleRecrawls(rt.boss, rt.areas) })
}
if (rt.agent) log({ event: 'inquiry_agent_running', killSwitch: config.INQUIRY_AGENT_KILL_SWITCH })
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
