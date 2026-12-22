import type { z } from 'zod'
import * as v1 from './prompt-v1'
import * as v2 from './prompt-v2'
import { ExtractedPage, type ReadPage } from './types'

/*
 * The released extraction prompts. Each has its own output schema and reads into the one shape
 * the mapping step knows. v2 (every sport, ADR 0058) is the default; v1 (football) stays for
 * comparisons and as the way back.
 */

export const EXTRACTION_PROMPTS = ['prompt-v1', 'prompt-v2'] as const
export type ExtractionPrompt = (typeof EXTRACTION_PROMPTS)[number]
export const DEFAULT_EXTRACTION_PROMPT: ExtractionPrompt = 'prompt-v2'

export type PromptSpec = {
  version: ExtractionPrompt
  system: string
  user: typeof v1.userPrompt
  schema: z.ZodType
  schemaName: string
  /** Validates a model's answer; null when it does not follow the schema. */
  read(output: unknown): ReadPage | null
}

export const PROMPT_SPECS: Record<ExtractionPrompt, PromptSpec> = {
  'prompt-v1': {
    version: 'prompt-v1',
    system: v1.SYSTEM_PROMPT,
    user: v1.userPrompt,
    schema: ExtractedPage,
    schemaName: 'venue_page',
    read(output) {
      const r = ExtractedPage.safeParse(output)
      return r.success ? r.data : null
    },
  },
  'prompt-v2': {
    version: 'prompt-v2',
    system: v2.SYSTEM_PROMPT,
    user: v2.userPrompt,
    schema: v2.ExtractedPageV2,
    schemaName: 'venue_page_v2',
    read(output) {
      const r = v2.ExtractedPageV2.safeParse(output)
      return r.success ? v2.toReadPage(r.data) : null
    },
  },
}
