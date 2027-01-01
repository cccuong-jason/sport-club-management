import { describe, expect, test } from 'vitest'
import { BlobStoreConfigError, effectiveJobs, memoryRetentionArchive } from '@scm/core'
import {
  crawlBlobChoice,
  crawlRetentionConfig,
  describeConfig,
  jobSwitches,
  loadEnv,
  retentionConfig,
} from '../src/env'
import { ArchiveConfigError, retentionArchiveFromEnv } from '../src/jobs'

const SECRET = 'sk-secret-value-not-real'

describe('worker env', () => {
  test('defaults: sources without keys stay off, robots respected', () => {
    const e = loadEnv({ DATABASE_URL: 'pglite://memory' })
    expect(describeConfig(e)).toEqual({
      database: 'pglite',
      googlePlaces: false,
      searxng: false,
      datasetCache: false,
      exa: { configured: false, maxRequestsPerRun: 200, dailyCostMicros: 2_000_000 },
      llmExtractor: false,
      llmJudge: {
        provider: 'anthropic',
        configured: false,
        dailyTokens: 400_000,
        dailyCostMicros: 500_000,
        minCallIntervalMs: 0,
        maxConsecutiveRateLimits: 3,
      },
      venueInquiries: false,
      ingest: false,
      ingestToken: false,
      respectRobots: true,
      snapshots: { kind: 'fs' },
      matchSweeper: true,
      venueMessenger: false,
      limits: { maxPagesPerRun: 500, maxLlmTokensPerRun: 300_000, runDeadlineMinutes: 180 },
      notifications: {
        web_push: false,
        mobile_push: false,
        sms: false,
        smsDeliveryReports: false,
        smsPerUserPerDay: 4,
        smsDailyBudget: 300,
        email: false,
      },
      scheduler: true,
      jobsDisabled: [
        'inquiry_agent_tick',
        'social_crawl_tick',
        'venue_geocode',
        'osm_extract_refresh',
        'overture_refresh',
      ],
      jobCrons: {},
      retention: {
        eventsDays: 395,
        attemptsDays: 90,
        deliveriesDays: 90,
        jobRunsDays: 30,
        batchSize: 1000,
        maxBatches: 100,
        archive: 'off',
      },
      crawlRetention: {
        snapshotDays: 180,
        jobKeyDays: 30,
        blobGraceHours: 24,
        batchSize: 1000,
      },
      geocoder: { kind: 'off', url: null, email: false, intervalMs: null, maxRequestsPerTick: 20 },
      dedupeMaxAutoMerges: 500,
      seoRevalidate: { url: false, secret: false },
      inquiryAgent: false,
      inquiryAgentKillSwitch: false,
      zaloPersonalCredentials: false,
      social: {
        crawl: false,
        killSwitch: false,
        platforms: ['facebook', 'tiktok'],
        profileDir: false,
        targetsFile: false,
        llmExtraction: false,
        maxNavigationsPerTick: 4,
        dailyNavigations: { facebook: 40, tiktok: 30 },
        snapshotRetentionDays: 30,
      },
    })
    expect(e.MATCH_SWEEP_CRON).toBe('* * * * *')
  })

  test('the match sweeper can be turned off and rescheduled; a bad cron is refused', () => {
    const e = loadEnv({
      DATABASE_URL: 'pglite://memory',
      MATCH_SWEEPER: 'false',
      MATCH_SWEEP_CRON: ' */5 * * * * ',
    })
    expect(e.MATCH_SWEEPER).toBe(false)
    expect(e.MATCH_SWEEP_CRON).toBe('*/5 * * * *')
    expect(() => loadEnv({ DATABASE_URL: 'pglite://memory', MATCH_SWEEP_CRON: 'often' })).toThrow(
      /^Invalid worker configuration: MATCH_SWEEP_CRON$/,
    )
  })

  test('the description says what is configured without the values', () => {
    const e = loadEnv({
      DATABASE_URL: 'postgres://u:p@localhost/db',
      ANTHROPIC_API_KEY: SECRET,
      GOOGLE_PLACES_API_KEY: SECRET,
      INTERNAL_SERVICE_TOKEN: SECRET,
      INGEST_URL: 'http://localhost:4000',
      SEARXNG_URL: 'http://localhost:8888',
      CRAWLER_RESPECT_ROBOTS: 'false',
      CRAWL_MAX_PAGES_PER_RUN: '50',
      ZALO_ZNS_ACCESS_TOKEN: SECRET,
      ZALO_ZNS_TEMPLATES: 'matchAccepted=301234',
      ESMS_API_KEY: SECRET,
      ESMS_SECRET_KEY: SECRET,
      ESMS_BRANDNAME: 'SANCHUAN',
      ESMS_SANDBOX: 'true',
      SMS_CALLBACK_BASE_URL: 'https://api.example.test',
      SMS_WEBHOOK_TOKEN: `${SECRET}-long-enough-0123456789`,
      SMS_DAILY_BUDGET: '20',
      POSTMARK_SERVER_TOKEN: SECRET,
      NOTIFY_EMAIL_FROM: 'noreply@example.test',
      VAPID_PRIVATE_KEY: SECRET,
      // Not a key file: push to the app stays off, and the worker starts all the same.
      FCM_SERVICE_ACCOUNT_JSON: `{"private_key":"${SECRET}"}`,
      SEO_REVALIDATE_URL: 'https://web.example.test/api/revalidate',
      SEO_REVALIDATE_SECRET: `${SECRET}-long-enough-0123456789`,
    })
    const d = describeConfig(e)
    expect(d.seoRevalidate).toEqual({ url: true, secret: true })
    expect(d).toMatchObject({
      database: 'postgres',
      googlePlaces: true,
      searxng: true,
      llmExtractor: true,
      respectRobots: false,
    })
    expect(d.limits.maxPagesPerRun).toBe(50)
    // VAPID needs all three values; a private key alone leaves push off.
    // Zalo keys only serve venue inquiries now; players are reached by push and SMS.
    expect(d.venueMessenger).toBe(true)
    expect(d.notifications).toEqual({
      web_push: false,
      mobile_push: false,
      sms: true,
      smsDeliveryReports: true,
      smsPerUserPerDay: 4,
      smsDailyBudget: 20,
      email: true,
    })
    expect(JSON.stringify(d)).not.toContain(SECRET)
    expect(JSON.stringify(d)).not.toContain('u:p')
  })

  test('the revalidate secret must be long; its value never appears in the error', () => {
    const short = 'x'.repeat(31)
    let message = ''
    try {
      loadEnv({ DATABASE_URL: 'pglite://memory', SEO_REVALIDATE_SECRET: short })
    } catch (e) {
      message = (e as Error).message
    }
    expect(message).toMatch(/SEO_REVALIDATE_SECRET/)
    expect(message).not.toContain(short)
    expect(
      loadEnv({ DATABASE_URL: 'pglite://memory', SEO_REVALIDATE_SECRET: ' ' })
        .SEO_REVALIDATE_SECRET,
    ).toBeUndefined()
  })

  test('notifications can be switched off; the tick must be a positive integer', () => {
    const off = loadEnv({ DATABASE_URL: 'pglite://memory', NOTIFICATIONS: 'false' })
    expect(describeConfig(off).notifications).toBe(false)
    expect(loadEnv({ DATABASE_URL: 'pglite://memory' }).NOTIFY_TICK_SECONDS).toBe(5)
    expect(() => loadEnv({ DATABASE_URL: 'pglite://memory', NOTIFY_TICK_SECONDS: '0' })).toThrow(
      /NOTIFY_TICK_SECONDS/,
    )
  })

  test('SMS settings are validated by name', () => {
    expect(() =>
      loadEnv({ DATABASE_URL: 'pglite://memory', SMS_PROVIDER: 'twilio', SMS_DAILY_BUDGET: 'x' }),
    ).toThrow(/^Invalid worker configuration: SMS_DAILY_BUDGET, SMS_PROVIDER$/)
    const none = loadEnv({
      DATABASE_URL: 'pglite://memory',
      SMS_PROVIDER: 'none',
      ESMS_API_KEY: SECRET,
      ESMS_SECRET_KEY: SECRET,
      ESMS_BRANDNAME: 'X',
    })
    expect(describeConfig(none).notifications).toMatchObject({ sms: false })
  })

  test('errors name the variables, never their values', () => {
    expect(() =>
      loadEnv({
        DATABASE_URL: `mysql://${SECRET}`,
        CRAWL_MAX_PAGES_PER_RUN: '-1',
        INGEST_URL: SECRET,
      }),
    ).toThrow(/^Invalid worker configuration: CRAWL_MAX_PAGES_PER_RUN, DATABASE_URL, INGEST_URL$/)
    try {
      loadEnv({ DATABASE_URL: `mysql://${SECRET}` })
    } catch (e) {
      expect((e as Error).message).not.toContain(SECRET)
    }
  })

  describe('scheduler switches', () => {
    const base = { DATABASE_URL: 'pglite://memory' }

    test('defaults: every job but the inquiry agent, the social tick, geocoding and the extract refresh on', () => {
      const s = jobSwitches(loadEnv(base))
      expect(s).toEqual({
        scheduler: true,
        disabled: [
          'inquiry_agent_tick',
          'social_crawl_tick',
          'venue_geocode',
          'osm_extract_refresh',
          'overture_refresh',
        ],
        crons: { match_sweep: '* * * * *' },
      })
      expect(
        effectiveJobs(s)
          .filter((j) => !j.enabled)
          .map((j) => j.name)
          .sort(),
      ).toEqual([
        'inquiry_agent_tick',
        'osm_extract_refresh',
        'overture_refresh',
        'social_crawl_tick',
        'venue_geocode',
      ])
      const on = jobSwitches(
        loadEnv({
          ...base,
          INQUIRY_AGENT: 'true',
          SOCIAL_CRAWL: 'true',
          GEOCODER: 'nominatim',
          CRAWL_CACHE_DIR: '/data',
        }),
      )
      expect(effectiveJobs(on).every((j) => j.enabled)).toBe(true)
    })

    test('JOBS_DISABLED and the older flags switch jobs off, without duplicates', () => {
      const s = jobSwitches(
        loadEnv({
          ...base,
          JOBS_DISABLED: ' retention, match_sweep ,retention',
          MATCH_SWEEPER: 'false',
          VERIFICATION_SCHEDULE: '0',
          NOTIFICATIONS: 'false',
        }),
      )
      expect([...s.disabled].sort()).toEqual([
        'inquiry_agent_tick',
        'match_sweep',
        'notify_deliver',
        'notify_dispatch',
        'notify_sweep',
        'osm_extract_refresh',
        'overture_refresh',
        'retention',
        'social_crawl_tick',
        'venue_geocode',
        'verification_tick',
      ])
      const enabled = effectiveJobs(s)
        .filter((j) => j.enabled)
        .map((j) => j.name)
      expect(enabled.sort()).toEqual([
        'area_outlines_refresh',
        'crawl_coverage_refresh',
        'crawl_retention',
        'crawl_run_requests',
        'crawl_verification_judge',
        'discovery_refresh',
        'external_games_refresh',
        'game_sweep',
        'player_stats_refresh',
        'rate_limit_cleanup',
        'seo_pages_refresh',
        'seo_revalidate',
        'social_retention',
        'source_accuracy_refresh',
        'venue_dedupe',
        'venue_truth_recompute',
      ])
    })

    test('geocoder settings: public Nominatim by default, another instance by URL, bad values refused', () => {
      const e = loadEnv({ ...base, GEOCODER: 'nominatim', NOMINATIM_EMAIL: SECRET })
      expect(describeConfig(e).geocoder).toEqual({
        kind: 'nominatim',
        url: 'https://nominatim.openstreetmap.org',
        email: true,
        intervalMs: null,
        maxRequestsPerTick: 20,
      })
      expect(JSON.stringify(describeConfig(e))).not.toContain(SECRET)
      const self = loadEnv({
        ...base,
        GEOCODER: 'nominatim',
        NOMINATIM_URL: 'https://geo.example.test',
        GEOCODE_INTERVAL_MS: '0',
      })
      expect(describeConfig(self).geocoder).toMatchObject({
        url: 'https://geo.example.test',
        intervalMs: 0,
      })
      expect(() => loadEnv({ ...base, GEOCODE_INTERVAL_MS: '-1' })).toThrow()
      expect(() => loadEnv({ ...base, GEOCODER: 'google' })).toThrow()
      expect(() => loadEnv({ ...base, GEOCODE_MAX_REQUESTS_PER_TICK: '5000' })).toThrow()
    })

    test('SCHEDULER=false disables every job', () => {
      const s = jobSwitches(loadEnv({ ...base, SCHEDULER: 'false' }))
      expect(s.scheduler).toBe(false)
      expect(effectiveJobs(s).some((j) => j.enabled)).toBe(false)
      expect(describeConfig(loadEnv({ ...base, SCHEDULER: 'false' })).scheduler).toBe(false)
    })

    test('JOB_CRONS overrides crons; it wins over MATCH_SWEEP_CRON', () => {
      const e = loadEnv({
        ...base,
        MATCH_SWEEP_CRON: '*/2 * * * *',
        JOB_CRONS: 'retention=0 4 * * *; match_sweep = */3  * * * *',
      })
      expect(jobSwitches(e).crons).toEqual({ match_sweep: '*/3 * * * *', retention: '0 4 * * *' })
      const jobs = effectiveJobs(jobSwitches(e))
      expect(jobs.find((j) => j.name === 'retention')?.cron).toBe('0 4 * * *')
      expect(jobs.find((j) => j.name === 'discovery_refresh')?.cron).toBe('*/15 * * * *')
      expect(jobSwitches(loadEnv({ ...base, MATCH_SWEEP_CRON: '*/2 * * * *' })).crons).toEqual({
        match_sweep: '*/2 * * * *',
      })
    })

    test.each([
      ['JOBS_DISABLED', 'retention,backups'],
      ['JOB_CRONS', 'backups=0 1 * * *'],
      ['JOB_CRONS', 'retention=often'],
      ['JOB_CRONS', 'retention=0 1 * * *;retention=0 2 * * *'],
      ['JOB_CRONS', 'retention'],
    ])('%s=%s is refused, naming only the variable', (name, value) => {
      expect(() => loadEnv({ ...base, [name]: value })).toThrow(
        new RegExp(`^Invalid worker configuration: ${name}$`),
      )
    })
  })

  describe('retention', () => {
    const base = { DATABASE_URL: 'pglite://memory' }

    test('days come from the environment; the batch sizes stay', () => {
      const e = loadEnv({
        ...base,
        RETENTION_EVENTS_DAYS: '400',
        RETENTION_ATTEMPTS_DAYS: '30',
        RETENTION_DELIVERIES_DAYS: '60',
        RETENTION_JOB_RUNS_DAYS: '7',
      })
      expect(retentionConfig(e)).toEqual({
        eventsDays: 400,
        attemptsDays: 30,
        deliveriesDays: 60,
        jobRunsDays: 7,
        batchSize: 1000,
        maxBatches: 100,
      })
      expect(() => loadEnv({ ...base, RETENTION_JOB_RUNS_DAYS: '0' })).toThrow(
        /RETENTION_JOB_RUNS_DAYS/,
      )
      expect(() => loadEnv({ ...base, RETENTION_ARCHIVE: 's3' })).toThrow(/RETENTION_ARCHIVE/)
    })

    test('the archive is off by default, on disk or in R2', () => {
      expect(retentionArchiveFromEnv(loadEnv(base))).toBeNull()
      expect(retentionArchiveFromEnv(loadEnv({ ...base, RETENTION_ARCHIVE: '' }))).toBeNull()
      const disk = retentionArchiveFromEnv(
        loadEnv({
          ...base,
          RETENTION_ARCHIVE: 'disk',
          RETENTION_ARCHIVE_DIR: '/tmp/never-written',
        }),
      )
      expect(typeof disk?.put).toBe('function')
      expect(typeof memoryRetentionArchive().put).toBe('function')
      const r2 = retentionArchiveFromEnv(
        loadEnv({
          ...base,
          RETENTION_ARCHIVE: 'r2',
          RETENTION_R2_BUCKET: 'scm-retention',
          CRAWL_R2_ENDPOINT: 'https://r2.example.test',
          CRAWL_R2_ACCESS_KEY_ID: SECRET,
          CRAWL_R2_SECRET_ACCESS_KEY: SECRET,
        }),
      )
      expect(typeof r2?.put).toBe('function')
    })

    test('R2 without its bucket or keys fails with a code, never a value', () => {
      const e = loadEnv({
        ...base,
        RETENTION_ARCHIVE: 'r2',
        CRAWL_R2_ENDPOINT: 'https://r2.example.test',
        CRAWL_R2_ACCESS_KEY_ID: SECRET,
      })
      expect(() => retentionArchiveFromEnv(e)).toThrow(ArchiveConfigError)
      try {
        retentionArchiveFromEnv(e)
      } catch (err) {
        expect(err).toMatchObject({ code: 'retention_archive_not_configured' })
        expect(String(err)).not.toContain(SECRET)
      }
      expect(describeConfig(e).retention.archive).toBe('r2')
      expect(JSON.stringify(describeConfig(e))).not.toContain(SECRET)
    })
  })

  test('the inquiry agent is off by default; credentials show as booleans only', () => {
    const e = loadEnv({
      DATABASE_URL: 'pglite://memory',
      INQUIRY_AGENT: 'true',
      INQUIRY_AGENT_KILL_SWITCH: '1',
      ZALO_PERSONAL_IMEI: SECRET,
      ZALO_PERSONAL_COOKIE: SECRET,
      ZALO_PERSONAL_USER_AGENT: SECRET,
    })
    const d = describeConfig(e)
    expect(d).toMatchObject({
      inquiryAgent: true,
      inquiryAgentKillSwitch: true,
      zaloPersonalCredentials: true,
    })
    expect(JSON.stringify(d)).not.toContain(SECRET)
    const file = describeConfig(
      loadEnv({ DATABASE_URL: 'pglite://memory', ZALO_PERSONAL_CREDENTIALS_FILE: '/run/z.json' }),
    )
    expect(file.zaloPersonalCredentials).toBe(true)
    expect(JSON.stringify(file)).not.toContain('/run/z.json')
    // Two of three env values are not credentials.
    const partial = loadEnv({
      DATABASE_URL: 'pglite://memory',
      ZALO_PERSONAL_IMEI: SECRET,
      ZALO_PERSONAL_COOKIE: SECRET,
    })
    expect(describeConfig(partial).zaloPersonalCredentials).toBe(false)
    expect(() => loadEnv({ DATABASE_URL: 'pglite://memory', INQUIRY_AGENT: 'yes' })).toThrow(
      'INQUIRY_AGENT',
    )
  })

  test('social sources: off by default; budgets bounded; paths shown as booleans only', () => {
    const base = { DATABASE_URL: 'pglite://memory' }
    const e = loadEnv({
      ...base,
      SOCIAL_CRAWL: 'true',
      SOCIAL_KILL_SWITCH: '1',
      SOCIAL_PLATFORMS: ' facebook , facebook',
      SOCIAL_BROWSER_PROFILE_DIR: '/secret/profile',
      SOCIAL_TARGETS_FILE: '/secret/targets.json',
      SOCIAL_LLM_EXTRACTION: 'true',
      SOCIAL_MAX_NAVIGATIONS_PER_TICK: '10',
      SOCIAL_FACEBOOK_DAILY_NAVIGATIONS: '100',
      SOCIAL_TIKTOK_DAILY_NAVIGATIONS: '1',
      SOCIAL_SNAPSHOT_RETENTION_DAYS: '90',
    })
    const d = describeConfig(e)
    expect(d.social).toEqual({
      crawl: true,
      killSwitch: true,
      platforms: ['facebook'],
      profileDir: true,
      targetsFile: true,
      llmExtraction: true,
      maxNavigationsPerTick: 10,
      dailyNavigations: { facebook: 100, tiktok: 1 },
      snapshotRetentionDays: 90,
    })
    expect(JSON.stringify(d)).not.toContain('/secret')
    expect(jobSwitches(e).disabled).not.toContain('social_crawl_tick')
    for (const [name, value] of [
      ['SOCIAL_MAX_NAVIGATIONS_PER_TICK', '11'],
      ['SOCIAL_FACEBOOK_DAILY_NAVIGATIONS', '101'],
      ['SOCIAL_TIKTOK_DAILY_NAVIGATIONS', '0'],
      ['SOCIAL_SNAPSHOT_RETENTION_DAYS', '91'],
      ['SOCIAL_PLATFORMS', 'facebook,instagram'],
      ['SOCIAL_CRAWL', 'yes'],
    ] as const) {
      expect(() => loadEnv({ ...base, [name]: value })).toThrow(name)
    }
    expect(loadEnv({ ...base, SOCIAL_PLATFORMS: '' }).SOCIAL_PLATFORMS).toEqual([
      'facebook',
      'tiktok',
    ])
  })

  describe('raw crawl documents (ADR 0034)', () => {
    const base = { DATABASE_URL: 'pglite://memory' }
    const s3 = {
      CRAWL_S3_ENDPOINT: 'https://ref.storage.supabase.co/storage/v1/s3',
      CRAWL_S3_BUCKET: 'crawl',
      CRAWL_S3_ACCESS_KEY_ID: SECRET,
      CRAWL_S3_SECRET_ACCESS_KEY: SECRET,
    }

    test('disk by default, under CRAWL_STORAGE_DIR when set', () => {
      expect(crawlBlobChoice(loadEnv(base))).toMatchObject({ kind: 'fs' })
      expect(crawlBlobChoice(loadEnv({ ...base, CRAWL_STORAGE_DIR: '/data/crawl' }))).toEqual({
        kind: 'fs',
        dir: '/data/crawl',
      })
    })

    test('s3 when the set is complete; region and prefix default; secrets never described', () => {
      const e = loadEnv({ ...base, ...s3 })
      expect(crawlBlobChoice(e)).toMatchObject({ kind: 's3', region: 'auto', prefix: 'crawl' })
      expect(describeConfig(e).snapshots).toEqual({
        kind: 's3',
        region: 'auto',
        prefix: 'crawl',
        bucket: true,
      })
      expect(JSON.stringify(describeConfig(e))).not.toContain(SECRET)
      const named = loadEnv({ ...base, ...s3, CRAWL_S3_REGION: 'ap-southeast-1' })
      expect(crawlBlobChoice(named)).toMatchObject({ region: 'ap-southeast-1' })
    })

    test('the older CRAWL_R2_* names still select s3', () => {
      const e = loadEnv({
        ...base,
        CRAWL_R2_ENDPOINT: 'https://acc.r2.cloudflarestorage.com',
        CRAWL_R2_BUCKET: 'crawl',
        CRAWL_R2_ACCESS_KEY_ID: SECRET,
        CRAWL_R2_SECRET_ACCESS_KEY: SECRET,
      })
      expect(crawlBlobChoice(e)).toMatchObject({ kind: 's3', bucket: 'crawl' })
    })

    test('s3 asked for without its set fails with the missing names, never a value', () => {
      const e = loadEnv({ ...base, CRAWL_BLOB_STORE: 's3', CRAWL_S3_ACCESS_KEY_ID: SECRET })
      expect(() => crawlBlobChoice(e)).toThrow(BlobStoreConfigError)
      try {
        crawlBlobChoice(e)
      } catch (err) {
        expect(err).toMatchObject({ code: 'blob_store_not_configured' })
        expect((err as BlobStoreConfigError).missing).toContain('CRAWL_S3_BUCKET')
        expect(String(err)).not.toContain(SECRET)
      }
      expect(describeConfig(e).snapshots).toEqual({
        kind: 'invalid',
        code: 'blob_store_not_configured',
      })
    })

    test('postgres is chosen explicitly; an unknown store is refused by the schema', () => {
      expect(crawlBlobChoice(loadEnv({ ...base, CRAWL_BLOB_STORE: 'postgres' }))).toEqual({
        kind: 'postgres',
      })
      expect(() => loadEnv({ ...base, CRAWL_BLOB_STORE: 'ftp' })).toThrow(/CRAWL_BLOB_STORE/)
    })

    test('crawl retention settings: 0 switches a step off, negatives and fractions are refused', () => {
      const e = loadEnv({
        ...base,
        CRAWL_RETENTION_SNAPSHOT_DAYS: '0',
        CRAWL_RETENTION_JOB_KEY_DAYS: '7',
        CRAWL_RETENTION_BLOB_GRACE_HOURS: '0',
      })
      expect(crawlRetentionConfig(e)).toMatchObject({
        snapshotDays: 0,
        jobKeyDays: 7,
        blobGraceHours: 0,
      })
      expect(() => loadEnv({ ...base, CRAWL_RETENTION_SNAPSHOT_DAYS: '-1' })).toThrow(
        /CRAWL_RETENTION_SNAPSHOT_DAYS/,
      )
      expect(() => loadEnv({ ...base, CRAWL_RETENTION_JOB_KEY_DAYS: '1.5' })).toThrow(
        /CRAWL_RETENTION_JOB_KEY_DAYS/,
      )
      expect(() => loadEnv({ ...base, CRAWL_RETENTION_BLOB_GRACE_HOURS: '100001' })).toThrow(
        /CRAWL_RETENTION_BLOB_GRACE_HOURS/,
      )
    })
  })
})
