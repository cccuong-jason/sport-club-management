import {
  AgentSlot,
  type AgentController,
  type AgentConversationStatus,
  type AgentHandoffReason,
  type AgentIntent,
  type AgentMessagePurpose,
  type AgentSlots,
} from '@scm/contract'
import type { InterpretedAnswer } from '../../venue-verification/domain/interpretation'
import type { AgentFragmentKey } from './catalog'
import { DEFAULT_INQUIRY_AGENT_CONFIG, type InquiryAgentConfig } from './config'
import { slotOfField, type AgentReading } from './reader'

/*
 * The conversation agent (ADR 0032): a pure state machine. Given the conversation's state
 * and a reading of the venue's new messages, decideAgentTurn() says what to record, what
 * to reply (catalog fragments only) and where the conversation goes next.
 *
 *   active --answer--> active (next questions) | completed (all settled, or closed venue)
 *     |  \--acknowledge / later--> active (no reply)
 *     |  \--off-script--> needs_human (polite template)      \--unclear--> needs_human
 *     |  \--wrong number--> wrong_number (apology)
 *     \--opt out (any open status)--> opted_out (one acknowledgement, permanent)
 *   no_reply --late message--> active;  needs_human / owner control: record facts only
 *   completed: record facts, honour an opt-out, nothing else
 *   opted_out, wrong_number, closed: nothing (the message is logged)
 */

export type AgentConversationState = {
  status: AgentConversationStatus
  controller: AgentController
  slots: AgentSlots
  askCounts: Partial<Record<AgentSlot, number>>
  questionTurns: number
  handoffReason: AgentHandoffReason | null
}

export type AgentReplyPlan = {
  purpose: AgentMessagePurpose
  fragments: AgentFragmentKey[]
}

export type AgentTurnDecision = {
  state: AgentConversationState
  /** Facts to record as observations (may be empty). */
  answers: InterpretedAnswer[]
  /** At most one reply, from the catalog. */
  reply: AgentReplyPlan | null
  /** Set when this turn hands the conversation to the owner. */
  handoff: AgentHandoffReason | null
  /** The venue asked not to be contacted: record it permanently. */
  optOut: boolean
  /** Finish the inquiry: with answers (closed_confirmed) or as a wrong number. */
  finishInquiry: 'answered' | 'wrong_number' | null
}

export const OFF_SCRIPT_INTENTS = [
  'who_are_you',
  'complaint',
  'sales_pitch',
  'money_or_deal',
  'question',
] as const satisfies readonly AgentIntent[]
type OffScript = (typeof OFF_SCRIPT_INTENTS)[number]

const isOffScript = (i: AgentIntent): i is OffScript =>
  (OFF_SCRIPT_INTENTS as readonly string[]).includes(i)

export const OPEN_CONVERSATION: readonly AgentConversationStatus[] = ['active', 'needs_human']
export const isOpenConversation = (s: AgentConversationStatus) => OPEN_CONVERSATION.includes(s)

const ASK_FRAGMENT: Record<AgentSlot, AgentFragmentKey> = {
  operating: 'ask.operating',
  pitch_types: 'ask.pitch_types',
  prices: 'ask.prices',
  opening_hours: 'ask.opening_hours',
  booking_contact: 'ask.booking_contact',
}

const OFF_SCRIPT_FRAGMENT: Record<OffScript, AgentFragmentKey> = {
  who_are_you: 'offscript.who_are_you',
  complaint: 'offscript.complaint',
  sales_pitch: 'offscript.sales_pitch',
  money_or_deal: 'offscript.money_or_deal',
  question: 'offscript.question',
}

export const emptyAgentSlots = (): AgentSlots =>
  Object.fromEntries(AgentSlot.options.map((s) => [s, 'open'])) as AgentSlots

/** Opens a conversation: the greeting and the first question. */
export function openAgentConversation(opener: 'first' | 'followup'): {
  state: AgentConversationState
  reply: AgentReplyPlan
} {
  const slots = { ...emptyAgentSlots(), operating: 'asked' as const }
  return {
    state: {
      status: 'active',
      controller: 'agent',
      slots,
      askCounts: { operating: 1 },
      questionTurns: 1,
      handoffReason: null,
    },
    reply: {
      purpose: 'opener',
      fragments: [opener === 'first' ? 'greeting.first' : 'greeting.followup', 'ask.operating'],
    },
  }
}

const isClosedStatus = (a: InterpretedAnswer) => a.field === 'status' && a.value !== 'open'

/** Slots answered by these facts. */
export function answeredSlots(answers: readonly InterpretedAnswer[]): Set<AgentSlot> {
  const out = new Set<AgentSlot>()
  for (const a of answers) {
    const s = slotOfField(a.field)
    if (s) out.add(s)
  }
  return out
}

const hasAnswered = (slots: AgentSlots) => Object.values(slots).includes('answered')

/**
 * The next turn. Pure: the repository applies the decision (observations, outbox,
 * opt-out, inquiry) in one transaction.
 */
