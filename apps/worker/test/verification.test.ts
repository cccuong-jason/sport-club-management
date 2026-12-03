import { describe, expect, test } from 'vitest'
import type { ReplyContext } from '@scm/core'
import type { ExtractedVenue, Extractor, ExtractInput } from '@scm/crawler'
import { extractorReplyInterpreter, replyInterpreter } from '../src/verification'

/* The LLM path for inquiry replies, with a scripted extractor (no network). */

const ctx = (text: string): ReplyContext => ({
  text,
  quickReply: null,
  asks: ['status', 'price'],
  venueName: 'Pitch A',
  channel: 'zalo',
  receivedAt: '2026-12-10T05:00:00.000Z',
})

const venue = (over: Partial<ExtractedVenue> = {}): ExtractedVenue => ({
  name: '',
  address: null,
  phones: [],
  zalo: [],
  website: null,
  prices: [],
  openingHours: null,
  pitchTypes: [],
  pitchCount: null,
  surface: null,
  lighting: null,
  parking: null,
  statusNotice: null,
  confidence: 0.9,
  ...over,
})

function scripted(venues: ExtractedVenue[], enabled = true) {
  const calls: ExtractInput[] = []
  const extractor: Extractor = {
    id: 'llm-test@v1',
    availability: () =>
      enabled ? { enabled: true } : { enabled: false, code: 'llm_not_configured' },
    estimateTokens: () => 100,
    async extract(input) {
      calls.push(input)
      return {
        page: { isVenuePage: venues.length > 0, postDate: null, venues },
        usage: { inputTokens: 10, outputTokens: 10 },
        truncated: false,
      }
    },
  }
  return { extractor, calls }
}

describe('extractorReplyInterpreter', () => {
  test('answers become reply facts; identity facts are dropped', async () => {
    const { extractor, calls } = scripted([
      venue({ name: 'Something else', phones: ['0912345678'], lighting: true, pitchCount: 3 }),
    ])
    const r = await extractorReplyInterpreter(extractor).interpret(ctx('co den, 3 san'))
    expect(r.verdict).toBe('confirmed')
    expect(r.interpreter).toBe('reply:llm-test@v1')
    expect(r.answers.map((a) => a.field).sort()).toEqual(['lighting', 'pitch_count'])
    expect(r.answers.every((a) => a.confidence > 0 && a.confidence <= 1)).toBe(true)
    expect(calls[0]).toEqual({ url: null, text: 'co den, 3 san', title: 'Pitch A', images: [] })
  })

  test('a closure notice is a closed verdict', async () => {
    const { extractor } = scripted([venue({ statusNotice: 'san da dong cua vinh vien' })])
    const r = await extractorReplyInterpreter(extractor).interpret(ctx('san da dong cua vinh vien'))
    expect(r.verdict).toBe('closed')
    expect(r.answers).toEqual([expect.objectContaining({ field: 'status', value: 'closed' })])
  })

  test('unclear: nothing usable, no venue, empty text, extractor disabled', async () => {
    const nothing = scripted([venue({ phones: ['0912345678'] })])
    expect((await extractorReplyInterpreter(nothing.extractor).interpret(ctx('ok'))).verdict).toBe(
      'unclear',
    )
    const none = scripted([])
    expect((await extractorReplyInterpreter(none.extractor).interpret(ctx('?'))).verdict).toBe(
      'unclear',
    )
    const blank = scripted([venue({ lighting: true })])
    expect((await extractorReplyInterpreter(blank.extractor).interpret(ctx('   '))).verdict).toBe(
      'unclear',
    )
    expect(blank.calls).toHaveLength(0)
    const off = scripted([venue({ lighting: true })], false)
    expect(await extractorReplyInterpreter(off.extractor).interpret(ctx('co den'))).toEqual({
      verdict: 'unclear',
      answers: [],
      interpreter: 'reply:llm-test@v1',
    })
    expect(off.calls).toHaveLength(0)
  })
})

describe('replyInterpreter', () => {
  test('rules alone without an LLM; rules first, then the LLM', async () => {
    expect(replyInterpreter(null).id).toBe('inquiry-rules-v1')
    const { extractor, calls } = scripted([venue({ lighting: true })])
    const chain = replyInterpreter(extractor)
    expect(chain.id).toBe('inquiry-rules-v1+reply:llm-test@v1')
    // A quick reply is decided by the rules; the LLM is not called.
    expect((await chain.interpret({ ...ctx(''), quickReply: 'confirm_open' })).verdict).toBe(
      'confirmed',
    )
    expect(calls).toHaveLength(0)
    expect((await chain.interpret(ctx('co den'))).interpreter).toBe('reply:llm-test@v1')
    expect(calls).toHaveLength(1)
  })
})
