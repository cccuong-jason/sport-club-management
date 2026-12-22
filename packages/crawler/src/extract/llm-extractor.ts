import { CrawlError } from '../errors'
import type { LlmProvider } from '../llm/provider'
import { modelTag, withUsage } from './anthropic'
import { DEFAULT_EXTRACTION_PROMPT, PROMPT_SPECS, type ExtractionPrompt } from './prompts'
import type { ExtractInput, ExtractResult, Extractor } from './types'

/*
 * Extraction through any LlmProvider (ADR 0058): the way an OpenAI-compatible endpoint
 * (OpenRouter, a gateway) reads pages. Text only: LlmRequest carries no images, so a price
 * board that is a picture is read by the Anthropic extractor alone.
 */

export type LlmExtractorOptions = {
  provider: LlmProvider
  prompt?: ExtractionPrompt
  maxOutputTokens?: number
  maxInputChars?: number
}

export function llmExtractor(opts: LlmExtractorOptions): Extractor {
  const spec = PROMPT_SPECS[opts.prompt ?? DEFAULT_EXTRACTION_PROMPT]
  const maxOutputTokens = opts.maxOutputTokens ?? 4_096
  const maxInputChars = opts.maxInputChars ?? 30_000
  const cut = (input: ExtractInput) => input.text.slice(0, maxInputChars)
  return {
    id: `llm-${modelTag(opts.provider.model)}@${spec.version}`,
    availability: () =>
      opts.provider.availability().enabled
        ? { enabled: true }
        : { enabled: false, code: 'extractor_not_configured' },
    estimateTokens: (input) =>
      Math.ceil((spec.system.length + cut(input).length) / 3) + maxOutputTokens,
    async extract(input): Promise<ExtractResult> {
      const { output, usage } = await opts.provider.generate({
        system: spec.system,
        user: spec.user({ url: input.url, text: cut(input), imageCount: 0 }),
        schema: spec.schema,
        schemaName: spec.schemaName,
        maxOutputTokens,
      })
      const page = spec.read(output)
      if (!page) throw withUsage(new CrawlError('llm_invalid_output', false), usage)
      return { page, usage, truncated: input.text.length > maxInputChars }
    },
  }
}
