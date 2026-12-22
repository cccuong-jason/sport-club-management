import Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { CrawlError, rateLimitWaitMs, withRetryAfter } from '../errors'
import { DEFAULT_EXTRACTION_PROMPT, PROMPT_SPECS, type ExtractionPrompt } from './prompts'
import type { ExtractInput, ExtractResult, Extractor } from './types'

/*
 * LLM extraction with the Anthropic Messages API: the model is configurable (Claude Haiku 5.5
 * by default, Claude Opus 5.6 for the multi-sport crawl, ADR 0058), structured output
 * constrained to the prompt's schema (validated again on our side), images as base64 blocks
 * for price boards. Without ANTHROPIC_API_KEY the extractor is disabled with
 * `extractor_not_configured`. The key is never logged.
 *
 * No server-side fallback model on a refusal: every observation names the model that read the
 * page, so a refused page is counted (`llm_refused`) and left unread.
 */

export const DEFAULT_MODEL = 'claude-haiku-5-5'

export const LLM_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
export type LlmEffort = (typeof LLM_EFFORTS)[number]

export type AnthropicExtractorOptions = {
  apiKey: string | undefined
  model?: string
  /** Output cap per call (structured JSON; thinking counts too). */
  maxOutputTokens?: number
  /** Page text beyond this is cut (and the cut is reported). */
  maxInputChars?: number
  /** Thinking depth; more effort spends more of maxOutputTokens. Default low. */
  effort?: LlmEffort
  /** Which released prompt reads the page. Default prompt-v2. */
  prompt?: ExtractionPrompt
  /** For tests: a fetch that replays recorded API responses. */
  fetch?: typeof fetch
  maxRetries?: number
}

/**
 * For extractor ids: "claude-haiku-5-5" -> "haiku-5.5", and the same for a gateway's name of a
 * Claude model ("anthropic/claude-opus-5.6" -> "opus-5.6"). Other names keep their vendor.
 */
export function modelTag(model: string): string {
  const m = /^(?:anthropic\/)?claude-([a-z]+)-(\d+)(?:[-.](\d{1,2})(?!\d))?/.exec(model)
  return m ? `${m[1]}-${m[2]}${m[3] ? `.${m[3]}` : ''}` : model.replace(/[^\w.:-]/g, '_')
}

const IMAGE_MEDIA = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp'])

/** Rough upper bound per image; the API bills images by their pixel size. */
const TOKENS_PER_IMAGE = 1_600

