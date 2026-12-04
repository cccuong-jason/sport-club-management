import { describe, expect, test } from 'vitest'
import { VerificationError, type AgentReadContext, type Database } from '@scm/core'
import {
  CrawlError,
  type ConversationReader,
  type ConversationReading,
  type ConversationInput,
} from '@scm/crawler'
import {
  agentJobHandler,
  agentReader,
  errorCode,
  inquiryAgent,
  llmAgentReader,
} from '../src/inquiry-agent'
import { JobError, type JobContext } from '../src/scheduler'
import { fakeZcaSession } from './zca-fake'

const ctx: AgentReadContext = {
  venueName: 'Epsilon',
  history: [{ author: 'agent', text: 'hello', at: '2026-12-07T03:00:00.000Z' }],
  newMessages: [{ author: 'venue', text: 'details', at: '2026-12-07T03:05:00.000Z' }],
  pendingSlots: ['prices', 'booking_contact'],
}

const reading = (over: Partial<ConversationReading> = {}): ConversationReading => ({
  intent: 'answer',
  venueStatus: null,
  statusNotice: null,
  pitchTypes: [],
  pitchCount: null,
  prices: [],
  openingHours: null,
  phones: [],
  zalo: [],
  declined: [],
  confidence: 0.9,
  ...over,
})

function fakeReader(
  answer: ConversationReading | (() => Promise<never>),
  enabled = true,
): ConversationReader & { inputs: ConversationInput[] } {
  const inputs: ConversationInput[] = []
  return {
    id: 'llm-test@conversation-v1',
    inputs,
    availability: () =>
      enabled ? { enabled: true } : { enabled: false, code: 'extractor_not_configured' },
    async read(input) {
      inputs.push(input)
      if (typeof answer === 'function') return answer()
      return { reading: answer, usage: { inputTokens: 1, outputTokens: 1 } }
    },
  }
}

describe('llm agent reader', () => {
  test('passes the context through and normalizes facts with the crawler normalizers', async () => {
    const r = fakeReader(
      reading({
        venueStatus: 'open',
        prices: [
          {
            text: 'pitch 7 17h-22h 650k/h',
            pitch: '7',
            days: null,
            time: '17h-22h',
            amount: '650k/h',
          },
        ],
        openingHours: '5h - 23h',
        phones: ['0912 345 678', 'not a phone'],
        zalo: ['zalo.me/0912345678'],
        declined: ['prices'],
      }),
    )
    const out = await llmAgentReader(r).read(ctx)
    expect(r.inputs[0]).toEqual(ctx)
    expect(out!.intent).toBe('answer')
    expect(out!.reader).toBe('llm-test@conversation-v1')
    expect(out!.declined).toEqual(['prices'])
    const fields = out!.answers.map((a) => a.field).sort()
    expect(fields).toEqual(['opening_hours', 'phone', 'price', 'status', 'zalo'])
    expect(out!.answers.find((a) => a.field === 'phone')!.value).toBe('+84912345678')
    expect(out!.answers.find((a) => a.field === 'status')).toEqual({
      field: 'status',
      value: 'open',
      confidence: 0.9 * 0.9,
    })
    const price = out!.answers.find((a) => a.field === 'price')!.value as { amountVnd: number }
    expect(price.amountVnd).toBe(650_000)
  })

  test('identity facts and amenities are never answers; confidence is clamped', async () => {
    const out = await llmAgentReader(
      fakeReader(reading({ venueStatus: 'closed', confidence: 7 })),
    ).read(ctx)
    expect(out!.answers).toEqual([{ field: 'status', value: 'closed', confidence: 0.9 }])
  })

  test('no facts: an intent without answers', async () => {
    const out = await llmAgentReader(fakeReader(reading({ intent: 'who_are_you' }))).read({
      ...ctx,
      newMessages: [],
    })
    expect(out).toEqual({
      intent: 'who_are_you',
      answers: [],
      declined: [],
      reader: 'llm-test@conversation-v1',
    })
  })

  test('disabled -> null without a call', async () => {
    const r = fakeReader(reading(), false)
    expect(await llmAgentReader(r).read(ctx)).toBeNull()
    expect(r.inputs).toHaveLength(0)
  })

  test('a refused or broken answer -> null; an outage throws (the turn is retried)', async () => {
    for (const code of ['llm_refused', 'llm_invalid_output', 'llm_truncated', 'llm_auth']) {
      const r = fakeReader(() => Promise.reject(new CrawlError(code, false)))
      expect(await llmAgentReader(r).read(ctx)).toBeNull()
    }
    for (const err of [new CrawlError('llm_unavailable', true), new TypeError('boom')]) {
      const r = fakeReader(() => Promise.reject(err))
      await expect(llmAgentReader(r).read(ctx)).rejects.toBe(err)
    }
  })

  test('combined: the rules reader alone without a model; the model reads otherwise', async () => {
    const rulesOnly = agentReader(null)
    expect(rulesOnly.id).toBe('agent-rules-v1')
    const combined = agentReader(fakeReader(reading({ intent: 'complaint' })))
    expect(combined.id).toBe('agent-rules-v1+llm-test@conversation-v1')
    expect((await combined.read(ctx))!.intent).toBe('complaint')
    // A clear opt-out is read by the rules and wins whatever the model says.
    const stop = {
      ...ctx,
      newMessages: [{ author: 'venue' as const, text: 'stop', at: ctx.history[0]!.at }],
    }
    expect((await combined.read(stop))!.intent).toBe('opt_out')
  })
})

