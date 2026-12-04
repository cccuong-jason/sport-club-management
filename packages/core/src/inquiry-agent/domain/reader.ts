import type { AgentIntent, AgentSlot, ObservationField } from '@scm/contract'
import rulesJson from '../../../config/inquiry-agent-rules.vi.json'
import { simplifyText } from '../../venue-truth/domain'
import type { InterpretedAnswer } from '../../venue-verification/domain/interpretation'
import {
  DEFAULT_REPLY_RULES,
  matchPhrases,
  type ReplyRules,
} from '../../venue-verification/domain/reply-rules'

/*
 * Reading a venue's messages (ADR 0032). A reader turns the venue's new messages, in the
 * context of the conversation, into one intent, the facts it stated and the questions it
 * declined. Implementations: the rules reader here (deterministic, always on), and in the
 * worker an adapter over the crawler's LLM conversation reader. Core never calls a model.
 * A reader never writes what the agent sends: replies come from the catalog only.
 */

export type AgentTurnLine = {
  author: 'venue' | 'agent' | 'owner'
  text: string
  at: string
}

export type AgentReadContext = {
  venueName: string
  /** Earlier messages of the conversation, oldest first (context only). */
  history: readonly AgentTurnLine[]
  /** The venue's messages not read yet, oldest first. */
  newMessages: readonly AgentTurnLine[]
  /** Slots the agent asked and has no answer for yet. */
  pendingSlots: readonly AgentSlot[]
}

export type AgentReading = {
  intent: AgentIntent
  /** Facts in the observation shape of their field (normalized, validated later). */
  answers: InterpretedAnswer[]
  declined: AgentSlot[]
  /** Recorded as the observations' extractor, e.g. "agent-rules-v1". */
  reader: string
}

export interface AgentReader {
  readonly id: string
  /**
   * Reads one turn. Returns null when the reader is not available (no API key): the next
   * reader decides. Throws on an outage: the turn stays unread and is retried later.
   */
  read(ctx: AgentReadContext): Promise<AgentReading | null>
}

/** Which observation fields answer which slot. */
export const AGENT_SLOT_FIELDS: Record<AgentSlot, readonly ObservationField[]> = {
  operating: ['status'],
  pitch_types: ['pitch_types', 'pitch_count'],
  prices: ['price'],
  opening_hours: ['opening_hours'],
  booking_contact: ['phone', 'zalo'],
}

/** The slot a field answers, if any. */
export function slotOfField(field: ObservationField): AgentSlot | null {
  for (const [slot, fields] of Object.entries(AGENT_SLOT_FIELDS)) {
    if (fields.includes(field)) return slot as AgentSlot
  }
  return null
}

export const AGENT_RULES_READER = 'agent-rules-v1'

export type AgentRules = {
  optOutPhrases: string[]
  acknowledgePhrases: string[]
  laterPhrases: string[]
}

const FOLDED_PHRASE = /^[a-z0-9]+( [a-z0-9]+)*$/

export function parseAgentRules(json: unknown): AgentRules {
  const o = (json ?? {}) as Record<string, unknown>
  const list = (name: keyof AgentRules): string[] => {
    const v = o[name]
    if (!Array.isArray(v) || v.length === 0) {
      throw new Error(`inquiry-agent-rules: ${name} must be a non-empty array`)
    }
    for (const e of v) {
      if (typeof e !== 'string' || !FOLDED_PHRASE.test(e)) {
        throw new Error(`inquiry-agent-rules: ${name} has an entry that is not folded ASCII`)
      }
    }
    return v as string[]
  }
  return {
    optOutPhrases: list('optOutPhrases'),
    acknowledgePhrases: list('acknowledgePhrases'),
    laterPhrases: list('laterPhrases'),
  }
}

export const DEFAULT_AGENT_RULES: AgentRules = parseAgentRules(rulesJson)

const contains = (folded: string, phrase: string) => ` ${folded} `.includes(` ${phrase} `)

/** True when any opt-out phrase occurs in the text (accent-folded). */
export function hasOptOutPhrase(text: string, rules: AgentRules = DEFAULT_AGENT_RULES): boolean {
  const folded = simplifyText(text)
  return rules.optOutPhrases.some((p) => contains(folded, p))
}

const FREE_TEXT_CONFIDENCE = 0.7

/**
 * Reads venue messages by rules alone. Pure. Opt-out first, then wrong number, then a
 * clear open or closed statement, then a bare acknowledgement or "later"; anything else
 * is unclear (the owner reads it, or the LLM reader when there is one).
 */
export function readByRules(
  messages: readonly string[],
  rules: AgentRules = DEFAULT_AGENT_RULES,
  replyRules: ReplyRules = DEFAULT_REPLY_RULES,
): AgentReading {
  const text = messages.join('\n')
  const base = { answers: [], declined: [], reader: AGENT_RULES_READER }
  if (hasOptOutPhrase(text, rules)) return { ...base, intent: 'opt_out' }
  const hits = matchPhrases(text, replyRules)
  if (hits.has('wrong_number')) {
    return { ...base, intent: hits.size === 1 ? 'wrong_number' : 'unclear' }
  }
  const closed = hits.has('closed')
  const temporary = hits.has('temporarily_closed')
  const open = hits.has('confirm')
  if ((closed || temporary) && open) return { ...base, intent: 'unclear' }
  if (closed || temporary || open) {
    const value = closed ? 'closed' : temporary ? 'temporarily_closed' : 'open'
    return {
      ...base,
      intent: 'answer',
      answers: [{ field: 'status', value, confidence: FREE_TEXT_CONFIDENCE }],
    }
  }
  const whole = messages.map((m) => simplifyText(m)).filter((m) => m !== '')
  if (whole.length > 0 && whole.every((m) => rules.acknowledgePhrases.includes(m))) {
    return { ...base, intent: 'acknowledge' }
  }
  if (whole.length > 0 && whole.every((m) => rules.laterPhrases.includes(m))) {
    return { ...base, intent: 'later' }
  }
  return { ...base, intent: 'unclear' }
}

export function rulesAgentReader(
  rules: AgentRules = DEFAULT_AGENT_RULES,
  replyRules: ReplyRules = DEFAULT_REPLY_RULES,
): AgentReader {
  return {
    id: AGENT_RULES_READER,
    read: async (ctx) =>
      readByRules(
        ctx.newMessages.map((m) => m.text),
        rules,
        replyRules,
      ),
  }
}

/**
 * Rules first, then the model. The rules' opt-out always wins (a "stop" is never missed
 * because the model read it otherwise), and so does the model's opt-out. Otherwise the
 * model decides when it is available; without it, the rules' reading stands.
 */
export function combineAgentReaders(rules: AgentReader, model: AgentReader | null): AgentReader {
  return {
    id: model ? `${rules.id}+${model.id}` : rules.id,
    async read(ctx) {
      const byRules = await rules.read(ctx)
      if (!byRules) throw new Error('The rules reader always answers')
      if (byRules.intent === 'opt_out' || !model) return byRules
      const byModel = await model.read(ctx)
      if (!byModel) return byRules
      return byModel
    },
  }
}
