import type { JobName } from '@scm/contract'
import {
  politeHostInterval,
  type ConfigModuleId,
  type ConfigReader,
  type ConfigRuntime,
  type CrawlPoliteness,
  type CrawlRetentionConfig,
  type Database,
  type RunRequestResult,
} from '@scm/core'
import {
  claimRunRequests,
  finishRunRequest,
  syncCrawlAreas,
  type CrawlAreaDefinition,
} from '@scm/core/crawler'
import { isCrawlError, type Area, type Pipeline } from '@scm/crawler'
import { crawlRetentionConfig, type WorkerEnv } from './env'
import type { JobContext, JobHandler } from './scheduler'

/*
 * The worker's side of the ops portal (ADR 0044):
 * - crawl_run_requests: every minute, start the runs operators asked for in the portal;
 * - crawl_areas: the areas config copied into the database for the portal's run form;
 * - live config: values the config store holds, read through a short-TTL reader so a publish
 *   takes effect without a restart. Environment variables still win where a module lists them.
 */

/** areas.json as rows. A province or city area is its own province. */
export function areaRows(areas: readonly Area[]): CrawlAreaDefinition[] {
  return areas.map((a) => ({
    id: a.id,
    name: a.name,
    nameEn: a.nameEn,
    kind: a.kind,
    provinceId: a.province ?? (a.kind === 'district' ? null : a.id),
  }))
}

export async function syncAreas(db: Database, areas: readonly Area[]): Promise<void> {
  await syncCrawlAreas(db, areaRows(areas))
}

export function runRequestsHandler(deps: {
  db: Database
  pipeline: Pick<Pipeline, 'startRun'>
}): JobHandler {
  return async ({ now, signal, log }: JobContext) => {
    const claimed = await claimRunRequests(deps.db, now())
    let started = 0
    let notStarted = 0
    let lost = 0
    for (const req of claimed) {
      if (signal.aborted) break
      const results: Record<string, RunRequestResult> = {}
      for (const source of req.sourceIds) {
        try {
          const run = await deps.pipeline.startRun({
            areaId: req.areaId,
            source,
            trigger: 'api',
            dryRun: req.dryRun,
            force: req.force,
            ...(req.maxPages === null ? {} : { maxPages: req.maxPages }),
          })
          results[source] = { runId: run.id }
          started++
        } catch (e) {
          if (!isCrawlError(e)) throw e
          results[source] = { error: e.code }
          notStarted++
        }
      }
      const ok = await finishRunRequest(deps.db, req, results, now())
      if (!ok) {
        lost++
        log({ event: 'run_request_claim_lost', requestId: req.id })
      }
    }
    return {
      requests: claimed.length,
      runsStarted: started,
      sourcesNotStarted: notStarted,
      claimsLost: lost,
    }
  }
}

/**
 * A synchronous view of a config module for code that cannot await (the HTTP client's host
 * spacing): the last value read, refreshed in the background through the reader's cache.
 */
export function liveConfig<K extends ConfigModuleId>(
  reader: ConfigReader,
  id: K,
  initial: ConfigRuntime<K>,
): { current(): ConfigRuntime<K>; refresh(): Promise<void> } {
  let value = initial
  let pending: Promise<void> | null = null
  const refresh = () => {
    pending ??= reader
      .get(id)
      .then((v) => {
        value = v
      })
      .catch(() => {})
      .finally(() => {
        pending = null
      })
    return pending
  }
  return {
    current() {
      void refresh()
      return value
    },
    refresh,
  }
}

/** Source spacing and recrawl days with the portal's overrides on top of the registry rows. */
export function politeSourceWiring(
  politeness: () => CrawlPoliteness,
  base: { sourceIntervalMs: (id: string) => number; recrawlDays: (id: string) => number },
) {
  return {
    sourceIntervalMs: (id: string) =>
      politeness().sources[id]?.rateLimitMs ?? base.sourceIntervalMs(id),
    recrawlDays: (id: string) => politeness().sources[id]?.recrawlDays ?? base.recrawlDays(id),
    hostInterval: (host: string, fallback: (host: string) => number) =>
      politeHostInterval(politeness(), host, fallback(host)),
  }
}

const RETENTION_ENV = {
  CRAWL_RETENTION_SNAPSHOT_DAYS: 'snapshotDays',
  CRAWL_RETENTION_JOB_KEY_DAYS: 'jobKeyDays',
  CRAWL_RETENTION_BLOB_GRACE_HOURS: 'blobGraceHours',
} as const

/** Crawl retention: the stored config, with each CRAWL_RETENTION_* variable that is set winning. */
export function crawlRetentionLive(
  reader: ConfigReader,
  env: WorkerEnv,
  raw: Record<string, string | undefined>,
): () => Promise<CrawlRetentionConfig> {
  const fromEnv = crawlRetentionConfig(env)
  return async () => {
    const out: CrawlRetentionConfig = { ...(await reader.get('crawl_retention')) }
    for (const [name, key] of Object.entries(RETENTION_ENV)) {
      if (raw[name]?.trim()) out[key] = fromEnv[key]
    }
    return out
  }
}

/**
 * Scheduler crons: the stored crons, except jobs whose cron the environment sets (JOB_CRONS,
 * MATCH_SWEEP_CRON). Returns only the crons that differ from `current`.
 */
export function cronChanges(
  stored: Partial<Record<JobName, string>>,
  envCrons: Partial<Record<JobName, string>>,
  current: readonly { name: JobName; cron: string }[],
): Partial<Record<JobName, string>> {
  const out: Partial<Record<JobName, string>> = {}
  for (const j of current) {
    if (envCrons[j.name] !== undefined) continue
    const want = stored[j.name]
    if (want && want !== j.cron) out[j.name] = want
  }
  return out
}