export function anthropicExtractor(opts: AnthropicExtractorOptions): Extractor {
  const model = opts.model ?? DEFAULT_MODEL
  const maxOutputTokens = opts.maxOutputTokens ?? 4_096
  const maxInputChars = opts.maxInputChars ?? 30_000
  const spec = PROMPT_SPECS[opts.prompt ?? DEFAULT_EXTRACTION_PROMPT]
  const id = `llm-${modelTag(model)}@${spec.version}`
  let client: Anthropic | null = null
  const getClient = () => {
    if (!opts.apiKey) throw new CrawlError('extractor_not_configured', false)
    client ??= new Anthropic({
      apiKey: opts.apiKey,
      maxRetries: opts.maxRetries ?? 2,
      ...(opts.fetch ? { fetch: opts.fetch } : {}),
    })
    return client
  }

  const prepare = (input: ExtractInput) => {
    const truncated = input.text.length > maxInputChars
    const text = truncated ? input.text.slice(0, maxInputChars) : input.text
    const images = input.images.filter((i) => IMAGE_MEDIA.has(i.mediaType))
    return { text, images, truncated }
  }

  return {
    id,
    availability: () =>
      opts.apiKey ? { enabled: true } : { enabled: false, code: 'extractor_not_configured' },
    estimateTokens(input) {
      const { text, images } = prepare(input)
      // ~3 characters per token for Vietnamese text, plus prompt, images and the output cap.
      return (
        Math.ceil((spec.system.length + text.length) / 3) +
        images.length * TOKENS_PER_IMAGE +
        maxOutputTokens
      )
    },
    async extract(input): Promise<ExtractResult> {
      const c = getClient()
      const { text, images, truncated } = prepare(input)
      let msg
      try {
        msg = await c.messages.create({
          model,
          max_tokens: maxOutputTokens,
          system: spec.system,
          messages: [
            {
              role: 'user',
              content: [
                ...images.map((img) => ({
                  type: 'image' as const,
                  source: {
                    type: 'base64' as const,
                    media_type: img.mediaType as
                      'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp',
                    data: img.base64,
                  },
                })),
                {
                  type: 'text' as const,
                  text: spec.user({ url: input.url, text, imageCount: images.length }),
                },
              ],
            },
          ],
          output_config: { format: zodOutputFormat(spec.schema), effort: opts.effort ?? 'low' },
        })
      } catch (e) {
        throw toCrawlError(e)
      }
      const usage = {
        inputTokens:
          msg.usage.input_tokens +
          (msg.usage.cache_creation_input_tokens ?? 0) +
          (msg.usage.cache_read_input_tokens ?? 0),
        outputTokens: msg.usage.output_tokens,
      }
      const stopped = stopError(msg.stop_reason)
      if (stopped) throw withUsage(stopped, usage)
      const page = spec.read(jsonAnswer(msg.content))
      if (!page) throw withUsage(new CrawlError('llm_invalid_output', false), usage)
      return { page, usage, truncated }
    },
  }
}

/**
 * The JSON of a structured answer, or undefined. Read here and not by the SDK's parse(), which
 * throws on broken JSON and takes the token usage with it.
 */
export function jsonAnswer(content: readonly { type: string }[]): unknown {
  const text = content
    .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
    .map((b) => b.text)
    .join('')
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

/**
 * The error of an answer that ended early, or null. `schema_enforcement_failed` (the 5.6
 * models; newer than the SDK's type) means the output does not follow the schema and must be
 * thrown away; the same request can succeed, so it is retryable.
 */
export function stopError(stopReason: string | null): CrawlError | null {
  if (stopReason === 'refusal') return new CrawlError('llm_refused', false)
  if (stopReason === 'max_tokens') return new CrawlError('llm_truncated', false)
  if (stopReason === 'schema_enforcement_failed') return new CrawlError('llm_schema_failed', true)
  return null
}

/** Usage travels with errors so the run budget is still charged for failed calls. */
export type UsageCarrier = { usage?: { inputTokens: number; outputTokens: number } }

export function withUsage(e: CrawlError, usage: { inputTokens: number; outputTokens: number }) {
  return Object.assign(e, { usage }) as CrawlError & UsageCarrier
}

export function toCrawlError(e: unknown): CrawlError {
  if (e instanceof CrawlError) return e
  if (e instanceof Anthropic.RateLimitError) {
    const headers = e.headers as { get(name: string): string | null } | undefined
    return withRetryAfter(
      new CrawlError('llm_rate_limited', true),
      rateLimitWaitMs({ retryAfter: headers?.get?.('retry-after') ?? null }),
    )
  }
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
    return new CrawlError('llm_auth', false)
  }
  if (e instanceof Anthropic.BadRequestError) return new CrawlError('llm_rejected', false)
  if (e instanceof Anthropic.InternalServerError) return new CrawlError('llm_unavailable', true)
  if (e instanceof Anthropic.APIConnectionError) return new CrawlError('llm_unavailable', true)
  if (e instanceof Anthropic.APIError && (e.status === 529 || e.status === 408)) {
    return new CrawlError('llm_unavailable', true)
  }
  if (e instanceof Anthropic.APIError) return new CrawlError('llm_error', false)
  if (e instanceof Error && e.name === 'AnthropicError')
    return new CrawlError('llm_invalid_output', false)
  return new CrawlError('llm_error', false)
}
