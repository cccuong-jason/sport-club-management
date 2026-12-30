import {
  CrawlError,
  osmExtractProviderFor,
  overtureProviderFor,
  type Area,
  type DatasetsConfig,
  type FetchLike,
  type Pipeline,
  type SourceDefinition,
} from '@scm/crawler'
import type { Database } from '@scm/core'
import type { WorkerEnv } from './env'
import type { JobContext, JobHandler } from './scheduler'
import { pgItemLedger } from './store'

/*
 * Dataset sources in the worker (ADR 0038): their cache directory, the not_seen ledger in
 * Postgres, and the jobs that refresh them: osm_extract_refresh (weekly) and overture_refresh
 * (monthly, ADR 0073).
 */

export function datasetsConfig(opts: {
  env: Pick<WorkerEnv, 'CRAWL_CACHE_DIR'>
  db: Database
  fetch: FetchLike
  userAgent: string
  areas: readonly Area[]
  blockedHosts: readonly string[]
}): DatasetsConfig {
  return {
    cacheDir: opts.env.CRAWL_CACHE_DIR ?? null,
    fetch: opts.fetch,
    userAgent: opts.userAgent,
    ledger: pgItemLedger(opts.db),
    areas: opts.areas,
    blockedHosts: opts.blockedHosts,
  }
}

/** The areas a weekly extract run covers: every province and city (they partition the country). */
export const refreshAreas = (areas: readonly Area[]) =>
  areas.filter((a) => a.kind === 'province' || a.kind === 'city')

type RefreshDeps = {
  rows: readonly SourceDefinition[]
  datasets: DatasetsConfig
  areas: readonly Area[]
  pipeline: Pick<Pipeline, 'startRun'>
}

/**
 * For each enabled row of one dataset adapter: prepares the dataset (reads it when there is a
 * new version) and starts one run per province. A province whose run cannot start (source
 * switched off meanwhile) is counted, not fatal.
 */
function datasetRefreshHandler(
  adapter: SourceDefinition['adapter'],
  prepare: (
    def: SourceDefinition,
  ) => (() => Promise<{ downloaded: boolean; venues: number; version: string }>) | null,
  deps: RefreshDeps,
): JobHandler {
  return async ({ signal, log }: JobContext) => {
    const out = { sources: 0, downloaded: 0, venues: 0, started: 0, notStarted: 0 }
    for (const def of deps.rows) {
      if (def.adapter !== adapter || !def.enabled) continue
      const run = prepare(def)
      if (!run) continue
      out.sources++
      const prepared = await run()
      if (prepared.downloaded) out.downloaded++
      out.venues += prepared.venues
      log({ event: `${adapter}_prepared`, source: def.id, version: prepared.version })
      for (const area of refreshAreas(deps.areas)) {
        if (signal.aborted) return out
        try {
          await deps.pipeline.startRun({
            areaId: area.id,
            source: def.id,
            trigger: 'schedule',
            dryRun: false,
          })
          out.started++
        } catch (e) {
          if (!(e instanceof CrawlError) || e.retryable) throw e
          out.notStarted++
        }
      }
    }
    return out
  }
}

/** osm_extract_refresh: downloads the extract when its published md5 changed, parses it once. */
export const osmExtractRefreshHandler = (deps: RefreshDeps): JobHandler =>
  datasetRefreshHandler(
    'osm_extract',
    (def) => {
      const provider = osmExtractProviderFor(def, deps.datasets)
      return (
        provider &&
        (async () => {
          const p = await provider.prepare()
          return { downloaded: p.downloaded, venues: p.venues.length, version: p.version }
        })
      )
    },
    deps,
  )

/** overture_refresh (ADR 0073): reads the new monthly release, if there is one. */
export const overtureRefreshHandler = (deps: RefreshDeps): JobHandler =>
  datasetRefreshHandler(
    'overture',
    (def) => {
      const provider = overtureProviderFor(def, deps.datasets, deps.rows)
      return (
        provider &&
        (async () => {
          const p = await provider.prepare()
          return { downloaded: p.downloaded, venues: p.places.length, version: p.version }
        })
      )
    },
    deps,
  )
