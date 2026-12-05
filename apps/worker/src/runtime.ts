import { fileURLToPath } from 'node:url'
import { PgBoss, fromPglite } from 'pg-boss'
import type { JobName } from '@scm/contract'
import {
  channelsFromEnv,
  createDatabase,
  effectiveJobs,
  localStorage,
  messengerFromEnv,
  s3Storage,
  type ChannelRegistry,
  type Database,
  type RetentionArchive,
  type VenueMessenger,
} from '@scm/core'
import { migratePglite } from '@scm/core/migrate'
import { openPglite } from '@scm/core/pglite'
import {
  anthropicConversationReader,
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
  type BrowserDriver,
  type FetchLike,
  type IngestSink,
  type PipelineLimits,
} from '@scm/crawler'
import { jobSwitches, retentionConfig, type WorkerEnv } from './env'
import { agentReader, startInquiryAgent } from './inquiry-agent'
import { coreJobHandlers, retentionArchiveFromEnv } from './jobs'
import { startMatchItems } from './match-sweeper'
import { notifyHandlers, startNotifications } from './notify'
import { bossEnqueuer, createQueues, registerWorkers } from './queue'
import { createScheduler } from './scheduler'
import { socialCrawl, socialRetentionHandler } from './social'
import { pgCrawlStore, pgHostLimiter, storageBlobStore } from './store'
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
  /** Snapshot store; default from env (R2 or disk), in memory for dry runs. */
  blobs?: BlobStore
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

  const blobs = opts.blobs ?? snapshotStore(env)
  const sink = env.INGEST_URL
    ? httpIngestSink({
        baseUrl: env.INGEST_URL,
        token: env.INTERNAL_SERVICE_TOKEN,
        fetch: opts.ingestFetch,
      })
    : notConfiguredSink
  const pipeline = createPipeline({
    store,
    blobs,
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
    sink,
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
  // Handlers may queue other jobs; they only run after start(), when the scheduler exists.
  const kick = (job: JobName) => scheduler.kick(job)
  const scheduler = createScheduler({
    db,
    boss,
    jobs: effectiveJobs(jobSwitches(env)),
    handlers: {
      ...coreJobHandlers({
        db,
        sweeper,
        retention: retentionConfig(env),
        archive: opts.archive === undefined ? retentionArchiveFromEnv(env) : opts.archive,
        kick,
      }),
      verification_tick: verificationHandler({
        db,
        messenger,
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
      social_retention: socialRetentionHandler({
        db,
        blobs,
        retentionDays: env.SOCIAL_SNAPSHOT_RETENTION_DAYS,
      }),
    },
    holder: opts.holder,
    now: opts.now,
    log,
  })
  await scheduler.start({ schedule: opts.schedules ?? false, ...polling })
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
    pipeline,
    scheduler,
    areas,
    dryRunSink: dry,
    agent,
    social,
    async stop() {
      await agent?.stop()
      await social?.stop()
      notify?.stop()
      await boss.stop({ graceful: true, timeout: 10_000 })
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

/** For dry runs: no disk writes for snapshots. */
export { memoryBlobStore }
