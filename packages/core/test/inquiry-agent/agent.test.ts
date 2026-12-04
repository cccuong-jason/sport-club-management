import {
  AgentController,
  AgentConversationStatus,
  AgentIntent,
  AgentSlot,
  type AgentSlots,
} from '@scm/contract'
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  AGENT_CATALOG,
  AGENT_FRAGMENT_KEYS,
  DEFAULT_INQUIRY_AGENT_CONFIG as CFG,
  OFF_SCRIPT_INTENTS,
  OPEN_CONVERSATION,
  answeredSlots,
  decideAgentTurn,
  emptyAgentSlots,
  isOpenConversation,
  openAgentConversation,
  pendingAgentSlots,
  staleAgentConversation,
  type AgentConversationState,
  type AgentReading,
  type InquiryAgentConfig,
} from '../../src/inquiry-agent/domain'
import type { InterpretedAnswer } from '../../src/venue-verification/domain/interpretation'

const opened = () => openAgentConversation('first').state

const reading = (
  intent: AgentReading['intent'],
  answers: InterpretedAnswer[] = [],
  declined: AgentSlot[] = [],
): AgentReading => ({ intent, answers, declined, reader: 'test' })

const A = {
  open: { field: 'status', value: 'open', confidence: 0.9 },
  closed: { field: 'status', value: 'closed', confidence: 0.9 },
  temporarily: { field: 'status', value: 'temporarily_closed', confidence: 0.9 },
  pitches: { field: 'pitch_types', value: ['7'], confidence: 0.9 },
  count: { field: 'pitch_count', value: 3, confidence: 0.9 },
  price: { field: 'price', value: { amount: 300000 }, confidence: 0.9 },
  hours: { field: 'opening_hours', value: { mon: [['06:00', '22:00']] }, confidence: 0.9 },
  phone: { field: 'phone', value: '+84912345678', confidence: 0.9 },
  zalo: { field: 'zalo', value: '+84912345678', confidence: 0.9 },
  surface: { field: 'surface', value: 'artificial_grass', confidence: 0.9 },
} satisfies Record<string, InterpretedAnswer>

const state = (patch: Partial<AgentConversationState> = {}): AgentConversationState => ({
  ...opened(),
  ...patch,
})

describe('opening a conversation', () => {
  test('first contact: greeting and the operating question', () => {
    const { state: s, reply } = openAgentConversation('first')
    expect(reply).toEqual({ purpose: 'opener', fragments: ['greeting.first', 'ask.operating'] })
    expect(s).toEqual({
      status: 'active',
      controller: 'agent',
      slots: {
        operating: 'asked',
        pitch_types: 'open',
        prices: 'open',
        opening_hours: 'open',
        booking_contact: 'open',
      },
      askCounts: { operating: 1 },
      questionTurns: 1,
      handoffReason: null,
    })
  })

  test('a follow-up uses the follow-up greeting', () => {
    expect(openAgentConversation('followup').reply.fragments[0]).toBe('greeting.followup')
  })

  test('helpers', () => {
    expect(emptyAgentSlots()).toEqual(Object.fromEntries(AgentSlot.options.map((s) => [s, 'open'])))
    expect(OPEN_CONVERSATION).toEqual(['active', 'needs_human'])
    for (const s of AgentConversationStatus.options) {
      expect(isOpenConversation(s)).toBe(s === 'active' || s === 'needs_human')
    }
    expect([...answeredSlots([A.open, A.count, A.zalo, A.surface])].sort()).toEqual([
      'booking_contact',
      'operating',
      'pitch_types',
    ])
    expect(answeredSlots([]).size).toBe(0)
    const slots: AgentSlots = { ...emptyAgentSlots(), operating: 'asked', prices: 'asked' }
    expect(pendingAgentSlots({ ...slots, opening_hours: 'declined' })).toEqual([
      'operating',
      'prices',
    ])
  })
})

describe('decideAgentTurn: silent statuses', () => {
  for (const status of ['opted_out', 'wrong_number', 'closed'] as const) {
    for (const controller of AgentController.options) {
      for (const intent of AgentIntent.options) {
        test(`${status} / ${controller} / ${intent}: nothing`, () => {
          const s = state({ status, controller })
          expect(decideAgentTurn(s, reading(intent, [A.price]))).toEqual({
            state: s,
            answers: [],
            reply: null,
            handoff: null,
            optOut: false,
            finishInquiry: null,
          })
        })
      }
    }
  }
})

