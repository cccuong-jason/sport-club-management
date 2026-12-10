import type { z } from 'zod'
import type { Availability } from '../sources/types'

/*
 * One interface for every LLM call (owner direction, 11 Dec 2026): two adapters, Anthropic
 * (default model claude-haiku-5-5) and any OpenAI-compatible chat completions endpoint
 * (base URL, key and model from env), so the owner can use whichever key he gets. Without a
 * key a provider is disabled with `llm_not_configured`; callers keep their deterministic
 * path. Keys are never logged, never put in a message or an error.
 *
 * Structured output only: the caller passes a Zod schema, the adapter asks the API to
 * follow it, and the caller validates the result again (the output is `unknown` here).
 */

export type LlmUsage = { inputTokens: number; outputTokens: number }

export type LlmRequest = {
  system: string
  user: string
  /** The answer's shape. Sent to the API as JSON Schema; validated again by the caller. */
  schema: z.ZodType
  /** A short identifier for the schema (OpenAI's json_schema.name). */
  schemaName: string
  maxOutputTokens: number
}

export type LlmResult = { output: unknown; usage: LlmUsage }

export type LlmProviderKind = 'anthropic' | 'openai_compatible'

export interface LlmProvider {
  readonly kind: LlmProviderKind
  readonly model: string
  availability(): Availability
  /** Throws a CrawlError (llm_*) that carries `usage` when tokens were spent. */
  generate(req: LlmRequest): Promise<LlmResult>
}
