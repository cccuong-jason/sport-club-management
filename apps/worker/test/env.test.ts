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
    })
    const d = describeConfig(e)
    expect(d).toMatchObject({
      database: 'postgres',
      googlePlaces: true,
      llmExtractor: true,
      respectRobots: false,
    })
    expect(d.limits.maxPagesPerRun).toBe(50)
    expect(JSON.stringify(d)).not.toContain(SECRET)
    expect(JSON.stringify(d)).not.toContain('u:p')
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
