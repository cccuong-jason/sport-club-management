import { fileURLToPath } from 'node:url'
import type { JobName } from '@scm/contract'
import {
  cleanupRateLimitBuckets,
  localStorage,
  purgeCardPhotos,
  evaluateVenueClosures,
  recomputeVenueTruth,
  refreshVenueSearch,
  runCrawlRetention,
  runGameSweep,
  runPlayerStatsRefresh,
  runRetention,
  venueTruthConfigOf,
  s3Storage,
  storageRetentionArchive,
  type ConfigReader,
  type ContentStore,
  type CrawlRetentionConfig,
  type Database,
  type RetentionArchive,
  type RetentionConfig,
  type Storage,
  type VenueActor,
} from '@scm/core'
import type { WorkerEnv } from './env'
import type { MatchSweeper } from './match-sweeper'
import type { JobContext, JobHandler } from './scheduler'

/*
 * The scheduler's handlers for the jobs that are plain core calls (ADR 0031). The
 * notification and verification handlers live with their runtimes (notify.ts,
 * verification.ts). Every handler returns counters only.
 */

export const RECOMPUTE_ACTOR: VenueActor = { kind: 'service', id: 'venue-truth-recompute' }
export const REFRESH_ACTOR: VenueActor = { kind: 'service', id: 'discovery-refresh' }

export type CoreJobDeps = {
  db: Database
  sweeper: MatchSweeper
  retention: RetentionConfig
  archive: RetentionArchive | null
  /** Fixed, or read at each run (the config store with env on top, ADR 0044). */
  crawlRetention: CrawlRetentionConfig | (() => Promise<CrawlRetentionConfig>)
  /** Tunables from the config store; without it the code's defaults. */
  config?: ConfigReader
  /** Where raw crawl documents live; null keeps unreferenced bytes (marks stay). */
  blobs: ContentStore | null
  /** The web app's uploads; null leaves pictures that must go on their list (the web app deletes). */
  uploads?: Storage | null
  /** Queues one run of another job (the recompute queues a discovery refresh). */
  kick: (job: JobName) => Promise<unknown>
}

export function coreJobHandlers(
  deps: CoreJobDeps,
): Record<
  | 'venue_truth_recompute'
  | 'discovery_refresh'
  | 'match_sweep'
  | 'retention'
  | 'rate_limit_cleanup'
  | 'crawl_retention'
  | 'player_stats_refresh'
  | 'game_sweep',
  JobHandler
> {
  return {
    async venue_truth_recompute({ now }: JobContext) {
      const config = deps.config
        ? venueTruthConfigOf(
            await deps.config.get('venue_truth'),
            await deps.config.get('venue_closure'),
          )
        : undefined
      // Closure hints first (ADR 0040): the recompute then sees each venue's current flag.
      const c = await evaluateVenueClosures(deps.db, RECOMPUTE_ACTOR, { now: now(), config })
      const r = await recomputeVenueTruth(deps.db, RECOMPUTE_ACTOR, { now: now(), config })
      // Decayed facts change the search rows: refresh them now rather than in 15 minutes.
      if (r.venues > 0) await deps.kick('discovery_refresh')
      return {
        venues: r.venues,
        facts: r.facts,
        statusChanges: r.statusChanges.length + c.statusChanges.length,
        closuresJudged: c.evaluated,
        closuresFlagged: c.flagged,
        closuresCleared: c.cleared,
      }
    },
    async discovery_refresh() {
      const config = deps.config ? await deps.config.get('discovery') : undefined
      return refreshVenueSearch(deps.db, REFRESH_ACTOR, { config })
    },
    async match_sweep() {
      return deps.sweeper.scan()
    },
    async retention({ now }: JobContext) {
      return runRetention(deps.db, { now: now(), config: deps.retention, archive: deps.archive })
    },
    async rate_limit_cleanup({ now }: JobContext) {
      return cleanupRateLimitBuckets(deps.db, { now: now() })
    },
    async crawl_retention({ now }: JobContext) {
      return runCrawlRetention(deps.db, {
        now: now(),
        config:
          typeof deps.crawlRetention === 'function'
            ? await deps.crawlRetention()
            : deps.crawlRetention,
        blobs: deps.blobs,
      })
    },
    // Player card (ADR 0039): due roster auto-confirmations, the stats queue, percentiles.
    // Rules come from the config store at each run (ADR 0044).
    async player_stats_refresh({ now }: JobContext) {
      const rules = deps.config ? await deps.config.get('player_card') : undefined
      const r = await runPlayerStatsRefresh(deps.db, now(), rules ? { rules } : {})
      const p = deps.uploads
        ? await purgeCardPhotos(deps.db, deps.uploads, now())
        : { deleted: 0, failed: 0 }
      return {
        ...r,
        attributes: r.attributes ?? 0,
        photosDeleted: p.deleted,
        photosFailed: p.failed,
      }
    },
    // Games individual players join (ADR 0053): lapsed move-up offers pass the place on,
    // payment reminders, finished games marked played. Idempotent on the rows it changes.
    async game_sweep({ now }: JobContext) {
      return runGameSweep(deps.db, { now: now() })
    },
  }
}

/** Raised at start when an archive is asked for without what it needs. */
export class ArchiveConfigError extends Error {
  constructor(readonly code: 'retention_archive_not_configured') {
    super(code)
    this.name = 'ArchiveConfigError'
  }
}

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url))

/** The retention archive from env: none, a directory, or a private R2 bucket. */
export function retentionArchiveFromEnv(env: WorkerEnv): RetentionArchive | null {
  if (env.RETENTION_ARCHIVE === 'off') return null
  if (env.RETENTION_ARCHIVE === 'disk') {
    return storageRetentionArchive(
      localStorage(env.RETENTION_ARCHIVE_DIR ?? `${REPO_ROOT}.data/retention`),
    )
  }
  const { CRAWL_R2_ENDPOINT, CRAWL_R2_ACCESS_KEY_ID, CRAWL_R2_SECRET_ACCESS_KEY } = env
  const bucket = env.RETENTION_R2_BUCKET
  if (!CRAWL_R2_ENDPOINT || !CRAWL_R2_ACCESS_KEY_ID || !CRAWL_R2_SECRET_ACCESS_KEY || !bucket) {
    throw new ArchiveConfigError('retention_archive_not_configured')
  }
  return storageRetentionArchive(
    s3Storage({
      endpoint: CRAWL_R2_ENDPOINT,
      bucket,
      accessKeyId: CRAWL_R2_ACCESS_KEY_ID,
      secretAccessKey: CRAWL_R2_SECRET_ACCESS_KEY,
      // Never served: the archive holds personal data until it is deleted.
      publicBaseUrl: CRAWL_R2_ENDPOINT,
    }),
  )
}
