import { fileURLToPath } from 'node:url'
import { PgBoss, fromPglite } from 'pg-boss'
import {
  channelsFromEnv,
  createDatabase,
  localStorage,
  messengerFromEnv,
  s3Storage,
  type ChannelRegistry,
  type Database,
  type VenueMessenger,
} from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { openPglite } from '@scm/core/pglite'
import {
  anthropicExtractor,
  buildSources,
  createHttp,
  createPipeline,
  CrawlError,
  CRAWLER_AGENT,
  DEFAULT_HOST_INTERVALS_MS,
  DEFAULT_LIMITS,
  dryRunSink,
  httpIngestSink,
  loadAreas,
  memoryBlobStore,
  rulesExtractor,
  SEARCH_KEYWORDS,
  userAgent,
  type BlobStore,
  type FetchLike,
  type IngestSink,
  type PipelineLimits,
} from '@scm/crawler'
import type { WorkerEnv } from './env'
import { startNotifications } from './notify'
import { bossEnqueuer, createQueues, registerWorkers } from './queue'
import { pgCrawlStore, pgHostLimiter, storageBlobStore } from './store'
import { registerVerification, replyInterpreter } from './verification'

export type RuntimeOptions = {
  /** Outbound fetch for sources (tests replay fixtures through it). */
  fetch?: FetchLike
  /** Fetch for the ingest endpoint. */
  ingestFetch?: FetchLike
  /** Fetch for the Anthropic API. */
  anthropicFetch?: typeof fetch
  /** Snapshot store; default from env (R2 or disk), in memory for dry runs. */
  blobs?: BlobStore
  limits?: Partial<PipelineLimits>
  /** Cron schedules (long-running worker only). */
  schedules?: boolean
  pollingIntervalSeconds?: number
  /** Outbound venue messages; default from env (Zalo ZNS, or none). */
  messenger?: VenueMessenger
  /** Notification channels; default from env (fakes in tests). */
  channels?: ChannelRegistry
  /** Clock for the notification jobs (tests). */
  now?: () => Date
  log?: (event: Record<string, unknown>) => void
}

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url))

/** Raised as a job's outcome when a real run has nowhere to send candidates. */
const notConfiguredSink: IngestSink = {
  async ingest() {
    throw new CrawlError('ingest_not_configured', false)
  },
}

function snapshotStore(env: WorkerEnv): BlobStore {
  const { CRAWL_R2_ENDPOINT, CRAWL_R2_BUCKET, CRAWL_R2_ACCESS_KEY_ID, CRAWL_R2_SECRET_ACCESS_KEY } =
    env
  if (
    CRAWL_R2_ENDPOINT &&
    CRAWL_R2_BUCKET &&
    CRAWL_R2_ACCESS_KEY_ID &&
    CRAWL_R2_SECRET_ACCESS_KEY
  ) {
    // A private bucket: snapshots are evidence, never served to users.
    return storageBlobStore(
      s3Storage({
        endpoint: CRAWL_R2_ENDPOINT,
        bucket: CRAWL_R2_BUCKET,
        accessKeyId: CRAWL_R2_ACCESS_KEY_ID,
        secretAccessKey: CRAWL_R2_SECRET_ACCESS_KEY,
        publicBaseUrl: CRAWL_R2_ENDPOINT,
      }),
    )
  }
  return storageBlobStore(localStorage(env.CRAWL_STORAGE_DIR ?? `${REPO_ROOT}.data/crawl`))
}

async function openDatabase(url: string): Promise<{ db: Database; boss: PgBoss }> {
  if (url.startsWith('pglite://')) {
    // One embedded database for app tables and the queue, on PGlite's single connection.
    const { db, client } = await openPglite(url)
    await migratePglite(db)
    return { db, boss: new PgBoss({ db: fromPglite(client), backend: 'pglite' }) }
  }
  return {
    db: createDatabase(url, { max: 5 }),
    boss: new PgBoss({ connectionString: url, max: 5 }),
  }
}

/**
 * Wires the crawl pipeline to Postgres (run log, snapshots metadata, job keys,
 * host slots), pg-boss (jobs), snapshot storage, sources, the extractor and
 * the ingest sink, and registers the queue workers.
 */
