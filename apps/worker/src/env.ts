import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { SocialPlatform, type JobName } from '@scm/contract'
import {
  blobStoreChoice,
  BlobStoreConfigError,
  channelsFromEnv,
  DEFAULT_CRAWL_RETENTION,
  DEFAULT_RETENTION,
  describeBlobStore,
  type BlobStoreChoice,
  type CrawlRetentionConfig,
  JobConfigError,
  parseJobCrons,
  parseJobList,
  type JobSwitches,
} from '@scm/core'
import {
  DEFAULT_EXTRACTION_PROMPT,
  DEFAULT_LIMITS,
  EXTRACTION_PROMPTS,
  LLM_EFFORTS,
} from '@scm/crawler'
import { hasZaloCredentials } from './zalo/credentials'

/*
 * Worker configuration from the environment. Keys are optional: without them
 * the matching source or extractor is disabled with a code, never faked.
 * describeConfig() reports what is configured as booleans; secret values are
 * never printed or logged.
 */

const flag = (fallback: boolean) =>
  z
    .enum(['true', 'false', '1', '0', ''])
    .optional()
    .transform((v) => (v === undefined || v === '' ? fallback : v === 'true' || v === '1'))

const positiveInt = (fallback: number) =>
  z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (v === undefined || v === '') return fallback
      const n = Number(v)
      if (!Number.isInteger(n) || n <= 0) {
        ctx.addIssue({ code: 'custom', message: 'expected a positive integer' })
        return z.NEVER
      }
      return n
    })

/** A positive integer with an upper bound (budgets that must stay small). */
const boundedInt = (fallback: number, max: number) =>
  positiveInt(fallback).refine((n) => n <= max, `expected at most ${max}`)

/** A whole number that may be 0 (0 switches a retention step off). */
const wholeInt = (fallback: number) =>
  z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (v === undefined || v === '') return fallback
      const n = Number(v)
      if (!Number.isInteger(n) || n < 0 || n > 100_000) {
        ctx.addIssue({ code: 'custom', message: 'expected a whole number' })
        return z.NEVER
      }
      return n
    })

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v ? v : undefined))

const optionalUrl = z
  .union([z.literal(''), z.url({ protocol: /^https?$/ })])
  .optional()
  .transform((v) => (v ? v : undefined))

/** A core parser as a field: its error code goes into the issue, the value never does. */
const parsed = <T>(parse: (raw: string | undefined) => T) =>
  z
    .string()
    .optional()
    .transform((v, ctx) => {
      try {
        return parse(v)
      } catch (e) {
        if (!(e instanceof JobConfigError)) throw e
        ctx.addIssue({ code: 'custom', message: e.code })
        return z.NEVER
      }
    })

