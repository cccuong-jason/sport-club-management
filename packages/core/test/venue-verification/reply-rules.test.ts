import { describe, expect, test } from 'vitest'
import {
  DEFAULT_REPLY_RULES,
  RULES_INTERPRETER,
  chainInterpreters,
  interpretByRules,
  matchPhrases,
  parseReplyRules,
  replyObservations,
  rulesReplyInterpreter,
  type InquiryReplyInterpreter,
  type InterpretedReply,
  type ReplyContext,
} from '../../src/venue-verification/domain'

// Accented replies are built from code points so this file stays ASCII (ADR 0013):
// `{e2}` is U+00E2.
const fromCodePoints = (s: string) =>
  s.replace(/\{([0-9a-f]+)\}/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
const ACCENTED_CLOSED = fromCodePoints('S{e2}n {111}{e3} {111}{f3}ng c{1eed}a r{1ed3}i') // "the pitch has closed"
const ACCENTED_OPEN = fromCodePoints(
  'D{1ea1} s{e2}n v{1eab}n ho{1ea1}t {111}{1ed9}ng b{ec}nh th{1b0}{1edd}ng',
) // "the pitch still operates normally"

const ctx = (text: string, quickReply: ReplyContext['quickReply'] = null): ReplyContext => ({
  text,
  quickReply,
  asks: ['status'],
  venueName: 'Pitch A',
  channel: 'zalo',
  receivedAt: '2026-12-03T05:00:00.000Z',
})

describe('rules file', () => {
  test('ships valid folded phrase lists', () => {
    expect(DEFAULT_REPLY_RULES.closedPhrases.length).toBeGreaterThan(3)
    for (const list of Object.values(DEFAULT_REPLY_RULES)) {
      for (const p of list) expect(p).toMatch(/^[a-z0-9]+( [a-z0-9]+)*$/)
    }
  })
  test('rejects missing, empty or unfolded lists', () => {
    const ok = { ...DEFAULT_REPLY_RULES }
    expect(parseReplyRules(ok)).toEqual(ok)
    expect(() => parseReplyRules(null)).toThrow(/wrongNumberPhrases/)
    expect(() => parseReplyRules({ ...ok, closedPhrases: [] })).toThrow(/closedPhrases/)
    expect(() => parseReplyRules({ ...ok, confirmPhrases: ['Van Mo'] })).toThrow(/not folded/)
    expect(() => parseReplyRules({ ...ok, negationWords: [3] })).toThrow(/not folded/)
  })
})

describe('phrase matching', () => {
  test('accent folding', () => {
    expect([...matchPhrases(ACCENTED_CLOSED)]).toEqual(['closed'])
    expect([...matchPhrases(ACCENTED_OPEN)]).toEqual(['confirm'])
  })
  test('longest phrase claims its span ("no longer operating" is not "operating")', () => {
    expect([...matchPhrases('san khong con hoat dong nua')]).toEqual(['closed'])
  })
  test('negation cancels a phrase', () => {
    expect([...matchPhrases('san khong dong cua dau')]).toEqual([])
    expect([...matchPhrases('chua dong cua')]).toEqual([])
  })
  test('wrong-number phrases carry their own negation', () => {
    expect([...matchPhrases('day khong phai san bong')]).toEqual(['wrong_number'])
  })
  test('whole words only', () => {
    expect([...matchPhrases('xdong cuaz')]).toEqual([])
  })
})

describe('interpretByRules', () => {
  test('quick replies map one to one', () => {
    expect(interpretByRules({ text: '', quickReply: 'confirm_open' })).toEqual({
      verdict: 'confirmed',
      answers: [{ field: 'status', value: 'open', confidence: 0.95 }],
      interpreter: RULES_INTERPRETER,
    })
    expect(interpretByRules({ text: '', quickReply: 'closed' }).answers[0]!.value).toBe('closed')
    expect(interpretByRules({ text: '', quickReply: 'temporarily_closed' }).answers[0]!.value).toBe(
      'temporarily_closed',
    )
    expect(interpretByRules({ text: 'van hoat dong', quickReply: 'wrong_number' }).verdict).toBe(
      'wrong_number',
    )
  })
  test('quick reply answers are copies (callers may mutate them)', () => {
    const a = interpretByRules({ text: '', quickReply: 'closed' })
    a.answers[0]!.confidence = 0
    expect(interpretByRules({ text: '', quickReply: 'closed' }).answers[0]!.confidence).toBe(0.95)
  })
  test('free text', () => {
    expect(interpretByRules({ text: ACCENTED_CLOSED, quickReply: null })).toEqual({
      verdict: 'closed',
      answers: [{ field: 'status', value: 'closed', confidence: 0.7 }],
      interpreter: RULES_INTERPRETER,
    })
    expect(
      interpretByRules({ text: 'dang sua chua san', quickReply: null }).answers[0]!.value,
    ).toBe('temporarily_closed')
    expect(interpretByRules({ text: ACCENTED_OPEN, quickReply: null }).verdict).toBe('confirmed')
    expect(interpretByRules({ text: 'nham so roi', quickReply: null }).verdict).toBe('wrong_number')
  })
  test('closed wins over temporarily closed when both appear', () => {
    expect(
      interpretByRules({ text: 'tam nghi roi sang nhuong luon', quickReply: null }).answers[0]!
        .value,
    ).toBe('closed')
  })
  test('contradictions and noise are unclear', () => {
    expect(
      interpretByRules({ text: 'dong cua roi, van hoat dong', quickReply: null }).verdict,
    ).toBe('unclear')
    expect(interpretByRules({ text: 'nham so, dong cua roi', quickReply: null }).verdict).toBe(
      'unclear',
    )
    expect(interpretByRules({ text: 'gia 500k', quickReply: null }).verdict).toBe('unclear')
    expect(interpretByRules({ text: '', quickReply: null }).verdict).toBe('unclear')
  })
  test('interpreter wrapper', async () => {
    const i = rulesReplyInterpreter()
    expect(i.id).toBe(RULES_INTERPRETER)
    expect((await i.interpret(ctx(ACCENTED_CLOSED))).verdict).toBe('closed')
  })
})

describe('chainInterpreters', () => {
  const fixed = (id: string, r: Partial<InterpretedReply>): InquiryReplyInterpreter => ({
    id,
    interpret: async () => ({ verdict: 'unclear', answers: [], interpreter: id, ...r }),
  })
  test('first decisive wins', async () => {
    const c = chainInterpreters(
      fixed('a', {}),
      fixed('b', { verdict: 'confirmed' }),
      fixed('c', { verdict: 'closed' }),
    )
    expect(c.id).toBe('a+b+c')
    expect((await c.interpret(ctx('x'))).interpreter).toBe('b')
  })
  test('all unclear returns the first', async () => {
    const c = chainInterpreters(fixed('a', {}), fixed('b', {}))
    expect((await c.interpret(ctx('x'))).interpreter).toBe('a')
  })
  test('needs one interpreter', () => {
    expect(() => chainInterpreters()).toThrow()
  })
})

describe('replyObservations', () => {
  const zalo = { channel: 'zalo' as const, recipient: '+84912345678' }
  const r = (
    verdict: InterpretedReply['verdict'],
    answers: InterpretedReply['answers'] = [],
  ): InterpretedReply => ({
    verdict,
    answers,
    interpreter: 'x',
  })
  test('nothing for wrong number or unclear', () => {
    expect(
      replyObservations(
        r('wrong_number', [{ field: 'status', value: 'open', confidence: 1 }]),
        zalo,
      ),
    ).toEqual([])
    expect(replyObservations(r('unclear'), zalo)).toEqual([])
  })
  test('confirmed adds status open and the contact that answered', () => {
    expect(replyObservations(r('confirmed'), zalo)).toEqual([
      { field: 'status', value: 'open', confidence: 0.8 },
      { field: 'zalo', value: '+84912345678', confidence: 1 },
    ])
    expect(
      replyObservations(r('confirmed'), { channel: 'sms', recipient: '+84912345678' })[1]!.field,
    ).toBe('phone')
    expect(
      replyObservations(r('confirmed'), { channel: 'phone_call_log', recipient: null }),
    ).toHaveLength(1)
  })
  test('confirmed keeps given status and contact answers, clamps confidence', () => {
    const out = replyObservations(
      r('confirmed', [
        { field: 'status', value: 'open', confidence: 3 },
        { field: 'zalo', value: '+84900000000', confidence: Number.NaN },
      ]),
      zalo,
    )
    expect(out).toEqual([
      { field: 'status', value: 'open', confidence: 1 },
      { field: 'zalo', value: '+84900000000', confidence: 0 },
    ])
  })
  test('closed forces a closed status', () => {
    expect(replyObservations(r('closed'), zalo)).toEqual([
      { field: 'status', value: 'closed', confidence: 0.8 },
    ])
    expect(
      replyObservations(r('closed', [{ field: 'status', value: 'open', confidence: 0.6 }]), zalo),
    ).toEqual([{ field: 'status', value: 'closed', confidence: 0.6 }])
    expect(
      replyObservations(
        r('closed', [{ field: 'status', value: 'temporarily_closed', confidence: 0.9 }]),
        zalo,
      ),
    ).toEqual([{ field: 'status', value: 'temporarily_closed', confidence: 0.9 }])
  })
})
