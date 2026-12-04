import { describe, expect, test } from 'vitest'
import {
  AGENT_DAY_MS,
  AGENT_HOUR_MS,
  AGENT_MINUTE_MS,
  AGENT_VN_OFFSET_MS,
  DEFAULT_INQUIRY_AGENT_CONFIG as CFG,
  assertAgentConfig,
  type InquiryAgentConfig,
} from '../../src/inquiry-agent/domain'

type Patch = (c: InquiryAgentConfig) => InquiryAgentConfig

const refuses = (patch: Patch, problem: string) => {
  expect(() => assertAgentConfig(patch(structuredClone(CFG)))).toThrowError(
    new RegExp(`Invalid inquiry agent config: .*${problem}`),
  )
}

describe('agent config', () => {
  test('constants', () => {
    expect(AGENT_MINUTE_MS).toBe(60_000)
    expect(AGENT_HOUR_MS).toBe(3_600_000)
    expect(AGENT_DAY_MS).toBe(86_400_000)
    expect(AGENT_VN_OFFSET_MS).toBe(7 * 3_600_000)
  })

  test('the defaults hold the owner decisions of 4 Dec 2026', () => {
    expect(assertAgentConfig(CFG)).toBe(CFG)
    expect(CFG.sendWindow).toEqual({ startMinute: 480, endMinute: 1230 })
    expect(CFG.caps.newContactsPerDay).toBe(15)
    expect(CFG.caps.newContactsPerHour).toBe(4)
    expect(CFG.maxUnansweredPerVenue).toBe(2)
    expect(CFG.warmup.days).toBe(14)
    for (const s of CFG.warmup.steps) {
      expect(s.newContactsPerDay).toBeLessThan(CFG.caps.newContactsPerDay)
      expect(s.newContactsPerHour).toBeLessThan(CFG.caps.newContactsPerHour)
    }
  })

  test('an empty warm-up is allowed', () => {
    const c = structuredClone(CFG)
    c.warmup = { days: 0, steps: [] }
    expect(assertAgentConfig(c)).toBe(c)
  })

  const refusals: [string, Patch, string][] = [
    [
      'negative window start',
      (c) => ({ ...c, sendWindow: { startMinute: -1, endMinute: 600 } }),
      'sendWindow',
    ],
    [
      'window past midnight',
      (c) => ({ ...c, sendWindow: { startMinute: 0, endMinute: 1441 } }),
      'sendWindow',
    ],
    [
      'empty window',
      (c) => ({ ...c, sendWindow: { startMinute: 600, endMinute: 600 } }),
      'sendWindow',
    ],
    ['fractional cap', (c) => ({ ...c, caps: { ...c.caps, newContactsPerDay: 1.5 } }), 'caps'],
    ['negative cap', (c) => ({ ...c, caps: { ...c.caps, messagesPerHour: -1 } }), 'caps'],
    ['hourly above daily', (c) => ({ ...c, caps: { ...c.caps, newContactsPerHour: 16 } }), 'caps'],
    [
      'warm-up not starting at day 0',
      (c) => ({ ...c, warmup: { days: 14, steps: [{ ...c.warmup.steps[0]!, fromDay: 1 }] } }),
      'warmup',
    ],
    [
      'warm-up steps out of order',
      (c) => ({
        ...c,
        warmup: { days: 14, steps: [c.warmup.steps[0]!, { ...c.warmup.steps[1]!, fromDay: 0 }] },
      }),
      'warmup',
    ],
    [
      'warm-up step with bad caps',
      (c) => ({
        ...c,
        warmup: { days: 14, steps: [{ ...c.warmup.steps[0]!, newContactsPerHour: 9 }] },
      }),
      'warmup',
    ],
    [
      'warm-up step after the warm-up',
      (c) => ({
        ...c,
        warmup: { days: 5, steps: [c.warmup.steps[0]!, { ...c.warmup.steps[1]!, fromDay: 5 }] },
      }),
      'warmup',
    ],
    [
      'no unanswered message allowed',
      (c) => ({ ...c, maxUnansweredPerVenue: 0 }),
      'maxUnansweredPerVenue',
    ],
    [
      'fractional unanswered',
      (c) => ({ ...c, maxUnansweredPerVenue: 1.5 }),
      'maxUnansweredPerVenue',
    ],
    ['negative reply delay', (c) => ({ ...c, delays: { ...c.delays, replyMinSec: -1 } }), 'delays'],
    ['reply max below min', (c) => ({ ...c, delays: { ...c.delays, replyMaxSec: 10 } }), 'delays'],
    ['negative jitter', (c) => ({ ...c, delays: { ...c.delays, gapJitter: -0.1 } }), 'delays'],
    ['zero typing speed', (c) => ({ ...c, typing: { ...c.typing, charsPerSecond: 0 } }), 'typing'],
    ['negative typing min', (c) => ({ ...c, typing: { ...c.typing, minMs: -1 } }), 'typing'],
    ['typing max below min', (c) => ({ ...c, typing: { ...c.typing, maxMs: 1000 } }), 'typing'],
    ['typing over a minute', (c) => ({ ...c, typing: { ...c.typing, maxMs: 60_001 } }), 'typing'],
    [
      'no question per turn',
      (c) => ({ ...c, conversation: { ...c.conversation, questionsPerTurn: 0 } }),
      'conversation',
    ],
    [
      'no ask per slot',
      (c) => ({ ...c, conversation: { ...c.conversation, maxAskPerSlot: 0 } }),
      'conversation',
    ],
    [
      'no question turn',
      (c) => ({ ...c, conversation: { ...c.conversation, maxQuestionTurns: 0 } }),
      'conversation',
    ],
  ]
  for (const [name, patch, problem] of refusals) {
    test(`refuses: ${name}`, () => refuses(patch, problem))
  }

  test('lists every problem at once', () => {
    const c = structuredClone(CFG)
    c.sendWindow = { startMinute: 10, endMinute: 5 }
    c.maxUnansweredPerVenue = 0
    expect(() => assertAgentConfig(c)).toThrowError(
      'Invalid inquiry agent config: sendWindow, maxUnansweredPerVenue',
    )
  })
})
