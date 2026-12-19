import Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { CrawlError, rateLimitWaitMs, withRetryAfter } from '../errors'
import { PROMPT_VERSION, SYSTEM_PROMPT, userPrompt } from './prompt-v1'
import { ExtractedPage, type ExtractInput, type ExtractResult, type Extractor } from './types'

/*
 * LLM extraction with the Anthropic Messages API: Claude Haiku 5.5, structured
 * output constrained to ExtractedPage (validated again on our side), images as
 * base64 blocks for price boards. Without ANTHROPIC_API_KEY the extractor is
 * disabled with `extractor_not_configured`. The key is never logged.
 */

export const DEFAULT_MODEL = 'claude-haiku-5-5'

export type AnthropicExtractorOptions = {
  apiKey: string | undefined
  model?: string
  /** Output cap per call (structured JSON; thinking counts too). */
  maxOutputTokens?: number
  /** Page text beyond this is cut (and the cut is reported). */
  maxInputChars?: number
  effort?: 'low' | 'medium' | 'high'
  /** For tests: a fetch that replays recorded API responses. */
  fetch?: typeof fetch
  maxRetries?: number
}

/** "claude-haiku-5-5" -> "haiku-5.5", for extractor ids. */
export function modelTag(model: string): string {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d+))?/.exec(model)
  return m ? `${m[1]}-${m[2]}${m[3] ? `.${m[3]}` : ''}` : model
}

const IMAGE_MEDIA = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp'])

/** Rough upper bound per image; the API bills images by their pixel size. */
const TOKENS_PER_IMAGE = 1_600

export function anthropicExtractor(opts: AnthropicExtractorOptions): Extractor {
  const model = opts.model ?? DEFAULT_MODEL
  const maxOutputTokens = opts.maxOutputTokens ?? 4_096
  const maxInputChars = opts.maxInputChars ?? 30_000
  const id = `llm-${modelTag(model)}@${PROMPT_VERSION}`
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
        Math.ceil((SYSTEM_PROMPT.length + text.length) / 3) +
        images.length * TOKENS_PER_IMAGE +
        maxOutputTokens
      )
    },
    async extract(input): Promise<ExtractResult> {
      const c = getClient()
      const { text, images, truncated } = prepare(input)
      let msg
      try {
        msg = await c.messages.parse({
          model,
          max_tokens: maxOutputTokens,
          system: SYSTEM_PROMPT,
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
                  text: userPrompt({ url: input.url, text, imageCount: images.length }),
                },
              ],
            },
          ],
          output_config: { format: zodOutputFormat(ExtractedPage), effort: opts.effort ?? 'low' },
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
      if (msg.stop_reason === 'refusal')
        throw withUsage(new CrawlError('llm_refused', false), usage)
      if (msg.stop_reason === 'max_tokens')
        throw withUsage(new CrawlError('llm_truncated', false), usage)
      const parsed = ExtractedPage.safeParse(msg.parsed_output)
      if (!parsed.success) throw withUsage(new CrawlError('llm_invalid_output', false), usage)
      return { page: parsed.data, usage, truncated }
    },
  }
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
