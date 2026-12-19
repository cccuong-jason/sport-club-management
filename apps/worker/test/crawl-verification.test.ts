import { describe, expect, test } from 'vitest'
import {
  DEFAULT_CRAWL_VERIFICATION_CONFIG,
  DEFAULT_LLM_JUDGE_CONFIG,
  JUDGE_SYSTEM_PROMPT,
  type ConfigReader,
} from '@scm/core'
import type { LlmProvider, LlmRequest } from '@scm/crawler'
import {
  crawlVerificationLive,
  judgeConfig,
  judgeModel,
  judgePacing,
  llmProviderFromEnv,
  storeSnapshotText,
} from '../src/crawl-verification'
import { loadEnv } from '../src/env'

/* The worker's adapters between core's judge and the crawler's LLM providers. */

const base = { DATABASE_URL: 'pglite://memory' }

describe('llmProviderFromEnv', () => {
  test('Anthropic by default (claude-haiku-5-5), off without a key', () => {
    const p = llmProviderFromEnv(loadEnv(base))
    expect(p).toMatchObject({ kind: 'anthropic', model: 'claude-haiku-5-5' })
    expect(p.availability()).toEqual({ enabled: false, code: 'llm_not_configured' })
    const keyed = llmProviderFromEnv(
      loadEnv({ ...base, ANTHROPIC_API_KEY: 'k', ANTHROPIC_JUDGE_MODEL: 'claude-sonnet-5-5' }),
    )
    expect(keyed).toMatchObject({ model: 'claude-sonnet-5-5' })
    expect(keyed.availability()).toEqual({ enabled: true })
  })

  test('an OpenAI-compatible endpoint from LLM_BASE_URL, LLM_API_KEY and LLM_MODEL', () => {
    const half = llmProviderFromEnv(
      loadEnv({ ...base, LLM_PROVIDER: 'openai_compatible', LLM_MODEL: 'm' }),
    )
    expect(half).toMatchObject({ kind: 'openai_compatible', model: 'm' })
    expect(half.availability().enabled).toBe(false)
    const full = llmProviderFromEnv(
      loadEnv({
        ...base,
        LLM_PROVIDER: 'openai_compatible',
        LLM_BASE_URL: 'https://llm.example.test/v1',
        LLM_API_KEY: 'k',
        LLM_MODEL: 'm',
        LLM_JSON_MODE: 'json_object',
      }),
    )
    expect(full.availability()).toEqual({ enabled: true })
  })

  test('pacing from LLM_MIN_CALL_INTERVAL_MS and LLM_MAX_CONSECUTIVE_RATE_LIMITS', () => {
    expect(judgePacing(loadEnv(base))).toEqual({
      minCallIntervalMs: 0,
      maxConsecutiveRateLimits: 3,
      maxRetryAfterMs: 60_000,
    })
    expect(
      judgePacing(
        loadEnv({
          ...base,
          LLM_MIN_CALL_INTERVAL_MS: '3500',
          LLM_MAX_CONSECUTIVE_RATE_LIMITS: '5',
        }),
      ),
    ).toMatchObject({ minCallIntervalMs: 3_500, maxConsecutiveRateLimits: 5 })
    expect(() => loadEnv({ ...base, LLM_MIN_CALL_INTERVAL_MS: '-1' })).toThrow(
      /LLM_MIN_CALL_INTERVAL_MS/,
    )
    expect(() => loadEnv({ ...base, LLM_MAX_CONSECUTIVE_RATE_LIMITS: '0' })).toThrow(
      /LLM_MAX_CONSECUTIVE_RATE_LIMITS/,
    )
  })

  test('bad values are refused by name', () => {
    expect(() => loadEnv({ ...base, LLM_PROVIDER: 'other' })).toThrow(/LLM_PROVIDER/)
    expect(() => loadEnv({ ...base, LLM_JUDGE_DAILY_TOKENS: '0' })).toThrow(
      /LLM_JUDGE_DAILY_TOKENS/,
    )
    expect(() => loadEnv({ ...base, LLM_BASE_URL: 'ftp://x' })).toThrow(/LLM_BASE_URL/)
  })
})

