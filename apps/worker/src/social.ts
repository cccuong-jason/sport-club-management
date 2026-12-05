import { fileURLToPath } from 'node:url'
import type { SocialPlatform } from '@scm/contract'
import {
  addSocialScrolls,
  deleteSocialSnapshots,
  getSocialSourceState,
  haltSocialSource,
  listExpiredSocialSnapshots,
  listSocialTargetVisits,
  pruneSocialUsage,
  recordSocialTargetVisit,
  socialLocalDay,
  takeSocialNavigation,
  type Database,
} from '@scm/core'
import {
  checkPacing,
  createBrowserFetcher,
  createSocialRunner,
  DEFAULT_PACING,
  facebookAdapter,
  loadSocialTargets,
  playwrightDriver,
  rulesExtractor,
  SocialConfigError,
  tiktokSourceAdapter,
  type Area,
  type BlobStore,
  type BrowserDriver,
  type BrowserFetcher,
  type CrawlStore,
  type Extractor,
  type HostLimiter,
  type IngestSink,
  type PacingConfig,
  type SocialStateStore,
  type SocialTarget,
  type SocialTickResult,
} from '@scm/crawler'
import type { WorkerEnv } from './env'
import { JobError, type JobContext, type JobHandler } from './scheduler'

/*
 * Social sources through a headless browser (ADR 0033), wired into the worker:
 *
 * - social_crawl_tick runs the social runner on the one worker with SOCIAL_CRAWL=true (the
 *   browser profile is locked to one process). A halted platform fails the job with
 *   `social_source_halted`, so /health/jobs alerts the owner; a pause or the kill switch
 *   does not.
 * - social_retention runs on every worker: social snapshots (sanitised JSON and raw HTML)
 *   older than SOCIAL_SNAPSHOT_RETENTION_DAYS are deleted, blob first, then the row.
 */

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const DAY_MS = 86_400_000

/** The crawler's social state on Postgres (role scm_crawler). */
export function pgSocialState(db: Database, now: () => Date = () => new Date()): SocialStateStore {
  return {
    state: (platform) => getSocialSourceState(db, platform),
    async halt(platform, reason, runId) {
      const r = await haltSocialSource(db, { platform, reason, runId, now: now() })
      return r.changed
    },
    async takeNavigation(platform, localDay, limit) {
      const r = await takeSocialNavigation(db, { platform, localDay, limit, now: now() })
      return r.taken
    },
    addScrolls: (platform, localDay, scrolls) =>
      addSocialScrolls(db, { platform, localDay, scrolls, now: now() }),
    visits: (platform) => listSocialTargetVisits(db, platform),
    async recordVisit(input) {
      await recordSocialTargetVisit(db, input)
    },
  }
}

/** Pacing per platform from env: the defaults with the tick and daily budgets overridden. */
export function socialPacing(env: WorkerEnv): Record<SocialPlatform, PacingConfig> {
  const perTick = env.SOCIAL_MAX_NAVIGATIONS_PER_TICK
  return {
    facebook: checkPacing({
      ...DEFAULT_PACING.facebook,
      navigationsPerTick: perTick,
      dailyNavigations: env.SOCIAL_FACEBOOK_DAILY_NAVIGATIONS,
    }),
    tiktok: checkPacing({
      ...DEFAULT_PACING.tiktok,
      navigationsPerTick: perTick,
      dailyNavigations: env.SOCIAL_TIKTOK_DAILY_NAVIGATIONS,
    }),
  }
}

/** The configured profile directory, else `.data/social-profile` in the repository. */
export function socialProfileDir(configured: string | undefined): string {
  return configured || `${REPO_ROOT}.data/social-profile`
}

export type SocialCrawlDeps = {
  db: Database
  env: WorkerEnv
  store: CrawlStore
  blobs: BlobStore
  limiter: HostLimiter
  sink: IngestSink
  areas: readonly Area[]
  /** The LLM extractor, used only when SOCIAL_LLM_EXTRACTION is on. */
  llm: Extractor | null
  /** Default Playwright on SOCIAL_BROWSER_PROFILE_DIR (tests pass a fake). */
  driver?: BrowserDriver
  /** Default from SOCIAL_TARGETS_FILE (tests pass targets). */
  targets?: readonly SocialTarget[]
  now?: () => Date
  random?: () => number
  sleep?: (ms: number) => Promise<void>
  log?: (event: Record<string, unknown>) => void
}

export type SocialCrawl = {
  job: JobHandler
  /** Closes the browser sessions. */
  stop(): Promise<void>
}