describe('decideAgentTurn: opt-out', () => {
  for (const status of ['active', 'needs_human', 'completed', 'no_reply'] as const) {
    test(`${status} with the agent in control: acknowledge once, permanently`, () => {
      const d = decideAgentTurn(state({ status }), reading('opt_out', [A.open]))
      expect(d).toEqual({
        state: { ...state({ status }), status: 'opted_out', handoffReason: 'opt_out' },
        answers: [A.open],
        reply: { purpose: 'opt_out_ack', fragments: ['opt_out.ack'] },
        handoff: 'opt_out',
        optOut: true,
        finishInquiry: null,
      })
    })
    test(`${status} with the owner in control: no automatic acknowledgement`, () => {
      const d = decideAgentTurn(state({ status, controller: 'owner' }), reading('opt_out'))
      expect(d.state.status).toBe('opted_out')
      expect(d.reply).toBeNull()
      expect(d.optOut).toBe(true)
      expect(d.handoff).toBe('opt_out')
    })
  }
})

describe('decideAgentTurn: the agent does not speak', () => {
  const intents = AgentIntent.options.filter((i) => i !== 'opt_out')
  const cases: [string, Partial<AgentConversationState>, string][] = [
    ['completed', { status: 'completed' }, 'completed'],
    ['needs_human', { status: 'needs_human', handoffReason: 'unclear' }, 'needs_human'],
    ['owner control', { controller: 'owner' }, 'active'],
    ['owner control after no reply', { status: 'no_reply', controller: 'owner' }, 'active'],
  ]
  for (const [name, patch, next] of cases) {
    for (const intent of intents) {
      test(`${name} / ${intent}: facts recorded, no reply`, () => {
        const s = state(patch)
        const d = decideAgentTurn(s, reading(intent, [A.price]))
        expect(d).toEqual({
          state: { ...s, status: next },
          answers: [A.price],
          reply: null,
          handoff: null,
          optOut: false,
          finishInquiry: null,
        })
      })
    }
  }
})

