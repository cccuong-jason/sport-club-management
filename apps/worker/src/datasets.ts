import {
  CrawlError,
  osmExtractProviderFor,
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
 * Dataset sources in the worker (ADR 0036): their cache directory, the not_seen ledger in
 * Postgres, and the weekly osm_extract_refresh job.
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

/**
 * osm_extract_refresh: for each enabled osm_extract row, prepares the extract (download when
 * the published md5 changed, parse once) and starts one run per province. A province whose run
 * cannot start (source switched off meanwhile) is counted, not fatal.
 */
export function osmExtractRefreshHandler(deps: {
  rows: readonly SourceDefinition[]
  datasets: DatasetsConfig
  areas: readonly Area[]
  pipeline: Pick<Pipeline, 'startRun'>
}): JobHandler {
  return async ({ signal, log }: JobContext) => {
    const out = { sources: 0, downloaded: 0, venues: 0, started: 0, notStarted: 0 }
    for (const def of deps.rows) {
      if (def.adapter !== 'osm_extract' || !def.enabled) continue
      const provider = osmExtractProviderFor(def, deps.datasets)
      if (!provider) continue
      out.sources++
      const prepared = await provider.prepare()
      if (prepared.downloaded) out.downloaded++
      out.venues += prepared.venues.length
      log({ event: 'osm_extract_prepared', source: def.id, version: prepared.version })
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
