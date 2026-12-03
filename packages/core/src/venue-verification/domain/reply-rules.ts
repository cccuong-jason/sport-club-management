import type { InquiryQuickReply } from '@scm/contract'
import rulesJson from '../../../config/inquiry-reply-rules.vi.json'
import { simplifyText } from '../../venue-truth/domain'
import type { InquiryReplyInterpreter, InterpretedReply } from './interpretation'

/*
 * Rules interpreter: quick-reply buttons map one to one; free text is matched against
 * accent-folded phrase lists in config/inquiry-reply-rules.vi.json (matching data, not
 * copy, kept out of code: ADR 0013). Longer phrases claim their span first; a phrase right
 * after a negation word is ignored. Contradictions (closed and open) are unclear: an
 * operator reads them. Prices and hours need the LLM interpreter in the worker.
 */

export const RULES_INTERPRETER = 'inquiry-rules-v1'

export type ReplyRules = {
  wrongNumberPhrases: string[]
  closedPhrases: string[]
  temporarilyClosedPhrases: string[]
  confirmPhrases: string[]
  negationWords: string[]
}

const FOLDED_PHRASE = /^[a-z0-9]+( [a-z0-9]+)*$/

/** Validates a rules file: non-empty lists of folded ASCII phrases. */
export function parseReplyRules(json: unknown): ReplyRules {
  const o = (json ?? {}) as Record<string, unknown>
  const list = (name: keyof ReplyRules): string[] => {
    const v = o[name]
    if (!Array.isArray(v) || v.length === 0) {
      throw new Error(`inquiry-reply-rules: ${name} must be a non-empty array`)
    }
    for (const e of v) {
      if (typeof e !== 'string' || !FOLDED_PHRASE.test(e)) {
        throw new Error(`inquiry-reply-rules: ${name} has an entry that is not folded ASCII`)
      }
    }
    return v as string[]
  }
  return {
    wrongNumberPhrases: list('wrongNumberPhrases'),
    closedPhrases: list('closedPhrases'),
    temporarilyClosedPhrases: list('temporarilyClosedPhrases'),
    confirmPhrases: list('confirmPhrases'),
    negationWords: list('negationWords'),
  }
}

export const DEFAULT_REPLY_RULES: ReplyRules = parseReplyRules(rulesJson)

type Kind = 'wrong_number' | 'closed' | 'temporarily_closed' | 'confirm'

/** Phrase hits in folded text, longest phrases first, overlapping spans claimed once. */
export function matchPhrases(text: string, rules: ReplyRules = DEFAULT_REPLY_RULES): Set<Kind> {
  const s = ` ${simplifyText(text)} `
  const all: { kind: Kind; phrase: string }[] = [
    ...rules.wrongNumberPhrases.map((phrase) => ({ kind: 'wrong_number' as const, phrase })),
    ...rules.closedPhrases.map((phrase) => ({ kind: 'closed' as const, phrase })),
    ...rules.temporarilyClosedPhrases.map((phrase) => ({
      kind: 'temporarily_closed' as const,
      phrase,
    })),
    ...rules.confirmPhrases.map((phrase) => ({ kind: 'confirm' as const, phrase })),
  ].sort((a, b) => b.phrase.length - a.phrase.length)
  const claimed: [number, number][] = []
  const found = new Set<Kind>()
  for (const { kind, phrase } of all) {
    const needle = ` ${phrase} `
    for (let at = s.indexOf(needle); at !== -1; at = s.indexOf(needle, at + 1)) {
      const start = at + 1
      const end = start + phrase.length
      if (claimed.some(([a, b]) => start < b && end > a)) continue
      claimed.push([start, end])
      const before = s.slice(0, start).trim().split(' ').pop() ?? ''
      // A wrong-number phrase already carries its own negation ("not the venue's number").
      if (kind !== 'wrong_number' && rules.negationWords.includes(before)) continue
      found.add(kind)
    }
  }
  return found
}

const QUICK: Record<InquiryQuickReply, InterpretedReply> = {
  confirm_open: {
    verdict: 'confirmed',
    answers: [{ field: 'status', value: 'open', confidence: 0.95 }],
    interpreter: RULES_INTERPRETER,
  },
  closed: {
    verdict: 'closed',
    answers: [{ field: 'status', value: 'closed', confidence: 0.95 }],
    interpreter: RULES_INTERPRETER,
  },
  temporarily_closed: {
    verdict: 'closed',
    answers: [{ field: 'status', value: 'temporarily_closed', confidence: 0.95 }],
    interpreter: RULES_INTERPRETER,
  },
  wrong_number: { verdict: 'wrong_number', answers: [], interpreter: RULES_INTERPRETER },
}

const FREE_TEXT_CONFIDENCE = 0.7

/** Interprets a reply by rules alone. Pure. */
export function interpretByRules(
  input: { text: string; quickReply: InquiryQuickReply | null },
  rules: ReplyRules = DEFAULT_REPLY_RULES,
): InterpretedReply {
  if (input.quickReply) {
    const q = QUICK[input.quickReply]
    return { ...q, answers: q.answers.map((a) => ({ ...a })) }
  }
  const hits = matchPhrases(input.text, rules)
  const unclear: InterpretedReply = {
    verdict: 'unclear',
    answers: [],
    interpreter: RULES_INTERPRETER,
  }
  if (hits.has('wrong_number')) {
    return hits.size === 1
      ? { verdict: 'wrong_number', answers: [], interpreter: RULES_INTERPRETER }
      : unclear
  }
  const closed = hits.has('closed')
  const temporary = hits.has('temporarily_closed')
  const open = hits.has('confirm')
  if ((closed || temporary) && open) return unclear
  if (closed || temporary) {
    return {
      verdict: 'closed',
      answers: [
        {
          field: 'status',
          value: closed ? 'closed' : 'temporarily_closed',
          confidence: FREE_TEXT_CONFIDENCE,
        },
      ],
      interpreter: RULES_INTERPRETER,
    }
  }
  if (open) {
    return {
      verdict: 'confirmed',
      answers: [{ field: 'status', value: 'open', confidence: FREE_TEXT_CONFIDENCE }],
      interpreter: RULES_INTERPRETER,
    }
  }
  return unclear
}

export function rulesReplyInterpreter(
  rules: ReplyRules = DEFAULT_REPLY_RULES,
): InquiryReplyInterpreter {
  return {
    id: RULES_INTERPRETER,
    interpret: async (ctx) => interpretByRules(ctx, rules),
  }
}
