import { parseArgs } from 'node:util'
import type { Database } from '@scm/core'
import { loadEnv, type WorkerEnv } from './env'
import { rejudgeGeocodes } from './geocode'
import { openDatabase } from './runtime'

export const GEOCODE_REJUDGE_HELP = `Usage: geocode-rejudge [--dry-run]

Judges every stored geocoding outcome of former rules again (ADR 0098), from the cached answers:
nothing is sent to the geocoder, and GEOCODER may be off. A pin that no longer passes stops
counting, and its venue is recomputed from its other observations. Nothing is deleted. A second run
finds nothing to do. With GEOCODER on, the venue_geocode job does the same before each tick.

  --dry-run   Count what would happen; write nothing ("lostLocation" stays 0)

Prints one line per venue on stderr and the counts as JSON on stdout.
Exit codes: 0 done, 1 failed, 2 usage or configuration error.
`

export type GeocodeRejudgeDeps = {
  open?: (env: WorkerEnv) => Promise<{ db: Database; close: () => Promise<void> }>
  now?: () => Date
}

export async function geocodeRejudgeMain(
  argv: string[],
  env: NodeJS.ProcessEnv,
  io: { out: (s: string) => void; err: (s: string) => void },
  deps: GeocodeRejudgeDeps = {},
): Promise<number> {
  let dryRun: boolean
  let config: WorkerEnv
  try {
    const { values } = parseArgs({
      args: argv,
      options: { 'dry-run': { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
    })
    if (values.help) {
      io.out(GEOCODE_REJUDGE_HELP)
      return 0
    }
    dryRun = values['dry-run'] ?? false
    config = loadEnv(env)
  } catch (e) {
    io.err(`${e instanceof Error ? e.message : 'usage'}\n\n${GEOCODE_REJUDGE_HELP}`)
    return 2
  }
  const log = (event: Record<string, unknown>) => io.err(`${JSON.stringify(event)}\n`)
  const opened = await (deps.open ?? ((c: WorkerEnv) => openDatabase(c, log)))(config)
  try {
    const r = await rejudgeGeocodes(opened.db, {
      now: deps.now ?? (() => new Date()),
      dryRun,
      onVenue: (v) => log({ event: 'geocode_rejudged', ...v }),
    })
    io.out(`${JSON.stringify({ dryRun, ...r }, null, 2)}\n`)
    return 0
  } finally {
    await opened.close()
  }
}
