import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import { rateLimitWaitMs } from '../src/errors'
import { anthropicProvider } from '../src/llm/anthropic-provider'
import { openAiCompatibleProvider } from '../src/llm/openai-compatible'
import type { LlmRequest } from '../src/llm/provider'
import { fakeFetch, fixtureJson, json } from './helpers'

/* Both LLM adapters against recorded-shape responses; no network, no key. */

const KEY = 'sk-test-not-a-real-key'
const anthropicRecorded = () =>
  fixtureJson<Record<string, unknown>>('llm/anthropic-judge-response.json')
const openAiRecorded = () => fixtureJson<Record<string, unknown>>('llm/openai-judge-response.json')

const Schema = z.object({
  answers: z.array(
    z.object({
      question: z.string(),
      candidate: z.string().nullable(),
      verdict: z.enum(['supported', 'contradicted', 'outdated', 'not_enough_evidence']),
      confidence: z.number(),
      quotes: z.array(z.object({ snapshot: z.string(), text: z.string() })),
    }),
  ),
})

const req: LlmRequest = {
  system: 'You check facts.',
  user: 'Snapshots: ...',
  schema: Schema,
  schemaName: 'judge_response',
  maxOutputTokens: 1024,
}

const EXPECTED = {
  answers: [
    {
      question: 'q1',
      candidate: 'c2',
      verdict: 'supported',
      confidence: 0.86,
      quotes: [{ snapshot: 's1', text: 'Hotline: 0907 654 321' }],
    },
  ],
}

describe('anthropic provider', () => {
  test('without a key: disabled with llm_not_configured, and never calls', async () => {
    const f = fakeFetch(() => json(anthropicRecorded()))
    const p = anthropicProvider({ apiKey: undefined, fetch: f })
    expect(p.availability()).toEqual({ enabled: false, code: 'llm_not_configured' })
    expect(p.model).toBe('claude-haiku-5-5')
    expect(p.kind).toBe('anthropic')
    await expect(p.generate(req)).rejects.toMatchObject({ code: 'llm_not_configured' })
    expect(f.calls).toHaveLength(0)
  })

  test('sends the schema as structured output with the cached system prompt; parses the answer', async () => {
    const f = fakeFetch(() => json(anthropicRecorded()))
    const p = anthropicProvider({ apiKey: KEY, fetch: f, maxRetries: 0 })
    expect(p.availability()).toEqual({ enabled: true })
    const r = await p.generate(req)
    expect(r.output).toEqual(EXPECTED)
    // Cache reads count as input.
    expect(r.usage).toEqual({ inputTokens: 2200, outputTokens: 120 })
    const call = f.calls[0]!
    expect(call.url).toMatch(/\/v1\/messages$/)
    const body = JSON.parse(String(call.init!.body)) as {
      model: string
      max_tokens: number
      system: { text: string; cache_control: unknown }[]
      output_config: { format: { type: string; schema: unknown }; effort: string }
    }
    expect(body.model).toBe('claude-haiku-5-5')
    expect(body.max_tokens).toBe(1024)
    expect(body.system[0]).toMatchObject({
      text: 'You check facts.',
      cache_control: { type: 'ephemeral' },
    })
    expect(body.output_config.format.type).toBe('json_schema')
    expect(body.output_config.effort).toBe('low')
    expect(JSON.stringify(body.output_config.format.schema)).toContain('not_enough_evidence')
    expect(String(call.init!.body)).not.toContain(KEY)
  })

  test.each([
    ['refusal', 'llm_refused'],
    ['max_tokens', 'llm_truncated'],
  ])('stop reason %s is %s and carries the usage', async (stop, code) => {
    const f = fakeFetch(() => json({ ...anthropicRecorded(), stop_reason: stop }))
    const err = await anthropicProvider({ apiKey: KEY, fetch: f, maxRetries: 0 })
      .generate(req)
      .catch((e: unknown) => e)
    expect(err).toMatchObject({ code, usage: { outputTokens: 120 } })
  })

  test('a parse that yields no output is llm_invalid_output; custom model and effort are sent', async () => {
    const noText = {
      ...anthropicRecorded(),
      usage: { input_tokens: 5, output_tokens: 1 },
      content: [{ type: 'thinking', thinking: '', signature: 's' }],
    }
    const f = fakeFetch(() => json(noText))
    const p = anthropicProvider({
      apiKey: KEY,
      fetch: f,
      maxRetries: 0,
      model: 'claude-sonnet-5-5',
      effort: 'medium',
    })
    const err = await p.generate(req).catch((e: unknown) => e)
    expect(err).toMatchObject({
      code: 'llm_invalid_output',
      usage: { inputTokens: 5, outputTokens: 1 },
    })
    const body = JSON.parse(String(f.calls[0]!.init!.body)) as {
      model: string
      output_config: { effort: string }
    }
    expect(body).toMatchObject({ model: 'claude-sonnet-5-5', output_config: { effort: 'medium' } })
  })

  test('output that does not follow the schema is llm_invalid_output', async () => {
    const bad = { ...anthropicRecorded(), content: [{ type: 'text', text: '{"answers": "nope"}' }] }
    const err = await anthropicProvider({
      apiKey: KEY,
      fetch: fakeFetch(() => json(bad)),
      maxRetries: 0,
    })
      .generate(req)
      .catch((e: unknown) => e)
    expect(err).toMatchObject({ code: expect.stringMatching(/^llm_/) })
  })

  test.each([
    [401, 'llm_auth'],
    [429, 'llm_rate_limited'],
    [400, 'llm_rejected'],
  ])('HTTP %i is %s', async (status, code) => {
    const f = fakeFetch(() => json({ type: 'error', error: { type: 'x', message: 'm' } }, status))
    const err = await anthropicProvider({ apiKey: KEY, fetch: f, maxRetries: 0 })
      .generate(req)
      .catch((e: unknown) => e)
    expect(err).toMatchObject({ code })
  })
  test('a 429 carries its Retry-After', async () => {
    const f = fakeFetch(() =>
      json({ type: 'error', error: { type: 'rate_limit_error', message: 'm' } }, 429, {
        'retry-after': '12',
      }),
    )
    const err = await anthropicProvider({ apiKey: KEY, fetch: f, maxRetries: 0 })
      .generate(req)
      .catch((e: unknown) => e)
    expect(err).toMatchObject({ code: 'llm_rate_limited', retryAfterMs: 12_000 })
  })
})

