import type { ProvinceId } from '@scm/contract'
import {
  deleteEndedExternalGames,
  externalGamesEnabled,
  jobReported,
  knownExternalGames,
  matchExternalGameVenues,
  saveExternalGames,
  type Database,
} from '@scm/core'
import {
  loadGameSources,
  runGameSource,
  type Area,
  type FetchLike,
  type GameSource,
} from '@scm/crawler'
import { JobError, type JobContext, type JobHandler } from './scheduler'

/*
 * external_games_refresh (ADR 0074), every 30 minutes: deletes the games that are over, then,
 * while the switch is on, reads each source once and stores what it learned. A run that fails
 * deletes nothing: games it could not ask about keep their old read time and leave the public
 * list when that is too old.
 *
 * Trouble on another site is no failure of ours: the run succeeds and says so in its counters
 * (`refused`, `paused`, `stopped.<reason>`). A failed job would turn /health/jobs to 503, and the
 * worker's own health check with it.
 */

/** How long we stay away after a site turned us away. */
export const REFUSED_PAUSE_MS = 24 * 3_600_000

export type ExternalGamesDeps = {
  db: Database
  fetch: FetchLike
  userAgent: string
  areas: readonly Area[]
  sources?: readonly GameSource[]
  sleep?: (ms: number) => Promise<void>
}

type Totals = Record<'ended' | 'saved' | 'gone' | 'requests', number> & Record<string, number>

export function externalGamesHandler(deps: ExternalGamesDeps): JobHandler {
  const { db } = deps
  const sources = deps.sources ?? loadGameSources()
  const provinces = new Map(
    deps.areas
      .filter((a) => a.kind !== 'district')
      .map((a) => [a.name, a.id as ProvinceId] as const),
  )

  return async ({ now, signal, log }: JobContext) => {
    const total = {
      ended: await deleteEndedExternalGames(db, now()),
      saved: 0,
      gone: 0,
      requests: 0,
    } as Totals
    if (!(await externalGamesEnabled(db))) return total
    // The run log is per job, so a refusal by one source pauses them all. There is one source.
    const since = new Date(now().getTime() - REFUSED_PAUSE_MS)
    if (await jobReported(db, { job: 'external_games_refresh', counter: 'refused', since })) {
      return { ...total, paused: 1 }
    }

    for (const source of sources) {
      const readAt = now()
      const run = await runGameSource(source, {
        fetch: async (url, init) => {
          if (signal.aborted) throw new Error('lease_lost')
          return deps.fetch(url, init)
        },
        previous: await knownExternalGames(db, source.id, readAt),
        userAgent: deps.userAgent,
        now,
        sleep: deps.sleep,
      })
      // Another worker may be reading by now.
      if (signal.aborted) throw new JobError('lease_lost', total)
      const placed = run.games.map((game) => ({
        game,
        provinceId: (game.area.province && provinces.get(game.area.province)) || null,
      }))
      const venues = await matchExternalGameVenues(db, placed)
      const stored = await saveExternalGames(db, {
        source: source.id,
        games: placed.map((p) => ({ ...p, venueId: venues.get(p.game.sourceUrl) ?? null })),
        gone: run.gone,
        readAt,
      })
      total.saved += stored.saved
      total.gone += stored.gone
      total.requests += run.requests
      log({
        event: 'external_games_read',
        source: source.id,
        stopReason: run.stopReason,
        refused: run.refused,
        skipped: run.skipped,
        dropped: run.dropped,
      })
      if (run.refused) total.refused = (total.refused ?? 0) + 1
      // A full budget is a limit: the games left over come first next time.
      if (run.stopReason && run.stopReason !== 'budget_requests') {
        const key = `stopped.${run.stopReason}`
        total[key] = (total[key] ?? 0) + 1
      }
    }
    return total
  }
}