/**
 * The social tick job. A targets file that does not load fails every run with its code
 * (the owner sees it in /health/jobs) rather than silently crawling nothing.
 */
export function socialCrawl(deps: SocialCrawlDeps): SocialCrawl {
  const { env, db } = deps
  const now = deps.now ?? (() => new Date())
  const log = deps.log ?? (() => {})
  let targets: readonly SocialTarget[]
  try {
    targets = deps.targets ?? loadSocialTargets(env.SOCIAL_TARGETS_FILE, deps.areas)
  } catch (e) {
    // Anything but a config error is a bug and stops the worker at start.
    if (!(e instanceof SocialConfigError)) throw e
    const code = e.code
    log({ event: 'social_crawl_off', code })
    return {
      job: async () => {
        throw new JobError(code)
      },
      stop: async () => {},
    }
  }
  const state = pgSocialState(db, now)
  const pacing = socialPacing(env)
  const driver =
    deps.driver ??
    playwrightDriver({
      profileDir: socialProfileDir(env.SOCIAL_BROWSER_PROFILE_DIR),
      executablePath: env.SOCIAL_CHROMIUM_PATH,
    })
  // The env switch is read before every page load and at the start of every tick.
  const killSwitch = () => env.SOCIAL_KILL_SWITCH
  const fetchers: Partial<Record<SocialPlatform, BrowserFetcher>> = {}
  for (const platform of env.SOCIAL_PLATFORMS) {
    fetchers[platform] = createBrowserFetcher({
      platform,
      driver,
      state,
      limiter: deps.limiter,
      pacing: pacing[platform],
      killSwitch,
      now,
      random: deps.random,
      sleep: deps.sleep,
      log,
    })
  }
  // Post text stays on our machine unless the owner turns the LLM on for social sources.
  const extractor = env.SOCIAL_LLM_EXTRACTION && deps.llm ? deps.llm : rulesExtractor()
  const runner = createSocialRunner({
    store: deps.store,
    blobs: deps.blobs,
    state,
    sink: deps.sink,
    fetchers,
    adapters: {
      facebook: facebookAdapter({ browser: true, targets, extractor }),
      tiktok: tiktokSourceAdapter({ browser: true, targets, extractor }),
    },
    targets,
    pacing,
    killSwitch,
    now,
    log,
  })
  log({
    event: 'social_crawl_started',
    platforms: env.SOCIAL_PLATFORMS.length,
    targets: targets.length,
    llm: extractor === deps.llm ? 1 : 0,
  })

  return {
    async job({ signal }: JobContext) {
      const r: SocialTickResult = await runner.tick({ signal })
      // A halted platform alerts through the job's health; the other platform already ran.
      if (r.halted > 0) throw new JobError('social_source_halted', r)
      return r
    },
    async stop() {
      for (const f of Object.values(fetchers)) await f.close()
    },
  }
}

const RETENTION_BATCH = 200

/**
 * Deletes social snapshots older than the retention window, blob first: a blob that cannot
 * be deleted keeps its row, so the next run retries it. Usage rows older than the window go
 * too (they only feed the day's budget).
 */
export function socialRetentionHandler(deps: {
  db: Database
  blobs: BlobStore
  retentionDays: number
  /** Snapshots per batch (tests use small batches). */
  batchSize?: number
}): JobHandler {
  const batch = deps.batchSize ?? RETENTION_BATCH
  return async ({ now, signal, log }) => {
    const at = now()
    const before = new Date(at.getTime() - deps.retentionDays * DAY_MS)
    let snapshots = 0
    let blobErrors = 0
    for (;;) {
      if (signal.aborted) break
      const keys = await listExpiredSocialSnapshots(deps.db, { before, limit: batch })
      if (keys.length === 0) break
      const deleted: string[] = []
      for (const key of keys) {
        try {
          await deps.blobs.delete?.(key)
          deleted.push(key)
        } catch (e) {
          blobErrors++
          log({ event: 'social_retention_blob_error', name: (e as Error)?.name })
        }
      }
      snapshots += await deleteSocialSnapshots(deps.db, deleted)
      // A batch with failures would come back first again: stop and retry tomorrow.
      if (deleted.length < keys.length || keys.length < batch) break
    }
    const usageRows = await pruneSocialUsage(
      deps.db,
      socialLocalDay(new Date(at.getTime() - deps.retentionDays * DAY_MS)),
    )
    if (blobErrors > 0) {
      throw new JobError('social_retention_incomplete', { snapshots, blobErrors, usageRows })
    }
    return { snapshots, usageRows }
  }
}
