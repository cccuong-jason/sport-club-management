import Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { CrawlError } from '../errors'
import { DEFAULT_MODEL, toCrawlError, withUsage } from '../extract/anthropic'
import type { LlmProvider, LlmRequest, LlmResult } from './provider'

/*
 * Anthropic Messages API behind LlmProvider: messages.parse with a structured output format
 * built from the caller's Zod schema, low effort (a judgement over short texts), the system
 * prompt cached (it is the same on every call). Errors map to the crawler's llm_* codes.
 */

export type AnthropicProviderOptions = {
  apiKey: string | undefined
  model?: string
  effort?: 'low' | 'medium' | 'high'
  maxRetries?: number
  /** For tests: a fetch that replays recorded API responses. */
  fetch?: typeof fetch
}

export function anthropicProvider(opts: AnthropicProviderOptions): LlmProvider {
  const model = opts.model ?? DEFAULT_MODEL
  let client: Anthropic | null = null
  const getClient = () => {
    if (!opts.apiKey) throw new CrawlError('llm_not_configured', false)
    client ??= new Anthropic({
      apiKey: opts.apiKey,
      maxRetries: opts.maxRetries ?? 2,
      ...(opts.fetch ? { fetch: opts.fetch } : {}),
    })
    return client
  }
  return {
    kind: 'anthropic',
    model,
    availability: () =>
      opts.apiKey ? { enabled: true } : { enabled: false, code: 'llm_not_configured' },
    async generate(req: LlmRequest): Promise<LlmResult> {
      const c = getClient()
      let msg
      try {
        msg = await c.messages.parse({
          model,
          max_tokens: req.maxOutputTokens,
          system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
          messages: [{ role: 'user', content: req.user }],
          output_config: { format: zodOutputFormat(req.schema), effort: opts.effort ?? 'low' },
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
      if (msg.stop_reason === 'max_tokens') {
        throw withUsage(new CrawlError('llm_truncated', false), usage)
      }
      if (msg.parsed_output === null || msg.parsed_output === undefined) {
        throw withUsage(new CrawlError('llm_invalid_output', false), usage)
      }
      return { output: msg.parsed_output, usage }
    },
  }
}