describe('runtime helpers', () => {
  test('error codes: problem code, string code, error name, unknown; never the message', () => {
    expect(errorCode(new VerificationError('venue_do_not_contact', 'secret detail'))).toBe(
      'venue_do_not_contact',
    )
    expect(errorCode(new CrawlError('llm_unavailable', true))).toBe('llm_unavailable')
    expect(errorCode(new RangeError('secret detail'))).toBe('RangeError')
    expect(errorCode({ code: 7 })).toBe('unknown')
    expect(errorCode(null)).toBe('unknown')
  })

  test('the scheduler job runs one tick at the job clock and reports counters', async () => {
    const at = new Date('2026-12-10T03:00:00Z')
    const seen: Date[] = []
    const ctx: JobContext = {
      now: () => at,
      signal: new AbortController().signal,
      log: () => {},
    }
    const ok = agentJobHandler({
      tick: async (now?: Date) => {
        seen.push(now!)
        return { sweep: { closed: 1 }, send: { sent: 2, failed: 0 }, failed: [] }
      },
    })
    expect(await ok(ctx)).toEqual({
      'sweep.closed': 1,
      'send.sent': 2,
      'send.failed': 0,
      failed: 0,
    })
    expect(seen).toEqual([at])
    const bad = agentJobHandler({
      tick: async () => ({ start: { started: 1 }, failed: ['sweep', 'send'] as const }),
    })
    const err = await bad(ctx).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(JobError)
    expect(err).toMatchObject({ code: 'steps_failed', result: { 'start.started': 1, failed: 2 } })
  })

  test('a tick logs each failing step by code and runs the others', async () => {
    const logs: Record<string, unknown>[] = []
    const broken = {} as Database
    const agent = inquiryAgent({
      db: broken,
      session: fakeZcaSession().session,
      reader: agentReader(null),
      killSwitch: false,
      now: () => new Date('2026-12-10T03:00:00Z'),
      log: (e) => logs.push(e),
    })
    const r = await agent.tick()
    expect(r.failed).toEqual(['sweep', 'start', 'turns', 'send'])
    expect(logs.filter((l) => l.event === 'agent_step_failed').map((l) => l.step)).toEqual(r.failed)
    expect(logs.at(-1)).toMatchObject({ event: 'agent_tick', failed: r.failed })
  })
})