describe('judgeModel', () => {
  test('passes the prompt and core schema to the provider and returns its answer', async () => {
    const seen: LlmRequest[] = []
    const provider: LlmProvider = {
      kind: 'openai_compatible',
      model: 'm',
      availability: () => ({ enabled: true }),
      async generate(req) {
        seen.push(req)
        return { output: { answers: [] }, usage: { inputTokens: 1, outputTokens: 2 } }
      },
    }
    const m = judgeModel(provider)
    expect(m).toMatchObject({ provider: 'openai_compatible', model: 'm' })
    expect(m.availability()).toEqual({ enabled: true })
    const r = await m.judge({ system: JUDGE_SYSTEM_PROMPT, user: 'u', maxOutputTokens: 300 })
    expect(r).toEqual({ output: { answers: [] }, usage: { inputTokens: 1, outputTokens: 2 } })
    expect(seen[0]).toMatchObject({
      system: JUDGE_SYSTEM_PROMPT,
      user: 'u',
      maxOutputTokens: 300,
      schemaName: 'judge_response',
    })
    expect(seen[0]!.schema.safeParse({ answers: [] }).success).toBe(true)
  })
})

describe('storeSnapshotText', () => {
  test('reads bytes by sha256 and filters them; a missing blob has no text', async () => {
    const bytes = new TextEncoder().encode(
      '<html><body><p>Arena: 0907 654 321, mail a@b.example</p></body></html>',
    )
    const blobs = { get: async (sha: string) => (sha === 'abc' ? bytes : null) }
    const reader = storeSnapshotText(blobs)
    const meta = {
      key: 'k',
      sha256: 'abc',
      source: 'web_page',
      sourceRef: 'https://a.vn',
      url: 'https://a.vn',
      fetchedAt: '2026-12-01T00:00:00Z',
      kind: 'html',
      contentType: 'text/html',
    }
    const text = await reader.text(meta, { allowedPhones: [], focus: ['Arena'], maxChars: 1000 })
    expect(text).toContain('Arena: 0907 654 321')
    expect(text).not.toContain('a@b.example')
    expect(
      await reader.text(
        { ...meta, sha256: 'zzz' },
        { allowedPhones: [], focus: [], maxChars: 1000 },
      ),
    ).toBeNull()
  })
  test('an OSM extract of a whole area is cut to the venue own objects', async () => {
    const doc = {
      venues: [
        { ref: 'way/1', name: 'Arena Delta', tags: { leisure: 'pitch', sport: 'soccer' } },
        { ref: 'way/2', name: 'Other Park', tags: { leisure: 'pitch' } },
        { ref: 'node/3', name: 'Arena Delta annex', tags: { leisure: 'pitch' } },
      ],
    }
    const bytes = new TextEncoder().encode(JSON.stringify(doc))
    const reader = storeSnapshotText({ get: async () => bytes })
    const meta = {
      key: 'k',
      sha256: 'abc',
      source: 'osm',
      sourceRef: 'osm_extract:ha-noi',
      url: null,
      fetchedAt: '2026-12-01T00:00:00Z',
      kind: 'osm-extract',
      contentType: 'application/json',
    }
    const ctx = { allowedPhones: [], focus: [], maxChars: 1000 }
    const text = await reader.text({ ...meta, objectRefs: ['way/1', 'node/3'] }, ctx)
    expect(text).toContain('way/1')
    expect(text).toContain('node/3')
    expect(text).not.toContain('Other Park')
    // Without its objects the area document has no text for one venue.
    expect(await reader.text(meta, ctx)).toBeNull()
    expect(await reader.text({ ...meta, objectRefs: ['way/9'] }, ctx)).toBeNull()
  })
})

describe('judgeConfig', () => {
  test('budgets from env over the defaults', () => {
    const c = judgeConfig(
      loadEnv({
        ...base,
        LLM_JUDGE_DAILY_TOKENS: '1000',
        LLM_JUDGE_DAILY_COST_MICROS: '2000',
        LLM_JUDGE_MAX_VENUES_PER_RUN: '5',
      }),
    )
    expect(c).toEqual({
      ...DEFAULT_LLM_JUDGE_CONFIG,
      dailyTokenBudget: 1000,
      dailyCostMicros: 2000,
      maxVenuesPerRun: 5,
    })
  })
})

describe('crawlVerificationLive', () => {
  test('the store decides; only the LLM_JUDGE_* variables actually set win', async () => {
    const stored = {
      ...DEFAULT_CRAWL_VERIFICATION_CONFIG,
      judge: { ...DEFAULT_LLM_JUDGE_CONFIG, dailyTokenBudget: 9, maxVenuesPerRun: 7 },
      accuracy: { ...DEFAULT_CRAWL_VERIFICATION_CONFIG.accuracy, minSamples: 3 },
    }
    const reader = { get: async () => stored } as unknown as ConfigReader
    const raw = { ...base, LLM_JUDGE_DAILY_COST_MICROS: '1234' }
    const c = await crawlVerificationLive(reader, loadEnv(raw), raw)()
    expect(c.judge).toEqual({ ...stored.judge, dailyCostMicros: 1234 })
    expect(c.accuracy.minSamples).toBe(3)
  })
})
