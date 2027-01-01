import { PgBoss, fromPglite } from 'pg-boss'
import type { JobName } from '@scm/contract'
import {
  assertDatabaseReady,
  assertSessionConnection,
  channelsFromEnv,
  classifyDatabaseUrl,
  connectPostgres,
  contentStoreFor,
  createConfigReader,
  liveVenueTruthConfig,
  DEFAULT_CRAWL_POLITENESS,
  DEFAULT_SCHEDULER_CONFIG,
  databaseRunner,
  describeConnection,
  effectiveJobs,
  memoryContentStore,
  messengerFromEnv,
  openSingleConnection,
  pgContentStore,
  revalidatorFromEnv,
  reportServiceEnv,
  sharedStorageFromEnv,
  type ChannelRegistry,
  type ContentStore,
  type Database,
  type RetentionArchive,
  type VenueMessenger,
} from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { openPglite } from '@scm/core/pglite'
import {
  anthropicConversationReader,
  createHttp,
  createPipeline,
  CrawlError,
  CRAWLER_AGENT,
  DEFAULT_HOST_INTERVALS_MS,
  DEFAULT_LIMITS,
  dryRunSink,
  httpIngestSink,
  loadAreas,
  loadRegistryConfig,
  rulesExtractor,
  SEARCH_KEYWORDS,
  userAgent,
  type BrowserDriver,
  type FetchLike,
  type IngestSink,
  type PipelineLimits,
} from '@scm/crawler'
import { crawlBlobChoice, jobSwitches, retentionConfig, type WorkerEnv } from './env'
import { datasetsConfig, osmExtractRefreshHandler, overtureRefreshHandler } from './datasets'
import { agentReader, startInquiryAgent } from './inquiry-agent'
import { coverageClassifier, coverageRefreshHandler } from './coverage'
import { areaOutlinesHandler, extractDir } from './areas'
import { seoClassifierLoader, seoPagesRefreshHandler, seoRevalidateHandler } from './seo'
import {
  crawlVerificationHandlers,
  crawlVerificationLive,
  judgeModel,
  judgePacing,
  llmProviderFromEnv,
} from './crawl-verification'
import { externalGamesHandler } from './external-games'
import { exaMeter, extractorFromEnv } from './extraction'
import { geocodeHandlers, geocoderFromEnv } from './geocode'
import { coreJobHandlers, retentionArchiveFromEnv } from './jobs'
import {
  cronChanges,
  crawlRetentionLive,
  liveConfig,
  politeSourceWiring,
  runRequestsHandler,
  syncAreas,
} from './ops-portal'
import { startMatchItems } from './match-sweeper'
import { notifyHandlers, startNotifications } from './notify'
import { bossEnqueuer, createQueues, registerWorkers } from './queue'
import { createScheduler } from './scheduler'
import { wireRegistry } from './registry'
import { socialCrawl, socialRetentionHandler } from './social'
import {
  pgCellStore,
  pgChangeTracker,
  pgCrawlStore,
  pgFrontier,
  pgHostLimiter,
  pgSourceRegistry,
} from './store'
import { replyInterpreter, verificationHandler } from './verification'
import { loadZaloCredentials, type ZaloCredentials } from './zalo/credentials'
import type { ZcaSession } from './zalo/transport'

export type RuntimeOptions = {
  /** Outbound fetch for sources (tests replay fixtures through it). */
  fetch?: FetchLike
  /** Fetch for the ingest endpoint. */
  ingestFetch?: FetchLike
  /** Fetch for the Anthropic API. */
  anthropicFetch?: typeof fetch
  /** Raw crawl documents; default from env (CRAWL_BLOB_STORE), in memory for dry runs. */
  blobs?: ContentStore
  limits?: Partial<PipelineLimits>
  /** Install the scheduler's cron entries (long-running worker only). */
  schedules?: boolean
  pollingIntervalSeconds?: number
  /** Outbound venue messages; default from env (Zalo ZNS, or none). */
  messenger?: VenueMessenger
  /** Notification channels; default from env (fakes in tests). */
  channels?: ChannelRegistry
  /** Retention archive; default from env (RETENTION_ARCHIVE). */
  archive?: RetentionArchive | null
  /**
   * Registry rows switched on for this process only, whatever the database says: a dry run may
   * try a dataset source that is still off (overture).
   */
  enableSources?: readonly string[]
  /** Opens the personal Zalo session (tests pass a recorded fake; default zca-js). */
  connectZalo?: (creds: ZaloCredentials) => Promise<ZcaSession>
  /** Typing pauses of the inquiry agent (tests pass a no-op). */
  sleep?: (ms: number) => Promise<void>
  /** Clock for the notification jobs and the inquiry agent (tests). */
  now?: () => Date
  /** Browser for the social tick (tests pass a fake; default Playwright). */
  browser?: BrowserDriver
  /** Random source of the social pacing (tests). */
  random?: () => number
  /** Lease holder name (tests run two schedulers in one process). */
  holder?: string
  /** The raw environment, to tell which variables are set (env wins over the config store). */
  rawEnv?: Record<string, string | undefined>
  /** Config store reader TTL (tests); default 30 s. */
  configTtlMs?: number
  log?: (event: Record<string, unknown>) => void
}