export const WorkerEnv = z.object({
  DATABASE_URL: z.string().regex(/^(postgres(ql)?|pglite):\/\//, 'postgres:// or pglite://'),
  /** direct | session | transaction, for poolers the URL does not reveal (ADR 0034). */
  DATABASE_POOL_MODE: z
    .enum(['direct', 'session', 'transaction', ''])
    .optional()
    .transform((v) => v || undefined),
  /** Refuse to start on missing roles, extensions or migrations (default on). */
  DB_STARTUP_CHECK: flag(true),
  ANTHROPIC_API_KEY: optionalString,
  /** Claude model of the crawl extractor and the reply reader; default claude-haiku-5-5. */
  ANTHROPIC_MODEL: optionalString,
  /**
   * Who reads crawled pages (ADR 0058): `anthropic` (default: ANTHROPIC_API_KEY,
   * ANTHROPIC_MODEL) or `openai_compatible` (LLM_BASE_URL, LLM_API_KEY, LLM_EXTRACTION_MODEL,
   * else LLM_MODEL; text only). Without its key the rules extractor reads them.
   */
  LLM_EXTRACTION_PROVIDER: z
    .enum(['anthropic', 'openai_compatible', ''])
    .optional()
    .transform((v) => v || ('anthropic' as const)),
  LLM_EXTRACTION_MODEL: optionalString,
  /** Thinking depth (Anthropic only). */
  LLM_EXTRACTION_EFFORT: z
    .enum([...LLM_EFFORTS, ''])
    .optional()
    .transform((v) => v || ('low' as const)),
  /** Output cap per page; thinking counts, so Opus needs about 12000. */
  LLM_EXTRACTION_MAX_OUTPUT_TOKENS: boundedInt(4_096, 16_000),
  CRAWL_EXTRACTION_PROMPT: z
    .enum([...EXTRACTION_PROMPTS, ''])
    .optional()
    .transform((v) => v || DEFAULT_EXTRACTION_PROMPT),
  /** Exa search (ADR 0058), paid. Without the key the `exa` source is not configured. */
  EXA_API_KEY: optionalString,
  /** Most Exa requests one run may make. */
  EXA_MAX_REQUESTS_PER_RUN: boundedInt(200, 5_000),
  /** Most Exa may cost per day (Vietnam time), in millionths of a US dollar. */
  EXA_DAILY_COST_MICROS: boundedInt(2_000_000, 100_000_000),
  /**
   * The LLM judge's provider (ADR 0045): `anthropic` (default, ANTHROPIC_API_KEY and
   * ANTHROPIC_JUDGE_MODEL, default claude-haiku-5-5) or `openai_compatible`
   * (LLM_BASE_URL, LLM_API_KEY, LLM_MODEL). Without its key the judge logs not_configured.
   */
  LLM_PROVIDER: z
    .enum(['anthropic', 'openai_compatible', ''])
    .optional()
    .transform((v) => v || 'anthropic'),
  ANTHROPIC_JUDGE_MODEL: optionalString,
  LLM_BASE_URL: optionalUrl,
  LLM_API_KEY: optionalString,
  LLM_MODEL: optionalString,
  /** `json_object` for servers without json_schema response formats. */
  LLM_JSON_MODE: z
    .enum(['json_schema', 'json_object', ''])
    .optional()
    .transform((v) => v || 'json_schema'),
  /** Hard daily stops of the judge (tokens; USD micros, 500000 = $0.50). */
  LLM_JUDGE_DAILY_TOKENS: boundedInt(400_000, 50_000_000),
  LLM_JUDGE_DAILY_COST_MICROS: boundedInt(500_000, 100_000_000),
  LLM_JUDGE_MAX_VENUES_PER_RUN: boundedInt(200, 5000),
  /** Least ms between two judge calls (0: none; 3500 for OpenRouter's free tier). */
  LLM_MIN_CALL_INTERVAL_MS: wholeInt(0),
  /** Rate-limit answers in a row before the judge waits once or stops (rate_limited). */
  LLM_MAX_CONSECUTIVE_RATE_LIMITS: boundedInt(3, 50),
  GOOGLE_PLACES_API_KEY: optionalString,
  INGEST_URL: optionalUrl,
  INTERNAL_SERVICE_TOKEN: optionalString,
  OVERPASS_URL: optionalUrl,
  /** A SearXNG instance the owner runs (keyless web search, JSON output enabled). */
  SEARXNG_URL: optionalUrl,
  CRAWLER_CONTACT_URL: optionalUrl,
  CRAWLER_RESPECT_ROBOTS: flag(true),
  CRAWL_MAX_PAGES_PER_RUN: positiveInt(DEFAULT_LIMITS.maxPagesPerRun),
  CRAWL_MAX_LLM_TOKENS_PER_RUN: positiveInt(DEFAULT_LIMITS.maxLlmTokensPerRun),
  CRAWL_RUN_DEADLINE_MINUTES: positiveInt(DEFAULT_LIMITS.runDeadlineMinutes),
  CRAWL_SCHEDULES: flag(true),
  /**
   * Where dataset sources keep their downloads and scans (ADR 0038): the OSM extract (about
   * 350 MB), Common Crawl index scans and Overture's venues. A persistent volume; unset turns osm_extract,
   * commoncrawl and overture off (`source_not_configured`), and their refresh jobs with them.
   */
  CRAWL_CACHE_DIR: optionalString,
  CRAWL_STORAGE_DIR: optionalString,
  CRAWL_R2_ENDPOINT: optionalUrl,
  CRAWL_R2_BUCKET: optionalString,
  CRAWL_R2_ACCESS_KEY_ID: optionalString,
  CRAWL_R2_SECRET_ACCESS_KEY: optionalString,
  /**
   * Raw crawl documents by sha256 (ADR 0034): fs, s3 (Supabase Storage S3, R2, MinIO) or
   * postgres (tests, tiny setups). Unset: s3 when the CRAWL_S3_* (or CRAWL_R2_*) set is
   * complete, else fs under CRAWL_STORAGE_DIR.
   */
  CRAWL_BLOB_STORE: z
    .enum(['fs', 's3', 'postgres', ''])
    .optional()
    .transform((v) => v || undefined),
  CRAWL_S3_ENDPOINT: optionalUrl,
  CRAWL_S3_BUCKET: optionalString,
  CRAWL_S3_ACCESS_KEY_ID: optionalString,
  CRAWL_S3_SECRET_ACCESS_KEY: optionalString,
  CRAWL_S3_REGION: optionalString,
  CRAWL_S3_PREFIX: optionalString,
  CRAWL_RETENTION_SNAPSHOT_DAYS: wholeInt(DEFAULT_CRAWL_RETENTION.snapshotDays),
  CRAWL_RETENTION_JOB_KEY_DAYS: wholeInt(DEFAULT_CRAWL_RETENTION.jobKeyDays),
  CRAWL_RETENTION_BLOB_GRACE_HOURS: wholeInt(DEFAULT_CRAWL_RETENTION.blobGraceHours),
  /** The match deadline sweeper (ADR 0026): on by default. */
  MATCH_SWEEPER: flag(true),
  /** Cron of the sweeper's scan (Asia/Ho_Chi_Minh), five fields. */
  MATCH_SWEEP_CRON: z
    .string()
    .optional()
    .transform((v) => (v ? v.trim() : '* * * * *'))
    .refine((v) => v.split(/\s+/).length === 5, 'expected a five-field cron'),
  // Remote venue verification (ADR 0028): the tick runs always; inquiries need ZNS.
  VERIFICATION_SCHEDULE: flag(true),
  /**
   * Contacting venues (ZNS or SMS inquiries, ADR 0028). Off by default (owner direction,
   * ADR 0045): the tick then only expires claims, times out and reads replies; it never
   * plans or sends an inquiry, whatever messenger is configured.
   */
  VENUE_INQUIRIES: flag(false),
  ZALO_ZNS_ACCESS_TOKEN: optionalString,
  ZALO_ZNS_TEMPLATES: optionalString,
  // Notifications (ADR 0029). A channel without its keys fails its deliveries
  // with channel_not_configured; in-app notifications need nothing.
  NOTIFICATIONS: flag(true),
  NOTIFY_TICK_SECONDS: positiveInt(5),
  VAPID_PUBLIC_KEY: optionalString,
  VAPID_PRIVATE_KEY: optionalString,
  VAPID_SUBJECT: optionalString,
  FCM_SERVICE_ACCOUNT_JSON: optionalString,
  // SMS (ADR 0030): critical notifications only, with daily cost guards. Zalo is not a
  // player channel; ZALO_ZNS_* above are for venue inquiries only.
  SMS_PROVIDER: z.enum(['esms', 'none', '']).optional(),
  ESMS_API_KEY: optionalString,
  ESMS_SECRET_KEY: optionalString,
  ESMS_BRANDNAME: optionalString,
  ESMS_SANDBOX: flag(false).transform((v) => (v ? 'true' : 'false')),
  SMS_CALLBACK_BASE_URL: optionalUrl,
  SMS_WEBHOOK_TOKEN: optionalString,
  SMS_PER_USER_PER_DAY: z.string().regex(/^\d*$/, 'expected a whole number').optional(),
  SMS_DAILY_BUDGET: z.string().regex(/^\d*$/, 'expected a whole number').optional(),
  POSTMARK_SERVER_TOKEN: optionalString,
  NOTIFY_EMAIL_FROM: optionalString,
  POSTMARK_MESSAGE_STREAM: optionalString,
  // The scheduler (ADR 0031): every periodic job, each with a lease and a run log.
  SCHEDULER: flag(true),
  /** Comma list of job names to switch off. */
  JOBS_DISABLED: parsed(parseJobList),
  /** `name=cron;name=cron`, five fields, Asia/Ho_Chi_Minh. */
  JOB_CRONS: parsed(parseJobCrons),
  RETENTION_EVENTS_DAYS: positiveInt(DEFAULT_RETENTION.eventsDays),
  RETENTION_ATTEMPTS_DAYS: positiveInt(DEFAULT_RETENTION.attemptsDays),
  RETENTION_DELIVERIES_DAYS: positiveInt(DEFAULT_RETENTION.deliveriesDays),
  RETENTION_JOB_RUNS_DAYS: positiveInt(DEFAULT_RETENTION.jobRunsDays),
  /** Where deleted rows are archived first: off (default), disk or r2. */
  RETENTION_ARCHIVE: z
    .enum(['off', 'disk', 'r2', ''])
    .optional()
    .transform((v) => v || 'off'),
  RETENTION_ARCHIVE_DIR: optionalString,
  /** Private bucket; endpoint and credentials are the CRAWL_R2_* ones. */
  RETENTION_R2_BUCKET: optionalString,
  // Geocoding (ADR 0037). Off by default. On the public Nominatim the usage policy applies:
  // https://operations.osmfoundation.org/policies/nominatim/ (at most 4 requests per minute for
  // a scheduled job, every result cached, OSM attribution). NOMINATIM_URL switches to another
  // instance (self-hosted) without a release.
  GEOCODER: z
    .enum(['off', 'nominatim', ''])
    .optional()
    .transform((v) => v || 'off'),
  NOMINATIM_URL: optionalUrl,
  /** Contact sent as `email` to Nominatim (the policy's channel for heavy users); optional. */
  NOMINATIM_EMAIL: optionalString,
  /** Spacing between geocoder requests; default 15 s on the public instance, 1 s elsewhere. */
  GEOCODE_INTERVAL_MS: z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (v === undefined || v === '') return undefined
      const n = Number(v)
      if (!Number.isInteger(n) || n < 0 || n > 3_600_000) {
        ctx.addIssue({ code: 'custom', message: 'expected milliseconds' })
        return z.NEVER
      }
      return n
    }),
  /** Geocoder requests per venue_geocode run (every 5 minutes). */
  GEOCODE_MAX_REQUESTS_PER_TICK: boundedInt(20, 1000),
  // On-demand revalidation of SEO pages (ADR 0043): the web's /api/revalidate and its bearer
  // secret (at least 32 characters, the same value as the web's). Without both, the
  // seo_revalidate job drains its queue without calling anything.
  SEO_REVALIDATE_URL: optionalUrl,
  SEO_REVALIDATE_SECRET: z
    .string()
    .optional()
    .transform((v, ctx) => {
      const s = v?.trim()
      if (!s) return undefined
      if (s.length < 32) {
        ctx.addIssue({ code: 'custom', message: 'expected at least 32 characters' })
        return z.NEVER
      }
      return s
    }),
  /** Auto-merges per venue_dedupe run; the rest wait for the next run. */
  VENUE_DEDUPE_MAX_AUTO_MERGES: boundedInt(500, 100_000),
  // Inquiry agent over the owner's personal Zalo account (ADR 0032). Off by default; turn
  // it on for exactly one worker. The kill switch stops all starts and sends at once.
  INQUIRY_AGENT: flag(false),
  INQUIRY_AGENT_KILL_SWITCH: flag(false),
  ZALO_PERSONAL_CREDENTIALS_FILE: optionalString,
  ZALO_PERSONAL_IMEI: optionalString,
  ZALO_PERSONAL_COOKIE: optionalString,
  ZALO_PERSONAL_USER_AGENT: optionalString,
  // Social sources through a headless browser (ADR 0033). Off by default; turn it on for
  // exactly one worker (the browser profile is locked to one process).
  SOCIAL_CRAWL: flag(false),
  /** Stops every social page load at once (checked before each one). */
  SOCIAL_KILL_SWITCH: flag(false),
  /** Comma list of platforms to crawl; default both. */
  SOCIAL_PLATFORMS: z
    .string()
    .optional()
    .transform((v, ctx) => {
      const names = (v || 'facebook,tiktok')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)
      const out = new Set<SocialPlatform>()
      for (const n of names) {
        const r = SocialPlatform.safeParse(n)
        if (!r.success) {
          ctx.addIssue({ code: 'custom', message: 'unknown platform' })
          return z.NEVER
        }
        out.add(r.data)
      }
      return [...out]
    }),
  /** The persistent browser profiles (`<dir>/<platform>`, mode 0700): a secret. */
  SOCIAL_BROWSER_PROFILE_DIR: optionalString,
  SOCIAL_CHROMIUM_PATH: optionalString,
  SOCIAL_TARGETS_FILE: optionalString,
  /** Let the LLM extractor read social posts (off: post text stays on our machine). */
  SOCIAL_LLM_EXTRACTION: flag(false),
  SOCIAL_MAX_NAVIGATIONS_PER_TICK: boundedInt(4, 10),
  SOCIAL_FACEBOOK_DAILY_NAVIGATIONS: boundedInt(40, 100),
  SOCIAL_TIKTOK_DAILY_NAVIGATIONS: boundedInt(30, 100),
  /** Raw and sanitised social snapshots are deleted after this many days. */
  SOCIAL_SNAPSHOT_RETENTION_DAYS: boundedInt(30, 90),
})
export type WorkerEnv = z.infer<typeof WorkerEnv>

