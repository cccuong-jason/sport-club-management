import Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { AgentIntent, AgentSlot, venueOperatingStatus } from '@scm/contract'
import { z } from 'zod'
import type { Availability } from '../sources/types'
import { CrawlError } from '../errors'
import { DEFAULT_MODEL, modelTag, toCrawlError, withUsage } from './anthropic'
import {
  CONVERSATION_PROMPT_VERSION,
  CONVERSATION_SYSTEM_PROMPT,
  conversationUserPrompt,
} from './conversation-prompt-v1'

/*
 * Reads a venue's chat messages for the inquiry agent (ADR 0032) with the Anthropic
 * Messages API: Claude Haiku 5.5, structured output constrained to ConversationReading
 * (validated again here). Facts are raw strings as the venue wrote them; the worker maps
 * them through the same normalizers as crawled pages. Without ANTHROPIC_API_KEY the reader
 * is disabled with `extractor_not_configured`. The key is never logged.
 */

export const ConversationReading = z.object({
  intent: AgentIntent.describe('What the new messages mean, taken together'),
  venueStatus: venueOperatingStatus.nullable(),
  statusNotice: z.string().nullable().describe('The sentence about operating or closing'),
  pitchTypes: z.array(z.string()).describe('Pitch size mentions as written'),
  pitchCount: z.number().int().nullable(),
  prices: z.array(
    z.object({
      text: z.string().describe('The price statement verbatim'),
      pitch: z.string().nullable(),
      days: z.string().nullable(),
      time: z.string().nullable(),
      amount: z.string().describe('Amount with its unit as written, e.g. "650k/h"'),
    }),
  ),
  openingHours: z.string().nullable(),
  phones: z.array(z.string()).describe('Booking phone numbers exactly as written'),
  zalo: z.array(z.string()).describe('Zalo numbers or zalo.me links exactly as written'),
  declined: z.array(AgentSlot).describe('Topics the venue explicitly refused to answer'),
  confidence: z.number().describe('0 to 1'),
})
export type ConversationReading = z.infer<typeof ConversationReading>

export type ConversationLine = { author: 'venue' | 'agent' | 'owner'; text: string; at: string }

export type ConversationInput = {
  venueName: string
  history: readonly ConversationLine[]
  newMessages: readonly ConversationLine[]
  pendingSlots: readonly AgentSlot[]
}

export type ConversationResult = {
  reading: ConversationReading
  usage: { inputTokens: number; outputTokens: number }
}

export interface ConversationReader {
  /** Recorded on the observations, e.g. "llm-haiku-5.5@conversation-v1". */
  readonly id: string
  availability(): Availability
  read(input: ConversationInput): Promise<ConversationResult>
}

export type AnthropicConversationReaderOptions = {
  apiKey: string | undefined
  model?: string
  maxOutputTokens?: number
  /** History beyond this many lines is cut from the oldest end. */
  maxHistoryLines?: number
  /** One message longer than this is cut (chat messages are short; this bounds cost). */
  maxMessageChars?: number
  effort?: 'low' | 'medium' | 'high'
  /** For tests: a fetch that replays recorded API responses. */
  fetch?: typeof fetch
  maxRetries?: number
}

export function anthropicConversationReader(
  opts: AnthropicConversationReaderOptions,
): ConversationReader {
  const model = opts.model ?? DEFAULT_MODEL
  const maxOutputTokens = opts.maxOutputTokens ?? 2_048
  const maxHistoryLines = opts.maxHistoryLines ?? 20
  const maxMessageChars = opts.maxMessageChars ?? 1_000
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
  const cut = (l: ConversationLine): ConversationLine => ({
    ...l,
    text: l.text.length > maxMessageChars ? l.text.slice(0, maxMessageChars) : l.text,
  })

  return {
    id: `llm-${modelTag(model)}@${CONVERSATION_PROMPT_VERSION}`,
    availability: () =>
      opts.apiKey ? { enabled: true } : { enabled: false, code: 'extractor_not_configured' },
    async read(input) {
      const c = getClient()
      const text = conversationUserPrompt({
        venueName: input.venueName,
        history: input.history.slice(-maxHistoryLines).map(cut),
        newMessages: input.newMessages.map(cut),
        pendingSlots: input.pendingSlots,
      })
      let msg
      try {
        msg = await c.messages.parse({
          model,
          max_tokens: maxOutputTokens,
          system: CONVERSATION_SYSTEM_PROMPT,
          messages: [{ role: 'user', content: text }],
          output_config: {
            format: zodOutputFormat(ConversationReading),
            effort: opts.effort ?? 'low',
          },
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
      const parsed = ConversationReading.safeParse(msg.parsed_output)
      if (!parsed.success) throw withUsage(new CrawlError('llm_invalid_output', false), usage)
      return { reading: parsed.data, usage }
    },
  }
}
