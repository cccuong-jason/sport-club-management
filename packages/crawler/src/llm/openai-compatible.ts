import { z } from 'zod'
import { CrawlError, rateLimitWaitMs, withRetryAfter } from '../errors'
import { withUsage } from '../extract/anthropic'
import type { LlmProvider, LlmRequest, LlmResult } from './provider'

/*
 * Any OpenAI-compatible chat completions endpoint (OpenAI, a gateway, a local server) behind
 * LlmProvider: POST {baseUrl}/chat/completions with a bearer key, the caller's schema as
 * `response_format` (`json_schema`, strict; or `json_object` for servers that only know that,
 * with the schema in the system prompt). The answer's JSON is parsed here and validated again
 * by the caller. Timeouts and retries are the caller's queue's; one request, one answer.
 */

export type OpenAiCompatibleOptions = {
  baseUrl: string | undefined
  apiKey: string | undefined
  model: string | undefined
  jsonMode?: 'json_schema' | 'json_object'
  timeoutMs?: number
  fetch?: typeof fetch
}

const Completion = z.object({
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullable().optional(),
        message: z.object({
          content: z.string().nullable().optional(),
          refusal: z.string().nullable().optional(),
        }),
      }),
    )
    .min(1),
  usage: z
    .object({
      prompt_tokens: z.number().int().nonnegative(),
      completion_tokens: z.number().int().nonnegative(),
    })
    .optional(),
})

function statusError(status: number): CrawlError {
  if (status === 401 || status === 403) return new CrawlError('llm_auth', false)
  if (status === 429) return new CrawlError('llm_rate_limited', true)
  if (status === 408 || status >= 500) return new CrawlError('llm_unavailable', true)
  if (status === 400 || status === 404 || status === 422)
    return new CrawlError('llm_rejected', false)
  return new CrawlError('llm_error', false)
}

/** OpenRouter puts the provider's rate-limit headers in the error body's metadata. */
const RateLimitBody = z.object({
  error: z.object({
    metadata: z
      .object({ headers: z.record(z.string(), z.unknown()).optional() })
      .optional()
      .nullable(),
  }),
})

/** The wait a 429 answer asks for (Retry-After, or an X-RateLimit-Reset time), or null. */
async function rateLimitHint(res: Response): Promise<number | null> {
  let bodyReset: unknown = null
  try {
    const body = RateLimitBody.safeParse(await res.json())
    const headers = body.success ? body.data.error.metadata?.headers : undefined
    if (headers) {
      const key = Object.keys(headers).find((k) => k.toLowerCase() === 'x-ratelimit-reset')
      bodyReset = key ? headers[key] : null
    }
  } catch {
    // Not JSON: the headers alone decide.
  }
  return rateLimitWaitMs({
    retryAfter: res.headers.get('retry-after'),
    reset: res.headers.get('x-ratelimit-reset') ?? bodyReset,
  })
}

export function openAiCompatibleProvider(opts: OpenAiCompatibleOptions): LlmProvider {
  const configured = Boolean(opts.baseUrl && opts.apiKey && opts.model)
  const doFetch = opts.fetch ?? fetch
  const mode = opts.jsonMode ?? 'json_schema'
  return {
    kind: 'openai_compatible',
    model: opts.model ?? 'unset',
    availability: () =>
      configured ? { enabled: true } : { enabled: false, code: 'llm_not_configured' },
    async generate(req: LlmRequest): Promise<LlmResult> {
      if (!configured) throw new CrawlError('llm_not_configured', false)
      const schema = z.toJSONSchema(req.schema, { target: 'draft-7' })
      const system =
        mode === 'json_object'
          ? `${req.system}\n\nAnswer with one JSON object that follows this JSON Schema:\n${JSON.stringify(schema)}`
          : req.system
      const body = {
        model: opts.model,
        max_tokens: req.maxOutputTokens,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: req.user },
        ],
        response_format:
          mode === 'json_object'
            ? { type: 'json_object' }
            : { type: 'json_schema', json_schema: { name: req.schemaName, schema, strict: true } },
      }
      const url = `${opts.baseUrl!.replace(/\/+$/, '')}/chat/completions`
      let res: Response
      try {
        res = await doFetch(url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${opts.apiKey}`,
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(opts.timeoutMs ?? 120_000),
        })
      } catch {
        throw new CrawlError('llm_unavailable', true)
      }
      if (res.status === 429) throw withRetryAfter(statusError(429), await rateLimitHint(res))
      if (!res.ok) throw statusError(res.status)
      let json: unknown
      try {
        json = await res.json()
      } catch {
        throw new CrawlError('llm_invalid_output', false)
      }
      const parsed = Completion.safeParse(json)
      if (!parsed.success) throw new CrawlError('llm_invalid_output', false)
      const usage = {
        inputTokens: parsed.data.usage?.prompt_tokens ?? 0,
        outputTokens: parsed.data.usage?.completion_tokens ?? 0,
      }
      const choice = parsed.data.choices[0]!
      if (choice.message.refusal) throw withUsage(new CrawlError('llm_refused', false), usage)
      if (choice.finish_reason === 'length') {
        throw withUsage(new CrawlError('llm_truncated', false), usage)
      }
      const content = choice.message.content
      if (!content) throw withUsage(new CrawlError('llm_invalid_output', false), usage)
      try {
        return { output: JSON.parse(content) as unknown, usage }
      } catch {
        throw withUsage(new CrawlError('llm_invalid_output', false), usage)
      }
    },
  }
}