/** Raised as a job's outcome when a real run has nowhere to send candidates. */
const notConfiguredSink: IngestSink = {
  async ingest() {
    throw new CrawlError('ingest_not_configured', false)
  },
}

/** The content store for raw crawl documents (ADR 0034), from CRAWL_BLOB_STORE. */
export function crawlContentStore(env: WorkerEnv, db: Database): ContentStore {
  const choice = crawlBlobChoice(env)
  return choice.kind === 'postgres' ? pgContentStore(db) : contentStoreFor(choice)
}

/**
 * Opens the database and checks it before anything writes (ADR 0034): the worker needs a
 * session connection (pg-boss, long jobs), its roles, reachable extensions and current
 * migrations. DB_STARTUP_CHECK=false skips the checks (never the session rule).
 */
export async function openDatabase(
  env: WorkerEnv,
  log: (event: Record<string, unknown>) => void,
): Promise<{ db: Database; boss: PgBoss; close: () => Promise<void> }> {
  const url = env.DATABASE_URL
  const info = classifyDatabaseUrl(url, env.DATABASE_POOL_MODE)
  assertSessionConnection(info, 'worker')
  log({ event: 'database', ...describeConnection(info) })
  if (url.startsWith('pglite://')) {
    // One embedded database for app tables and the queue, on PGlite's single connection.
    const { db, client } = await openPglite(url)
    await migratePglite(db)
    if (env.DB_STARTUP_CHECK)
      await assertDatabaseReady(databaseRunner(db), { services: ['worker'] })
    // The embedded database holds no sockets; callers may still read it after stop().
    return {
      db,
      boss: new PgBoss({ db: fromPglite(client), backend: 'pglite' }),
      close: async () => {},
    }
  }
  const { db, end } = connectPostgres(url, { max: 5, poolMode: env.DATABASE_POOL_MODE })
  if (env.DB_STARTUP_CHECK) {
    const single = openSingleConnection(url)
    try {
      await assertDatabaseReady(databaseRunner(db), { services: ['worker'], probe: single.run })
    } finally {
      await single.end()
    }
  }
  return { db, boss: new PgBoss({ connectionString: url, max: 5 }), close: end }
}

/**
 * Wires the crawl pipeline to Postgres (run log, snapshots metadata, job keys,
 * host slots), pg-boss (jobs), snapshot storage, sources, the extractor and
 * the ingest sink, and registers the queue workers.
 */
