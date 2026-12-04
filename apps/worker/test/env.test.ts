import { describe, expect, test } from 'vitest'
import { describeConfig, loadEnv } from '../src/env'

const SECRET = 'sk-secret-value-not-real'

describe('worker env', () => {
  test('defaults: sources without keys stay off, robots respected', () => {
    const e = loadEnv({ DATABASE_URL: 'pglite://memory' })
    expect(describeConfig(e)).toEqual({
      database: 'pglite',
      googlePlaces: false,
      llmExtractor: false,
      ingest: false,
      ingestToken: false,
      respectRobots: true,
      snapshots: 'disk',
      matchSweeper: true,
      venueMessenger: false,
      limits: { maxPagesPerRun: 500, maxLlmTokensPerRun: 300_000, runDeadlineMinutes: 180 },
      notifications: {
        web_push: false,
        sms: false,
        smsDeliveryReports: false,
        smsPerUserPerDay: 4,
        smsDailyBudget: 300,
        email: false,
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
    })
    const d = describeConfig(e)
    expect(d).toMatchObject({
      database: 'postgres',
      googlePlaces: true,
      llmExtractor: true,
      respectRobots: false,
    })
    expect(d.limits.maxPagesPerRun).toBe(50)
    // VAPID needs all three values; a private key alone leaves push off.
    // Zalo keys only serve venue inquiries now; players are reached by push and SMS.
    expect(d.venueMessenger).toBe(true)
    expect(d.notifications).toEqual({
      web_push: false,
      sms: true,
      smsDeliveryReports: true,
      smsPerUserPerDay: 4,
      smsDailyBudget: 20,
      email: true,
    })
    expect(JSON.stringify(d)).not.toContain(SECRET)
    expect(JSON.stringify(d)).not.toContain('u:p')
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
})