/** Parses the environment. Errors name the variable, never its value. */
export function loadEnv(env: NodeJS.ProcessEnv): WorkerEnv {
  const r = WorkerEnv.safeParse(env)
  if (!r.success) {
    const names = [...new Set(r.error.issues.map((i) => String(i.path[0])))].sort()
    throw new Error(`Invalid worker configuration: ${names.join(', ')}`)
  }
  return r.data
}

/**
 * The scheduler's switches. The older per-job flags keep working: each one that is off
 * disables its jobs, and MATCH_SWEEP_CRON is the sweeper's cron unless JOB_CRONS sets it.
 */
export function jobSwitches(e: WorkerEnv): JobSwitches {
  const disabled = new Set<JobName>(e.JOBS_DISABLED)
  if (!e.MATCH_SWEEPER) disabled.add('match_sweep')
  if (!e.VERIFICATION_SCHEDULE) disabled.add('verification_tick')
  if (!e.INQUIRY_AGENT) disabled.add('inquiry_agent_tick')
  if (!e.SOCIAL_CRAWL) disabled.add('social_crawl_tick')
  if (e.GEOCODER === 'off') disabled.add('venue_geocode')
  if (!e.CRAWL_CACHE_DIR) disabled.add('osm_extract_refresh').add('overture_refresh')
  if (!e.NOTIFICATIONS) {
    disabled.add('notify_dispatch').add('notify_deliver').add('notify_sweep')
  }
  return {
    scheduler: e.SCHEDULER,
    disabled: [...disabled],
    crons: { match_sweep: e.MATCH_SWEEP_CRON, ...e.JOB_CRONS },
  }
}

