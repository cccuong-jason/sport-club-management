import { describe, expect, test } from 'vitest'
import { describeConfig, loadEnv } from '../src/env'
import { extractorFromEnv } from '../src/extraction'

const SECRET = 'sk-secret-value-not-real'
const env = (over: Record<string, string>) => loadEnv({ DATABASE_URL: 'pglite://memory', ...over })
const idOf = (over: Record<string, string>) => extractorFromEnv(env(over))?.id ?? null

describe('extractorFromEnv', () => {
  test('without a key nobody but the rules reads pages', () => {
    expect(idOf({})).toBeNull()
    expect(
      idOf({ LLM_EXTRACTION_PROVIDER: 'openai_compatible', ANTHROPIC_API_KEY: SECRET }),
    ).toBeNull()
    expect(
      idOf({
        LLM_EXTRACTION_PROVIDER: 'openai_compatible',
        LLM_BASE_URL: 'https://g.example/v1',
        LLM_API_KEY: SECRET,
      }),
    ).toBeNull()
  })
  test('the model, the provider and the prompt come from the environment', () => {
    expect(idOf({ ANTHROPIC_API_KEY: SECRET })).toBe('llm-haiku-5.5@prompt-v2')
    expect(idOf({ ANTHROPIC_API_KEY: SECRET, ANTHROPIC_MODEL: 'claude-opus-5-6' })).toBe(
      'llm-opus-5.6@prompt-v2',
    )
    expect(idOf({ ANTHROPIC_API_KEY: SECRET, CRAWL_EXTRACTION_PROMPT: 'prompt-v1' })).toBe(
      'llm-haiku-5.5@prompt-v1',
    )
    const gateway = {
      LLM_EXTRACTION_PROVIDER: 'openai_compatible',
      LLM_BASE_URL: 'https://g.example/v1',
      LLM_API_KEY: SECRET,
      LLM_MODEL: 'some/judge',
    }
    expect(idOf(gateway)).toBe('llm-some_judge@prompt-v2')
    expect(idOf({ ...gateway, LLM_EXTRACTION_MODEL: 'anthropic/claude-opus-5.6' })).toBe(
      'llm-opus-5.6@prompt-v2',
    )
  })
  test('Opus gets the configured effort and output cap', async () => {
    let body: Record<string, unknown> = {}
    const x = extractorFromEnv(
      env({
        ANTHROPIC_API_KEY: SECRET,
        ANTHROPIC_MODEL: 'claude-opus-5-6',
        LLM_EXTRACTION_EFFORT: 'high',
        LLM_EXTRACTION_MAX_OUTPUT_TOKENS: '12000',
      }),
      {
        fetch: async (_url, init) => {
          body = JSON.parse(String(init!.body)) as typeof body
          return new Response('{}', { status: 400 })
        },
      },
    )!
    await x.extract({ url: null, title: null, text: 'x', images: [] }).catch(() => {})
    expect(body).toMatchObject({
      model: 'claude-opus-5-6',
      max_tokens: 12_000,
      output_config: { effort: 'high' },
    })
  })
  test('bad values stop the worker; the caps are bounded; no value is ever described', () => {
    expect(() => env({ LLM_EXTRACTION_EFFORT: 'extreme' })).toThrow(/LLM_EXTRACTION_EFFORT/)
    expect(() => env({ CRAWL_EXTRACTION_PROMPT: 'prompt-v9' })).toThrow(/CRAWL_EXTRACTION_PROMPT/)
    expect(() => env({ EXA_DAILY_COST_MICROS: '100000001' })).toThrow(/EXA_DAILY_COST_MICROS/)
    const d = describeConfig(env({ EXA_API_KEY: SECRET, EXA_MAX_REQUESTS_PER_RUN: '20' }))
    expect(d.exa).toEqual({ configured: true, maxRequestsPerRun: 20, dailyCostMicros: 2_000_000 })
    expect(JSON.stringify(d)).not.toContain(SECRET)
  })
})