export async function createRuntime(env: WorkerEnv, opts: RuntimeOptions = {}) {
  const log = opts.log ?? (() => {})
  const { db, boss } = await openDatabase(env.DATABASE_URL)
  boss.on('error', (e: Error) => log({ event: 'queue_error', name: e.name }))
  await boss.start()
  await createQueues(boss)

  const store = pgCrawlStore(db)
  const limiter = pgHostLimiter(db)
  const areas = loadAreas()
  const hostIntervalsMs = { ...DEFAULT_HOST_INTERVALS_MS }
  if (env.OVERPASS_URL) {
    hostIntervalsMs[new URL(env.OVERPASS_URL).hostname] =
      DEFAULT_HOST_INTERVALS_MS['overpass-api.de']!
  }
  const fetchFn: FetchLike = opts.fetch ?? ((url, init) => fetch(url, init))
  const dry = dryRunSink()
  const limits: PipelineLimits = {
    ...DEFAULT_LIMITS,
    maxPagesPerRun: env.CRAWL_MAX_PAGES_PER_RUN,
    maxLlmTokensPerRun: env.CRAWL_MAX_LLM_TOKENS_PER_RUN,
    runDeadlineMinutes: env.CRAWL_RUN_DEADLINE_MINUTES,
    ...opts.limits,
  }

  const llm = env.ANTHROPIC_API_KEY
    ? anthropicExtractor({
        apiKey: env.ANTHROPIC_API_KEY,
        model: env.ANTHROPIC_MODEL,
        fetch: opts.anthropicFetch,
      })
    : null
  const extractor = llm ?? rulesExtractor()

  const pipeline = createPipeline({
    store,
    blobs: opts.blobs ?? snapshotStore(env),
    enqueuer: bossEnqueuer(boss),
    sources: buildSources({
      googlePlacesApiKey: env.GOOGLE_PLACES_API_KEY,
      overpassUrl: env.OVERPASS_URL,
      webPage: {
        respectRobots: env.CRAWLER_RESPECT_ROBOTS,
        robotsAgent: CRAWLER_AGENT,
        maxImagesPerPage: limits.maxImagesForLlm,
        maxImageBytes: 3 * 1024 * 1024,
      },
    }),
    extractor,
    sink: env.INGEST_URL
      ? httpIngestSink({
          baseUrl: env.INGEST_URL,
          token: env.INTERNAL_SERVICE_TOKEN,
          fetch: opts.ingestFetch,
        })
      : notConfiguredSink,
    dryRunSink: dry,
    areas,
    keywords: SEARCH_KEYWORDS,
    httpFor: (runId) =>
      createHttp(
        {
          fetch: fetchFn,
          limiter,
          userAgent: userAgent(env.CRAWLER_CONTACT_URL),
          hostIntervalsMs,
          timeoutMs: 20_000,
          maxBytes: 5 * 1024 * 1024,
          maxWaitMs: 60_000,
        },
        () => store.reservePage(runId),
      ),
    limits,
    log,
  })

  await registerWorkers(boss, pipeline, { pollingIntervalSeconds: opts.pollingIntervalSeconds })
  // Replies the rules cannot read go to the LLM extractor when one is configured.
  const messenger =
    opts.messenger ??
    messengerFromEnv({
      ZALO_ZNS_ACCESS_TOKEN: env.ZALO_ZNS_ACCESS_TOKEN,
      ZALO_ZNS_TEMPLATES: env.ZALO_ZNS_TEMPLATES,
    }).messenger
  await registerVerification(
    boss,
    { db, messenger, interpreter: replyInterpreter(llm), log },
    { pollingIntervalSeconds: opts.pollingIntervalSeconds },
  )
  const fromEnv = env.NOTIFICATIONS ? channelsFromEnv(env) : null
  const notify = fromEnv
    ? await startNotifications(db, boss, {
        channels: opts.channels ?? fromEnv.channels,
        smsCaps: fromEnv.smsCaps,
        tickSeconds: env.NOTIFY_TICK_SECONDS,
        pollingIntervalSeconds: opts.pollingIntervalSeconds,
        now: opts.now,
        log,
      })
    : null

  return {
    db,
    boss,
    store,
    pipeline,
    areas,
    dryRunSink: dry,
    async stop() {
      notify?.stop()
      await boss.stop({ graceful: true, timeout: 10_000 })
    },
  }
}
export type Runtime = Awaited<ReturnType<typeof createRuntime>>

/** For dry runs: no disk writes for snapshots. */
export { memoryBlobStore }