export async function createRuntime(env: WorkerEnv, opts: RuntimeOptions = {}) {
  const log = opts.log ?? (() => {})
  const { db, boss, close } = await openDatabase(env, log)
  boss.on('error', (e: Error) => log({ event: 'queue_error', name: e.name }))
  await boss.start()
  await createQueues(boss)

  const store = pgCrawlStore(db)
  const blobs = opts.blobs ?? crawlContentStore(env, db)
  const limiter = pgHostLimiter(db)
  const areas = loadAreas()
  const rawEnv = opts.rawEnv ?? process.env
  // The ops portal (ADR 0044): areas for its run form, which secrets are set (never values),
  // and the config store's values, read through a short-TTL cache.
  await syncAreas(db, areas)
  await reportServiceEnv(db, 'worker', rawEnv).catch((e: unknown) =>
    log({ event: 'env_report_failed', name: e instanceof Error ? e.name : 'error' }),
  )
  const config = createConfigReader(db, {
    ttlMs: opts.configTtlMs,
    onProblem: (module, problem) => log({ event: 'config_problem', module, problem }),
  })
  const politeness = liveConfig(config, 'crawl_politeness', DEFAULT_CRAWL_POLITENESS)
  await politeness.refresh()
  // config/sources.json is copied into crawl_sources; the rows (with an operator's switches)
  // decide which adapters exist, how fast they go and where discovered URLs are fetched.
  const registryConfig = loadRegistryConfig()
  const registry = pgSourceRegistry(db)
  await registry.sync(registryConfig.sources)
  const rows = (await registry.list()).map((r) =>
    opts.enableSources?.includes(r.id) ? { ...r, enabled: true } : r,
  )
  const fetchFn: FetchLike = opts.fetch ?? ((url, init) => fetch(url, init))
  const dry = dryRunSink()
  const limits: PipelineLimits = {
    ...DEFAULT_LIMITS,
    maxPagesPerRun: env.CRAWL_MAX_PAGES_PER_RUN,
    maxLlmTokensPerRun: env.CRAWL_MAX_LLM_TOKENS_PER_RUN,
    runDeadlineMinutes: env.CRAWL_RUN_DEADLINE_MINUTES,
    ...opts.limits,
  }

  const llm = extractorFromEnv(env, { fetch: opts.anthropicFetch })
  const extractor = llm ?? rulesExtractor()

  const sink = env.INGEST_URL
    ? httpIngestSink({
        baseUrl: env.INGEST_URL,
        token: env.INTERNAL_SERVICE_TOKEN,
        fetch: opts.ingestFetch,
      })
    : notConfiguredSink
  const ua = userAgent(env.CRAWLER_CONTACT_URL)
  // SEO placement (ADR 0047): ward outlines from the cached extract, loaded on first use.
  const seoClassifier = seoClassifierLoader({
    areas,
    cacheDir: env.CRAWL_CACHE_DIR ?? null,
    log,
  })
  // Dataset sources (ADR 0038): one config, shared by their adapters and the weekly job.
  const datasets = datasetsConfig({
    env,
    db,
    fetch: fetchFn,
    userAgent: ua,
    areas,
    blockedHosts: registryConfig.blockedHosts,
  })
  const wiring = wireRegistry(
    rows,
    {
      googlePlacesApiKey: env.GOOGLE_PLACES_API_KEY,
      overpassUrl: env.OVERPASS_URL,
      webPage: {
        respectRobots: env.CRAWLER_RESPECT_ROBOTS,
        robotsAgent: CRAWLER_AGENT,
        maxImagesPerPage: limits.maxImagesForLlm,
        maxImageBytes: 3 * 1024 * 1024,
      },
      env: { SEARXNG_URL: env.SEARXNG_URL },
      datasets,
      exa: { apiKey: env.EXA_API_KEY, meter: exaMeter(db, store, env, opts.now) },
    },
    registryConfig,
  )
  const hostIntervalsMs = wiring.hostIntervalsMs
  if (env.OVERPASS_URL) {
    hostIntervalsMs[new URL(env.OVERPASS_URL).hostname] =
      DEFAULT_HOST_INTERVALS_MS['overpass-api.de']!
  }
  const baseHostInterval = (host: string) =>
    hostIntervalsMs[host] ?? hostIntervalsMs[`www.${host}`] ?? hostIntervalsMs.default!
  const polite = politeSourceWiring(() => politeness.current(), wiring)
  const hostInterval = (host: string) => polite.hostInterval(host, baseHostInterval)

  const pipeline = createPipeline({
    store,
    blobs,
    enqueuer: bossEnqueuer(boss),
    sources: wiring.sources,
    cells: pgCellStore(db),
    frontier: pgFrontier(db),
    route: wiring.route,
    recrawlDays: polite.recrawlDays,
    recrawlBounds: wiring.recrawlBounds,
    changes: pgChangeTracker(db),
    sourceIntervalMs: polite.sourceIntervalMs,
    hostIntervalMs: hostInterval,
    extractor,
    sink,
    dryRunSink: dry,
    areas,
    keywords: SEARCH_KEYWORDS,
    httpFor: (runId) =>
      createHttp(
        {
          fetch: fetchFn,
          limiter,
          userAgent: ua,
          hostIntervalsMs: { ...hostIntervalsMs, ...politeness.current().hostIntervalsMs },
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
  // Venues are contacted only with VENUE_INQUIRIES=true (ADR 0045); otherwise the tick never
  // reaches the messenger, and the messenger is the unconfigured one besides.
  const messenger =
    opts.messenger ??
    messengerFromEnv(
      env.VENUE_INQUIRIES
        ? {
            ZALO_ZNS_ACCESS_TOKEN: env.ZALO_ZNS_ACCESS_TOKEN,
            ZALO_ZNS_TEMPLATES: env.ZALO_ZNS_TEMPLATES,
          }
        : {},
    ).messenger
  const polling = { pollingIntervalSeconds: opts.pollingIntervalSeconds }
  const sweeper = await startMatchItems(boss, db, { now: opts.now, log, ...polling })
  const fromEnv = env.NOTIFICATIONS ? channelsFromEnv(env) : null
  // The agent's listener runs from here; its tick is the scheduler's inquiry_agent_tick job.
  const agent = env.INQUIRY_AGENT ? await startAgent(env, db, opts, log) : null
  // The social browser runs on the one worker with SOCIAL_CRAWL; retention runs everywhere.
  const social = env.SOCIAL_CRAWL
    ? socialCrawl({
        db,
        env,
        store,
        blobs,
        limiter,
        sink,
        areas,
        llm,
        driver: opts.browser,
        now: opts.now,
        random: opts.random,
        sleep: opts.sleep,
        log,
      })
    : null
  // Geocoder for venue_geocode (ADR 0037): null unless GEOCODER is set.
  const geocoder = geocoderFromEnv(env, { fetch: fetchFn, limiter })
  // Handlers may queue other jobs; they only run after start(), when the scheduler exists.
  const kick = (job: JobName) => scheduler.kick(job)
  const switches = jobSwitches(env)
  const scheduler = createScheduler({
    db,
    boss,
    jobs: effectiveJobs(switches),
    handlers: {
      ...coreJobHandlers({
        db,
        sweeper,
        retention: retentionConfig(env),
        archive: opts.archive === undefined ? retentionArchiveFromEnv(env) : opts.archive,
        crawlRetention: crawlRetentionLive(config, env, rawEnv),
        config,
        blobs,
        uploads: sharedStorageFromEnv(rawEnv),
        kick,
      }),
      crawl_run_requests: runRequestsHandler({ db, pipeline }),
      verification_tick: verificationHandler({
        db,
        messenger,
        inquiries: env.VENUE_INQUIRIES,
        interpreter: replyInterpreter(llm),
      }),
      ...(fromEnv
        ? notifyHandlers(db, boss, {
            channels: opts.channels ?? fromEnv.channels,
            smsCaps: fromEnv.smsCaps,
            kick,
          })
        : {}),
      ...(agent ? { inquiry_agent_tick: agent.job } : {}),
      ...(social ? { social_crawl_tick: social.job } : {}),
      seo_pages_refresh: seoPagesRefreshHandler({ db, classifier: seoClassifier }),
      area_outlines_refresh: areaOutlinesHandler({
        db,
        extractDir: extractDir(rows, datasets.cacheDir),
        areas,
      }),
      seo_revalidate: seoRevalidateHandler({
        db,
        revalidator: revalidatorFromEnv({
          SEO_REVALIDATE_URL: env.SEO_REVALIDATE_URL,
          SEO_REVALIDATE_SECRET: env.SEO_REVALIDATE_SECRET,
        }),
      }),
      // Crawl-only verification (ADR 0045): the judge is not_configured without a key.
      ...crawlVerificationHandlers({
        db,
        blobs,
        model: judgeModel(llmProviderFromEnv(env, { fetch: opts.anthropicFetch })),
        config: crawlVerificationLive(config, env, rawEnv),
        pacing: judgePacing(env),
        venueTruth: () => liveVenueTruthConfig(config),
      }),
      crawl_coverage_refresh: coverageRefreshHandler({
        db,
        classifier: coverageClassifier(wiring.directoryHosts, areas),
      }),
      ...geocodeHandlers({
        db,
        geocoder,
        maxRequestsPerTick: env.GEOCODE_MAX_REQUESTS_PER_TICK,
        maxAutoMerges: env.VENUE_DEDUPE_MAX_AUTO_MERGES,
        kick,
        config,
      }),
      ...(datasets.cacheDir
        ? {
            osm_extract_refresh: osmExtractRefreshHandler({
              rows,
              datasets,
              areas,
              pipeline,
            }),
            overture_refresh: overtureRefreshHandler({ rows, datasets, areas, pipeline }),
          }
        : {}),
      external_games_refresh: externalGamesHandler({
        db,
        fetch: fetchFn,
        userAgent: ua,
        areas,
        sleep: opts.sleep,
      }),
      social_retention: socialRetentionHandler({
        db,
        retentionDays: env.SOCIAL_SNAPSHOT_RETENTION_DAYS,
      }),
    },
    holder: opts.holder,
    now: opts.now,
    log,
  })
  // Crons from the config store first (env-set crons win), then again every minute.
  const applyStoredCrons = async () => {
    const stored = (await config.get('scheduler')).crons ?? DEFAULT_SCHEDULER_CONFIG.crons
    await scheduler.applyCrons(cronChanges(stored, switches.crons, scheduler.jobs))
  }
  await applyStoredCrons().catch((e: unknown) =>
    log({ event: 'scheduler_crons_failed', name: e instanceof Error ? e.name : 'error' }),
  )
  await scheduler.start({ schedule: opts.schedules ?? false, ...polling })
  const cronWatch = setInterval(() => {
    applyStoredCrons().catch((e: unknown) =>
      log({ event: 'scheduler_crons_failed', name: e instanceof Error ? e.name : 'error' }),
    )
  }, 60_000)
  cronWatch.unref()
  const notify = fromEnv
    ? await startNotifications(db, boss, {
        kick,
        tickSeconds: env.NOTIFY_TICK_SECONDS,
        now: opts.now,
        log,
        ...polling,
      })
    : null

  return {
    db,
    boss,
    store,
    /** Raw crawl documents by sha256 (ADR 0034). */
    blobs,
    pipeline,
    scheduler,
    areas,
    registry,
    sources: rows,
    /** Dataset sources' cache and clients (ADR 0038). */
    datasets,
    /** Adapters by registry id (the CLI's plans). */
    adapters: wiring.sources,
    /** Province and source labels for the coverage projection (ADR 0036). */
    coverageClassifier: coverageClassifier(wiring.directoryHosts, areas),
    /** The SEO placement classifier, with the extract's ward outlines when cached (ADR 0047). */
    seoClassifier,
    dryRunSink: dry,
    /** The configured geocoder, null when GEOCODER is off. */
    geocoder,
    agent,
    social,
    /** The config store reader (ADR 0044). */
    config,
    async stop() {
      clearInterval(cronWatch)
      await agent?.stop()
      await social?.stop()
      notify?.stop()
      await boss.stop({ graceful: true, timeout: 10_000 })
      // The app pool: left open, it kept a finished `crawl` CLI run alive on Postgres.
      await close()
    },
  }
}
export type Runtime = Awaited<ReturnType<typeof createRuntime>>

/**
 * The inquiry agent (ADR 0032), when INQUIRY_AGENT is on: needs Zalo credentials; a missing
 * or refused session leaves it off with a code (the rest of the worker runs on).
 */
async function startAgent(
  env: WorkerEnv,
  db: Database,
  opts: RuntimeOptions,
  log: (event: Record<string, unknown>) => void,
) {
  let creds: ZaloCredentials | null
  try {
    creds = loadZaloCredentials(env)
  } catch (e) {
    log({ event: 'inquiry_agent_off', code: (e as { code?: string }).code ?? 'unknown' })
    return null
  }
  if (!creds) {
    log({ event: 'inquiry_agent_off', code: 'zalo_credentials_missing' })
    return null
  }
  let session: ZcaSession
  try {
    const connect =
      opts.connectZalo ?? (async (c: ZaloCredentials) => (await import('./zalo/zca')).connectZca(c))
    session = await connect(creds)
  } catch (e) {
    log({ event: 'inquiry_agent_off', code: 'zalo_login_failed', name: (e as Error).name })
    return null
  }
  const llm = env.ANTHROPIC_API_KEY
    ? anthropicConversationReader({
        apiKey: env.ANTHROPIC_API_KEY,
        model: env.ANTHROPIC_MODEL,
        fetch: opts.anthropicFetch,
      })
    : null
  log({ event: 'inquiry_agent_started', llmReader: Boolean(llm) })
  return startInquiryAgent({
    db,
    session,
    reader: agentReader(llm),
    killSwitch: env.INQUIRY_AGENT_KILL_SWITCH,
    now: opts.now,
    sleep: opts.sleep,
    log,
  })
}

/** For dry runs and tests: no disk writes for raw documents. */
export { memoryContentStore }