export function retentionConfig(e: WorkerEnv) {
  return {
    ...DEFAULT_RETENTION,
    eventsDays: e.RETENTION_EVENTS_DAYS,
    attemptsDays: e.RETENTION_ATTEMPTS_DAYS,
    deliveriesDays: e.RETENTION_DELIVERIES_DAYS,
    jobRunsDays: e.RETENTION_JOB_RUNS_DAYS,
  }
}

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url))

/** Where raw crawl documents go. Throws BlobStoreConfigError naming missing variables. */
export function crawlBlobChoice(e: WorkerEnv): BlobStoreChoice {
  return blobStoreChoice(
    {
      CRAWL_BLOB_STORE: e.CRAWL_BLOB_STORE,
      CRAWL_STORAGE_DIR: e.CRAWL_STORAGE_DIR,
      CRAWL_S3_ENDPOINT: e.CRAWL_S3_ENDPOINT,
      CRAWL_S3_BUCKET: e.CRAWL_S3_BUCKET,
      CRAWL_S3_ACCESS_KEY_ID: e.CRAWL_S3_ACCESS_KEY_ID,
      CRAWL_S3_SECRET_ACCESS_KEY: e.CRAWL_S3_SECRET_ACCESS_KEY,
      CRAWL_S3_REGION: e.CRAWL_S3_REGION,
      CRAWL_S3_PREFIX: e.CRAWL_S3_PREFIX,
      CRAWL_R2_ENDPOINT: e.CRAWL_R2_ENDPOINT,
      CRAWL_R2_BUCKET: e.CRAWL_R2_BUCKET,
      CRAWL_R2_ACCESS_KEY_ID: e.CRAWL_R2_ACCESS_KEY_ID,
      CRAWL_R2_SECRET_ACCESS_KEY: e.CRAWL_R2_SECRET_ACCESS_KEY,
    },
    `${REPO_ROOT}.data/crawl`,
  )
}