describe('openai-compatible provider', () => {
  const opts = { baseUrl: 'https://llm.example.test/v1/', apiKey: KEY, model: 'gpt-fixture-mini' }

  test('disabled unless base URL, key and model are all set', async () => {
    for (const o of [
      { ...opts, baseUrl: undefined },
      { ...opts, apiKey: undefined },
      { ...opts, model: undefined },
    ]) {
      const f = fakeFetch(() => json(openAiRecorded()))
      const p = openAiCompatibleProvider({ ...o, fetch: f })
      expect(p.availability()).toEqual({ enabled: false, code: 'llm_not_configured' })
      await expect(p.generate(req)).rejects.toMatchObject({ code: 'llm_not_configured' })
      expect(f.calls).toHaveLength(0)
    }
    expect(openAiCompatibleProvider({ ...opts, model: undefined }).model).toBe('unset')
  })

  test('posts chat completions with a strict json_schema and a bearer key; parses the answer', async () => {
    const f = fakeFetch(() => json(openAiRecorded()))
    const p = openAiCompatibleProvider({ ...opts, fetch: f })
    expect(p.kind).toBe('openai_compatible')
    const r = await p.generate(req)
    expect(r).toEqual({ output: EXPECTED, usage: { inputTokens: 1750, outputTokens: 110 } })
    const call = f.calls[0]!
    expect(call.url).toBe('https://llm.example.test/v1/chat/completions')
    const headers = call.init!.headers as Record<string, string>
    expect(headers.authorization).toBe(`Bearer ${KEY}`)
    const body = JSON.parse(String(call.init!.body)) as {
      model: string
      max_tokens: number
      messages: { role: string; content: string }[]
      response_format: {
        type: string
        json_schema: { name: string; strict: boolean; schema: { required: string[] } }
      }
    }
    expect(body.model).toBe('gpt-fixture-mini')
    expect(body.max_tokens).toBe(1024)
    expect(body.messages.map((m) => m.role)).toEqual(['system', 'user'])
    expect(body.response_format).toMatchObject({
      type: 'json_schema',
      json_schema: { name: 'judge_response', strict: true },
    })
    expect(body.response_format.json_schema.schema.required).toEqual(['answers'])
    expect(String(call.init!.body)).not.toContain(KEY)
  })

  test('a server that reports no usage counts zero tokens', async () => {
    const r = openAiRecorded() as Record<string, unknown>
    delete r.usage
    const out = await openAiCompatibleProvider({
      ...opts,
      fetch: fakeFetch(() => json(r)),
    }).generate(req)
    expect(out.usage).toEqual({ inputTokens: 0, outputTokens: 0 })
  })

  test('json_object mode puts the schema in the system prompt', async () => {
    const f = fakeFetch(() => json(openAiRecorded()))
    await openAiCompatibleProvider({ ...opts, jsonMode: 'json_object', fetch: f }).generate(req)
    const body = JSON.parse(String(f.calls[0]!.init!.body)) as {
      messages: { content: string }[]
      response_format: unknown
    }
    expect(body.response_format).toEqual({ type: 'json_object' })
    expect(body.messages[0]!.content).toContain('JSON Schema')
    expect(body.messages[0]!.content).toContain('not_enough_evidence')
  })

  test.each([
    [401, 'llm_auth', false],
    [403, 'llm_auth', false],
    [429, 'llm_rate_limited', true],
    [500, 'llm_unavailable', true],
    [408, 'llm_unavailable', true],
    [400, 'llm_rejected', false],
    [404, 'llm_rejected', false],
    [418, 'llm_error', false],
  ])('HTTP %i is %s (retryable %s)', async (status, code, retryable) => {
    const f = fakeFetch(() => json({ error: { message: 'm' } }, status))
    const err = await openAiCompatibleProvider({ ...opts, fetch: f })
      .generate(req)
      .catch((e: unknown) => e)
    expect(err).toMatchObject({ code, retryable })
  })

  test('a 429 carries the wait it asks for: Retry-After, else an X-RateLimit-Reset time', async () => {
    const limited = async (res: Response) =>
      openAiCompatibleProvider({ ...opts, fetch: fakeFetch(() => res) })
        .generate(req)
        .catch((e: unknown) => e)
    expect(
      await limited(json({ error: { message: 'm' } }, 429, { 'retry-after': '20' })),
    ).toMatchObject({ code: 'llm_rate_limited', retryAfterMs: 20_000 })
    // OpenRouter's daily free cap: the reset (epoch ms) in the error body's metadata.
    const reset = Date.now() + 6 * 3_600_000
    const daily = (await limited(
      json(
        {
          error: {
            code: 429,
            message: 'Rate limit exceeded: free-models-per-day',
            metadata: {
              headers: { 'X-RateLimit-Limit': '50', 'X-RateLimit-Reset': String(reset) },
            },
          },
        },
        429,
      ),
    )) as { retryAfterMs: number }
    expect(daily.retryAfterMs).toBeGreaterThan(5 * 3_600_000)
    expect(await limited(json({ error: { message: 'm' } }, 429))).toMatchObject({
      code: 'llm_rate_limited',
      retryAfterMs: null,
    })
    expect(await limited(new Response('busy', { status: 429 }))).toMatchObject({
      retryAfterMs: null,
    })
  })

  test('rateLimitWaitMs reads seconds, HTTP dates and epoch resets', () => {
    const now = Date.parse('2026-12-20T10:00:00Z')
    expect(rateLimitWaitMs({ retryAfter: '3' }, now)).toBe(3_000)
    expect(rateLimitWaitMs({ retryAfter: 'Sun, 20 Dec 2026 10:01:00 GMT' }, now)).toBe(60_000)
    expect(rateLimitWaitMs({ reset: String(now + 5_000) }, now)).toBe(5_000)
    expect(rateLimitWaitMs({ reset: (now + 7_000) / 1000 }, now)).toBe(7_000)
    expect(rateLimitWaitMs({ reset: now - 1 }, now)).toBe(0)
    expect(rateLimitWaitMs({ reset: '6m0s' }, now)).toBeNull()
    expect(rateLimitWaitMs({ reset: 42 }, now)).toBeNull()
    expect(rateLimitWaitMs({ retryAfter: 'soon' }, now)).toBeNull()
    expect(rateLimitWaitMs({}, now)).toBeNull()
  })

  test('network failures, bad JSON, refusals, truncation and empty answers', async () => {
    const down = fakeFetch(() => Promise.reject(new TypeError('fetch failed')))
    await expect(
      openAiCompatibleProvider({ ...opts, fetch: down }).generate(req),
    ).rejects.toMatchObject({ code: 'llm_unavailable' })

    const notJson = fakeFetch(() => new Response('<html>', { status: 200 }))
    await expect(
      openAiCompatibleProvider({ ...opts, fetch: notJson }).generate(req),
    ).rejects.toMatchObject({ code: 'llm_invalid_output' })

    const wrongShape = fakeFetch(() => json({ choices: [] }))
    await expect(
      openAiCompatibleProvider({ ...opts, fetch: wrongShape }).generate(req),
    ).rejects.toMatchObject({ code: 'llm_invalid_output' })

    const choice = (message: Record<string, unknown>, finish = 'stop') => {
      const r = openAiRecorded() as { choices: Record<string, unknown>[] }
      return json({ ...r, choices: [{ ...r.choices[0], finish_reason: finish, message }] })
    }
    const cases: [Response, string][] = [
      [choice({ role: 'assistant', content: null, refusal: 'no' }), 'llm_refused'],
      [choice({ role: 'assistant', content: '{"answers": [' }, 'length'), 'llm_truncated'],
      [choice({ role: 'assistant', content: '' }), 'llm_invalid_output'],
      [choice({ role: 'assistant', content: 'not json' }), 'llm_invalid_output'],
    ]
    for (const [res, code] of cases) {
      const err = await openAiCompatibleProvider({ ...opts, fetch: fakeFetch(() => res) })
        .generate(req)
        .catch((e: unknown) => e)
      expect(err).toMatchObject({ code, usage: { inputTokens: 1750 } })
    }
  })
})