describe('decideAgentTurn: an active conversation the agent controls', () => {
  test('a late message after no reply reopens the conversation', () => {
    const d = decideAgentTurn(state({ status: 'no_reply' }), reading('answer', [A.open]))
    expect(d.state.status).toBe('active')
    expect(d.reply?.purpose).toBe('question')
  })

  test('no reply + acknowledgement: active again, silent', () => {
    const d = decideAgentTurn(state({ status: 'no_reply' }), reading('acknowledge'))
    expect(d.state.status).toBe('active')
    expect(d.reply).toBeNull()
  })

  test('wrong number: apology and finish', () => {
    const d = decideAgentTurn(state(), reading('wrong_number', [A.open]))
    expect(d).toEqual({
      state: { ...state(), status: 'wrong_number' },
      answers: [],
      reply: { purpose: 'wrong_number_ack', fragments: ['wrong_number.apology'] },
      handoff: null,
      optOut: false,
      finishInquiry: 'wrong_number',
    })
  })

  for (const intent of OFF_SCRIPT_INTENTS) {
    test(`off-script ${intent}: polite template and hand-off`, () => {
      const d = decideAgentTurn(state(), reading(intent, [A.price]))
      expect(d).toEqual({
        state: { ...state(), status: 'needs_human', handoffReason: intent },
        answers: [A.price],
        reply: { purpose: 'offscript', fragments: [`offscript.${intent}`] },
        handoff: intent,
        optOut: false,
        finishInquiry: null,
      })
    })
  }

  test.each(['acknowledge', 'later'] as const)('%s without facts: wait silently', (intent) => {
    const d = decideAgentTurn(state(), reading(intent))
    expect(d).toEqual({
      state: state(),
      answers: [],
      reply: null,
      handoff: null,
      optOut: false,
      finishInquiry: null,
    })
  })

  test.each(['unclear', 'answer'] as const)('%s without facts: the owner reads it', (intent) => {
    const d = decideAgentTurn(state(), reading(intent))
    expect(d.state).toEqual({ ...state(), status: 'needs_human', handoffReason: 'unclear' })
    expect(d.handoff).toBe('unclear')
    expect(d.reply).toBeNull()
  })

  test('an answer settles its slot and asks the next two', () => {
    const d = decideAgentTurn(state(), reading('answer', [A.open]))
    expect(d.answers).toEqual([A.open])
    expect(d.reply).toEqual({
      purpose: 'question',
      fragments: ['ack.thanks', 'ask.pitch_types', 'ask.prices'],
    })
    expect(d.state.slots).toEqual({
      operating: 'answered',
      pitch_types: 'asked',
      prices: 'asked',
      opening_hours: 'open',
      booking_contact: 'open',
    })
    expect(d.state.askCounts).toEqual({ operating: 1, pitch_types: 1, prices: 1 })
    expect(d.state.questionTurns).toBe(2)
    expect(d.finishInquiry).toBeNull()
  })

  test('facts given in a reply to "acknowledge" still count', () => {
    const d = decideAgentTurn(state(), reading('acknowledge', [A.open]))
    expect(d.reply?.purpose).toBe('question')
  })

  test('adapts to what was already answered, in one message', () => {
    const d = decideAgentTurn(state(), reading('answer', [A.open, A.count, A.price, A.phone]))
    expect(d.reply?.fragments).toEqual(['ack.thanks', 'ask.opening_hours'])
    expect(d.state.slots.booking_contact).toBe('answered')
  })

  test('declined slots are not asked again, answered ones stay answered', () => {
    const d = decideAgentTurn(
      state(),
      reading('answer', [A.open, A.pitches], ['prices', 'operating']),
    )
    expect(d.state.slots.prices).toBe('declined')
    expect(d.state.slots.operating).toBe('answered')
    expect(d.reply?.fragments).toEqual(['ack.thanks', 'ask.opening_hours', 'ask.booking_contact'])
  })

  test('an asked slot is re-asked once, then dropped', () => {
    const s = state({
      slots: { ...emptyAgentSlots(), operating: 'answered', pitch_types: 'asked', prices: 'asked' },
      askCounts: { operating: 1, pitch_types: 1, prices: 2 },
      questionTurns: 2,
    })
    const d = decideAgentTurn(s, reading('answer', [A.hours]))
    expect(d.state.slots.prices).toBe('declined')
    expect(d.reply?.fragments).toEqual(['ack.thanks', 'ask.pitch_types', 'ask.booking_contact'])
    expect(d.state.askCounts.pitch_types).toBe(2)
  })

  test('an asked slot without a count (older rows) counts as asked zero times', () => {
    const s = state({
      slots: { ...emptyAgentSlots(), operating: 'asked', prices: 'asked' },
      askCounts: {},
    })
    const d = decideAgentTurn(s, reading('answer', [A.open]))
    expect(d.reply?.fragments).toEqual(['ack.thanks', 'ask.pitch_types', 'ask.prices'])
    expect(d.state.askCounts).toEqual({ pitch_types: 1, prices: 1 })
  })

  test('a fact outside the slots still lets the agent go on (re-asking the open question)', () => {
    const d = decideAgentTurn(state(), reading('answer', [A.surface]))
    expect(d.answers).toEqual([A.surface])
    expect(d.reply?.fragments).toEqual(['ack.thanks', 'ask.operating', 'ask.pitch_types'])
    expect(d.state.askCounts.operating).toBe(2)
  })

  test.each([A.closed, A.temporarily])('a closed venue ends the conversation (%o)', (closed) => {
    const d = decideAgentTurn(state(), reading('answer', [closed, A.phone]))
    expect(d.state.status).toBe('completed')
    expect(d.reply).toEqual({ purpose: 'closing', fragments: ['closing.venue_closed'] })
    expect(d.finishInquiry).toBe('answered')
    expect(d.answers).toEqual([closed, A.phone])
  })

  test('everything settled: thanks and finish', () => {
    const s = state({
      slots: {
        ...emptyAgentSlots(),
        operating: 'answered',
        pitch_types: 'answered',
        prices: 'declined',
        opening_hours: 'answered',
        booking_contact: 'asked',
      },
      askCounts: { booking_contact: 1 },
      questionTurns: 3,
    })
    const d = decideAgentTurn(s, reading('answer', [A.zalo]))
    expect(d.state.status).toBe('completed')
    expect(d.reply).toEqual({ purpose: 'closing', fragments: ['closing.thanks'] })
    expect(d.finishInquiry).toBe('answered')
  })

  test('the question-turn limit ends the conversation even with open slots', () => {
    const d = decideAgentTurn(
      state({ questionTurns: CFG.conversation.maxQuestionTurns }),
      reading('answer', [A.open]),
    )
    expect(d.state.status).toBe('completed')
    expect(d.reply?.fragments).toEqual(['closing.thanks'])
  })

  test('questionsPerTurn from the config', () => {
    const cfg: InquiryAgentConfig = {
      ...CFG,
      conversation: { ...CFG.conversation, questionsPerTurn: 1 },
    }
    const d = decideAgentTurn(state(), reading('answer', [A.open]), cfg)
    expect(d.reply?.fragments).toEqual(['ack.thanks', 'ask.pitch_types'])
  })
})