export function crawlRetentionConfig(e: WorkerEnv): CrawlRetentionConfig {
  return {
    ...DEFAULT_CRAWL_RETENTION,
    snapshotDays: e.CRAWL_RETENTION_SNAPSHOT_DAYS,
    jobKeyDays: e.CRAWL_RETENTION_JOB_KEY_DAYS,
    blobGraceHours: e.CRAWL_RETENTION_BLOB_GRACE_HOURS,
  }
}

function describeSnapshots(e: WorkerEnv): Record<string, string | boolean> {
  try {
    return describeBlobStore(crawlBlobChoice(e))
  } catch (err) {
    if (err instanceof BlobStoreConfigError) return { kind: 'invalid', code: err.code }
    throw err
  }
}

/** What is configured, safe to print. */
/** Whether a model reads crawled pages; false: the rules extractor does. */
export const extractionConfigured = (e: WorkerEnv): boolean =>
  e.LLM_EXTRACTION_PROVIDER === 'anthropic'
    ? Boolean(e.ANTHROPIC_API_KEY)
    : Boolean(e.LLM_BASE_URL && e.LLM_API_KEY && (e.LLM_EXTRACTION_MODEL ?? e.LLM_MODEL))

export function describeConfig(e: WorkerEnv) {
  return {
    database: e.DATABASE_URL.startsWith('pglite://') ? 'pglite' : 'postgres',
    googlePlaces: Boolean(e.GOOGLE_PLACES_API_KEY),
    searxng: Boolean(e.SEARXNG_URL),
    datasetCache: Boolean(e.CRAWL_CACHE_DIR),
    exa: {
      configured: Boolean(e.EXA_API_KEY),
      maxRequestsPerRun: e.EXA_MAX_REQUESTS_PER_RUN,
      dailyCostMicros: e.EXA_DAILY_COST_MICROS,
    },
    llmExtractor: extractionConfigured(e),
    llmJudge: {
      provider: e.LLM_PROVIDER,
      configured:
        e.LLM_PROVIDER === 'anthropic'
          ? Boolean(e.ANTHROPIC_API_KEY)
          : Boolean(e.LLM_BASE_URL && e.LLM_API_KEY && e.LLM_MODEL),
      dailyTokens: e.LLM_JUDGE_DAILY_TOKENS,
      dailyCostMicros: e.LLM_JUDGE_DAILY_COST_MICROS,
      minCallIntervalMs: e.LLM_MIN_CALL_INTERVAL_MS,
      maxConsecutiveRateLimits: e.LLM_MAX_CONSECUTIVE_RATE_LIMITS,
    },
    venueInquiries: e.VENUE_INQUIRIES,
    ingest: Boolean(e.INGEST_URL),
    ingestToken: Boolean(e.INTERNAL_SERVICE_TOKEN),
    respectRobots: e.CRAWLER_RESPECT_ROBOTS,
    snapshots: describeSnapshots(e),
    matchSweeper: e.MATCH_SWEEPER,
    venueMessenger: Boolean(e.ZALO_ZNS_ACCESS_TOKEN),
    limits: {
      maxPagesPerRun: e.CRAWL_MAX_PAGES_PER_RUN,
      maxLlmTokensPerRun: e.CRAWL_MAX_LLM_TOKENS_PER_RUN,
      runDeadlineMinutes: e.CRAWL_RUN_DEADLINE_MINUTES,
    },
    notifications: e.NOTIFICATIONS ? channelsFromEnv(e).describe : false,
    scheduler: e.SCHEDULER,
    jobsDisabled: jobSwitches(e).disabled,
    jobCrons: e.JOB_CRONS,
    retention: { ...retentionConfig(e), archive: e.RETENTION_ARCHIVE },
    crawlRetention: crawlRetentionConfig(e),
    geocoder: {
      kind: e.GEOCODER,
      url: e.GEOCODER === 'off' ? null : (e.NOMINATIM_URL ?? 'https://nominatim.openstreetmap.org'),
      email: Boolean(e.NOMINATIM_EMAIL),
      intervalMs: e.GEOCODE_INTERVAL_MS ?? null,
      maxRequestsPerTick: e.GEOCODE_MAX_REQUESTS_PER_TICK,
    },
    dedupeMaxAutoMerges: e.VENUE_DEDUPE_MAX_AUTO_MERGES,
    seoRevalidate: { url: Boolean(e.SEO_REVALIDATE_URL), secret: Boolean(e.SEO_REVALIDATE_SECRET) },
    inquiryAgent: e.INQUIRY_AGENT,
    inquiryAgentKillSwitch: e.INQUIRY_AGENT_KILL_SWITCH,
    zaloPersonalCredentials: hasZaloCredentials(e),
    social: {
      crawl: e.SOCIAL_CRAWL,
      killSwitch: e.SOCIAL_KILL_SWITCH,
      platforms: e.SOCIAL_PLATFORMS,
      profileDir: Boolean(e.SOCIAL_BROWSER_PROFILE_DIR),
      targetsFile: Boolean(e.SOCIAL_TARGETS_FILE),
      llmExtraction: e.SOCIAL_LLM_EXTRACTION,
      maxNavigationsPerTick: e.SOCIAL_MAX_NAVIGATIONS_PER_TICK,
      dailyNavigations: {
        facebook: e.SOCIAL_FACEBOOK_DAILY_NAVIGATIONS,
        tiktok: e.SOCIAL_TIKTOK_DAILY_NAVIGATIONS,
      },
      snapshotRetentionDays: e.SOCIAL_SNAPSHOT_RETENTION_DAYS,
    },
  }
}
