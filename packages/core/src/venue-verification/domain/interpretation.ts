import type { InquiryChannel, InquiryQuickReply, ObservationField } from '@scm/contract'
import type { ReplyVerdict } from './inquiry-state'

/*
 * Reply interpretation port. Replies are free text (or a quick-reply button); an
 * interpreter turns them into a verdict and fact answers. Implementations: the rules
 * interpreter here (quick replies and clear phrases), and in the worker an adapter over
 * the crawler's Extractor (LLM) with its normalizers. Core never calls a model itself.
 */

export type ReplyContext = {
  text: string
  quickReply: InquiryQuickReply | null
  /** Facts the question asked about (from the template). */
  asks: readonly ObservationField[]
  venueName: string
  channel: InquiryChannel
  receivedAt: string
}

export type InterpretedAnswer = { field: ObservationField; value: unknown; confidence: number }

export type InterpretedReply = {
  verdict: ReplyVerdict
  answers: InterpretedAnswer[]
  /** Recorded as the observations' extractor, e.g. "inquiry-rules-v1". */
  interpreter: string
}

export interface InquiryReplyInterpreter {
  readonly id: string
  interpret(ctx: ReplyContext): Promise<InterpretedReply>
}

/** First interpreter with a decisive verdict wins; all unclear = the first one's answer. */
export function chainInterpreters(...list: InquiryReplyInterpreter[]): InquiryReplyInterpreter {
  if (list.length === 0) throw new Error('chainInterpreters needs at least one interpreter')
  return {
    id: list.map((i) => i.id).join('+'),
    async interpret(ctx) {
      let first: InterpretedReply | null = null
      for (const i of list) {
        const r = await i.interpret(ctx)
        if (r.verdict !== 'unclear') return r
        first ??= r
      }
      return first!
    },
  }
}

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0)

/**
 * The observations an interpreted reply makes, ready for the inquiry's venue:
 * - confirmed: its answers, `status: open` unless it said otherwise, and the contact that
 *   answered (the reply proves the Zalo/phone number reaches the venue);
 * - closed: its answers with `status` set to the closed value (closed by default);
 * - wrong_number / unclear: nothing.
 */
export function replyObservations(
  r: InterpretedReply,
  inquiry: { channel: InquiryChannel; recipient: string | null },
): InterpretedAnswer[] {
  if (r.verdict === 'wrong_number' || r.verdict === 'unclear') return []
  const answers = r.answers.map((a) => ({ ...a, confidence: clamp01(a.confidence) }))
  const status = answers.find((a) => a.field === 'status')
  if (r.verdict === 'closed') {
    if (!status || status.value === 'open') {
      return [
        ...answers.filter((a) => a.field !== 'status'),
        { field: 'status', value: 'closed', confidence: status?.confidence ?? 0.8 },
      ]
    }
    return answers
  }
  const out = status
    ? answers
    : [...answers, { field: 'status' as const, value: 'open', confidence: 0.8 }]
  if (inquiry.recipient) {
    const contactField: ObservationField = inquiry.channel === 'zalo' ? 'zalo' : 'phone'
    if (!out.some((a) => a.field === contactField)) {
      out.push({ field: contactField, value: inquiry.recipient, confidence: 1 })
    }
  }
  return out
}