describe('stale conversations', () => {
  test('with answers: completed and finished', () => {
    const s = state({ slots: { ...emptyAgentSlots(), operating: 'answered' } })
    expect(staleAgentConversation(s)).toEqual({
      state: { ...s, status: 'completed' },
      finishInquiry: 'answered',
      handoff: null,
    })
  })
  test('without answers: the owner looks at it', () => {
    const s = state({ slots: { ...emptyAgentSlots(), operating: 'asked', prices: 'declined' } })
    expect(staleAgentConversation(s)).toEqual({
      state: { ...s, status: 'needs_human', handoffReason: 'stale_without_answers' },
      finishInquiry: null,
      handoff: 'stale_without_answers',
    })
  })
})

describe('properties', () => {
  const answerArb = fc.subarray(Object.values(A) as InterpretedAnswer[], { maxLength: 4 })
  const readingArb = fc.record({
    intent: fc.constantFrom(...AgentIntent.options),
    answers: answerArb,
    declined: fc.subarray([...AgentSlot.options]),
    reader: fc.constant('prop'),
  })
  const askFragment = (f: string) => f.startsWith('ask.')
  const slotOfAsk = (f: string) => f.slice('ask.'.length) as AgentSlot

  test('a conversation never asks a settled slot, never asks too much, speaks only from the catalog', () => {
    fc.assert(
      fc.property(fc.array(readingArb, { maxLength: 12 }), (readings) => {
        let s = opened()
        let optedOut = false
        for (const r of readings) {
          const before = s
          const d = decideAgentTurn(s, r)
          const asks = d.reply?.fragments.filter(askFragment) ?? []
          expect(asks.length).toBeLessThanOrEqual(CFG.conversation.questionsPerTurn)
          for (const f of d.reply?.fragments ?? []) {
            expect(AGENT_FRAGMENT_KEYS).toContain(f)
            expect(AGENT_CATALOG.fragments[f as (typeof AGENT_FRAGMENT_KEYS)[number]]).toBeDefined()
          }
          for (const f of asks) {
            const slot = slotOfAsk(f)
            expect(['open', 'asked']).toContain(before.slots[slot])
            expect(r.declined).not.toContain(slot)
            expect(d.state.slots[slot]).toBe('asked')
          }
          expect(d.state.questionTurns).toBeLessThanOrEqual(CFG.conversation.maxQuestionTurns)
          for (const v of Object.values(d.state.askCounts)) {
            expect(v).toBeLessThanOrEqual(CFG.conversation.maxAskPerSlot)
          }
          if (optedOut) {
            expect(d.state).toEqual(before)
            expect(d.reply).toBeNull()
            expect(d.answers).toEqual([])
          }
          if (d.optOut) {
            expect(d.state.status).toBe('opted_out')
            optedOut = true
          }
          if (['wrong_number', 'closed'].includes(before.status)) expect(d.state).toEqual(before)
          s = d.state
        }
      }),
    )
  })

  test('any open status and controller: an opt-out is always honoured', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('active', 'needs_human', 'completed', 'no_reply' as const),
        fc.constantFrom(...AgentController.options),
        answerArb,
        (status, controller, answers) => {
          const d = decideAgentTurn(state({ status, controller }), reading('opt_out', answers))
          expect(d.optOut).toBe(true)
          expect(d.state.status).toBe('opted_out')
          expect(d.reply === null).toBe(controller === 'owner')
        },
      ),
    )
  })
})