export function decideAgentTurn(
  current: AgentConversationState,
  reading: AgentReading,
  cfg: InquiryAgentConfig = DEFAULT_INQUIRY_AGENT_CONFIG,
): AgentTurnDecision {
  const none = (state: AgentConversationState = current): AgentTurnDecision => ({
    state,
    answers: [],
    reply: null,
    handoff: null,
    optOut: false,
    finishInquiry: null,
  })
  const { status } = current
  if (status === 'opted_out' || status === 'wrong_number' || status === 'closed') return none()

  const answers = reading.answers
  const byAgent = current.controller === 'agent'

  if (reading.intent === 'opt_out') {
    return {
      state: { ...current, status: 'opted_out', handoffReason: 'opt_out' },
      answers,
      // The owner, when chatting, answers in person; the agent acknowledges otherwise.
      reply: byAgent ? { purpose: 'opt_out_ack', fragments: ['opt_out.ack'] } : null,
      handoff: 'opt_out',
      optOut: true,
      finishInquiry: null,
    }
  }

  // A late message after the reply window reopens the conversation.
  const state: AgentConversationState =
    status === 'no_reply' ? { ...current, status: 'active' } : { ...current }

  if (state.status === 'completed' || !byAgent || state.status === 'needs_human') {
    // Facts still count; the agent does not speak (finished, owner in control, or handed off).
    return { ...none(state), answers }
  }

  // From here: an active conversation the agent controls.
  if (reading.intent === 'wrong_number') {
    return {
      ...none({ ...state, status: 'wrong_number' }),
      reply: { purpose: 'wrong_number_ack', fragments: ['wrong_number.apology'] },
      finishInquiry: 'wrong_number',
    }
  }

  if (isOffScript(reading.intent)) {
    return {
      state: { ...state, status: 'needs_human', handoffReason: reading.intent },
      answers,
      reply: { purpose: 'offscript', fragments: [OFF_SCRIPT_FRAGMENT[reading.intent]] },
      handoff: reading.intent,
      optOut: false,
      finishInquiry: null,
    }
  }

  if (answers.length === 0) {
    if (reading.intent === 'acknowledge' || reading.intent === 'later') return none(state)
    // unclear, or an "answer" nothing could be taken from: the owner reads it.
    return {
      ...none({ ...state, status: 'needs_human', handoffReason: 'unclear' }),
      handoff: 'unclear',
    }
  }

  // Answers: settle the slots they cover and the ones the venue declined.
  const slots: AgentSlots = { ...state.slots }
  for (const s of answeredSlots(answers)) slots[s] = 'answered'
  for (const s of reading.declined) if (slots[s] !== 'answered') slots[s] = 'declined'
  // A slot asked as often as allowed without an answer is dropped.
  const askCounts = { ...state.askCounts }
  for (const s of AgentSlot.options) {
    if (slots[s] === 'asked' && (askCounts[s] ?? 0) >= cfg.conversation.maxAskPerSlot) {
      slots[s] = 'declined'
    }
  }
  const settled: AgentConversationState = { ...state, slots, askCounts }

  if (answers.some(isClosedStatus)) {
    return {
      ...none({ ...settled, status: 'completed' }),
      answers,
      reply: { purpose: 'closing', fragments: ['closing.venue_closed'] },
      finishInquiry: 'answered',
    }
  }

  const candidates = AgentSlot.options.filter(
    (s) =>
      slots[s] === 'open' ||
      (slots[s] === 'asked' && (askCounts[s] ?? 0) < cfg.conversation.maxAskPerSlot),
  )
  if (candidates.length === 0 || state.questionTurns >= cfg.conversation.maxQuestionTurns) {
    return {
      ...none({ ...settled, status: 'completed' }),
      answers,
      reply: { purpose: 'closing', fragments: ['closing.thanks'] },
      finishInquiry: 'answered',
    }
  }
  const ask = candidates.slice(0, cfg.conversation.questionsPerTurn)
  for (const s of ask) {
    slots[s] = 'asked'
    askCounts[s] = (askCounts[s] ?? 0) + 1
  }
  return {
    ...none({ ...settled, slots, askCounts, questionTurns: state.questionTurns + 1 }),
    answers,
    reply: { purpose: 'question', fragments: ['ack.thanks', ...ask.map((s) => ASK_FRAGMENT[s])] },
  }
}

/**
 * The venue went quiet in the middle of a conversation. With answers, the conversation
 * completes (no message: the venue already has an unanswered question). Without any, the
 * owner looks at it.
 */
export function staleAgentConversation(current: AgentConversationState): {
  state: AgentConversationState
  finishInquiry: 'answered' | null
  handoff: AgentHandoffReason | null
} {
  if (hasAnswered(current.slots)) {
    return { state: { ...current, status: 'completed' }, finishInquiry: 'answered', handoff: null }
  }
  return {
    state: { ...current, status: 'needs_human', handoffReason: 'stale_without_answers' },
    finishInquiry: null,
    handoff: 'stale_without_answers',
  }
}

/** Slots the agent asked and has no answer for yet (context for the reader). */
export function pendingAgentSlots(slots: AgentSlots): AgentSlot[] {
  return AgentSlot.options.filter((s) => slots[s] === 'asked')
}
