import { InquiryOutcome, InquiryStatus } from '@scm/contract'
import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import {
  ACTIVE_INQUIRY,
  INQUIRY_TRANSITIONS,
  TERMINAL_INQUIRY,
  VerificationError,
  isActiveInquiry,
  isTerminalInquiry,
  nextInquiryStatus,
  tryNextInquiryStatus,
  type InquiryEvent,
  type ReplyVerdict,
  type SendFailure,
} from '../../src/venue-verification/domain'

const STATUSES = InquiryStatus.options
const FAILURES: SendFailure[] = ['invalid_recipient', 'not_on_channel', 'rejected', 'unavailable']
const VERDICTS: ReplyVerdict[] = ['confirmed', 'closed', 'wrong_number', 'unclear']
const EVENTS: InquiryEvent[] = [
  { type: 'send_ok' },
  ...FAILURES.map((reason) => ({ type: 'send_failed' as const, reason })),
  { type: 'reply' },
  { type: 'timeout' },
  ...VERDICTS.map((verdict) => ({ type: 'interpreted' as const, verdict })),
  ...InquiryOutcome.options.map((outcome) => ({ type: 'outcome' as const, outcome })),
  { type: 'cancel' },
]

const key = (e: InquiryEvent) =>
  e.type === 'send_failed'
    ? `send_failed:${e.reason}`
    : e.type === 'interpreted'
      ? `interpreted:${e.verdict}`
      : e.type === 'outcome'
        ? `outcome:${e.outcome}`
        : e.type

/** The full expected table: every (status, event) pair. Missing = refused. */
const EXPECTED: Record<string, Record<string, string>> = {
  draft: {
    send_ok: 'sent',
    'send_failed:invalid_recipient': 'wrong_number',
    'send_failed:not_on_channel': 'wrong_number',
    'send_failed:rejected': 'draft',
    'send_failed:unavailable': 'draft',
    cancel: 'cancelled',
  },
  sent: {
    reply: 'replied',
    timeout: 'no_reply',
    'outcome:answered': 'closed_confirmed',
    'outcome:wrong_number': 'wrong_number',
    'outcome:no_reply': 'no_reply',
    cancel: 'cancelled',
  },
  replied: {
    reply: 'replied',
    'interpreted:confirmed': 'closed_confirmed',
    'interpreted:closed': 'closed_confirmed',
    'interpreted:wrong_number': 'wrong_number',
    'interpreted:unclear': 'replied',
    'outcome:answered': 'closed_confirmed',
    'outcome:wrong_number': 'wrong_number',
    cancel: 'cancelled',
  },
  no_reply: {
    reply: 'replied',
    'outcome:answered': 'closed_confirmed',
    'outcome:wrong_number': 'wrong_number',
    cancel: 'cancelled',
  },
  wrong_number: { reply: 'wrong_number' },
  closed_confirmed: { reply: 'closed_confirmed' },
  cancelled: { reply: 'cancelled' },
}

describe('inquiry state machine', () => {
  for (const status of STATUSES) {
    for (const event of EVENTS) {
      const expected = EXPECTED[status]![key(event)] ?? null
      test(`${status} + ${key(event)} -> ${expected ?? 'refused'}`, () => {
        expect(tryNextInquiryStatus(status, event)).toBe(expected)
        if (expected === null) {
          expect(() => nextInquiryStatus(status, event)).toThrowError(VerificationError)
          try {
            nextInquiryStatus(status, event)
          } catch (e) {
            expect((e as VerificationError).problemCode).toBe('inquiry_invalid_transition')
            expect((e as VerificationError).code).toBe('conflict')
          }
        } else {
          expect(nextInquiryStatus(status, event)).toBe(expected)
        }
      })
    }
  }

  test('the transition table lists exactly the reachable pairs', () => {
    for (const status of STATUSES) {
      const reachable = new Set(
        EVENTS.map((e) => tryNextInquiryStatus(status, e)).filter((s) => s !== null),
      )
      expect([...reachable].sort()).toEqual([...INQUIRY_TRANSITIONS[status]].sort())
    }
  })

  test('active and terminal sets', () => {
    expect(ACTIVE_INQUIRY).toEqual(['draft', 'sent'])
    expect(TERMINAL_INQUIRY).toEqual(['wrong_number', 'closed_confirmed', 'cancelled'])
    for (const s of STATUSES) {
      expect(isActiveInquiry(s)).toBe(ACTIVE_INQUIRY.includes(s))
      expect(isTerminalInquiry(s)).toBe(TERMINAL_INQUIRY.includes(s))
    }
  })

  test('property: any event sequence stays inside the transition table', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...EVENTS), { maxLength: 40 }), (events) => {
        let s: InquiryStatus = 'draft'
        for (const e of events) {
          const next = tryNextInquiryStatus(s, e)
          if (next === null) continue
          expect(INQUIRY_TRANSITIONS[s]).toContain(next)
          expect(STATUSES).toContain(next)
          s = next
        }
      }),
    )
  })

  test('property: terminal statuses are absorbing', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...TERMINAL_INQUIRY),
        fc.array(fc.constantFrom(...EVENTS), { maxLength: 20 }),
        (start, events) => {
          let s: InquiryStatus = start
          for (const e of events) s = tryNextInquiryStatus(s, e) ?? s
          expect(s).toBe(start)
        },
      ),
    )
  })

  test('property: a sent message never goes back to draft', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...EVENTS), { maxLength: 40 }), (events) => {
        let s: InquiryStatus = 'sent'
        for (const e of events) s = tryNextInquiryStatus(s, e) ?? s
        expect(s).not.toBe('draft')
      }),
    )
  })
})
