import { describe, expect, test } from 'vitest'
import {
  AppealResultDisputeInput,
  DecideResultDisputeInput,
  isDecisionReasonAllowed,
  RESULT_DECISION_REASONS,
  ResultDecisionReason,
  ResultDisputeListQuery,
  routes,
} from '../src'

describe('result dispute inputs (ADR 0041)', () => {
  test('a played result takes both scores or neither', () => {
    const ok = (v: unknown) => DecideResultDisputeInput.safeParse(v).success
    expect(
      ok({
        verdict: 'result',
        outcome: 'played',
        hostScore: 2,
        guestScore: 1,
        reason: 'checkin_evidence',
      }),
    ).toBe(true)
    expect(ok({ verdict: 'result', outcome: 'played', reason: 'party_admission' })).toBe(true)
    expect(ok({ verdict: 'result', outcome: 'played', hostScore: 2, reason: 'other' })).toBe(false)
    expect(ok({ verdict: 'result', outcome: 'no_show_guest', reason: 'checkin_evidence' })).toBe(
      true,
    )
    expect(
      ok({
        verdict: 'result',
        outcome: 'no_show_guest',
        hostScore: 3,
        guestScore: 0,
        reason: 'other',
      }),
    ).toBe(false)
    expect(
      ok({ verdict: 'result', outcome: 'played', hostScore: -1, guestScore: 0, reason: 'other' }),
    ).toBe(false)
  })

  test('the reason must fit the verdict', () => {
    const ok = (v: unknown) => DecideResultDisputeInput.safeParse(v).success
    expect(ok({ verdict: 'void', reason: 'conflicting_evidence' })).toBe(true)
    expect(ok({ verdict: 'void', reason: 'checkin_evidence' })).toBe(false)
    expect(ok({ verdict: 'result', outcome: 'played', reason: 'misconduct' })).toBe(false)
    expect(ok({ verdict: 'void', reason: 'other', note: 'x'.repeat(1000) })).toBe(true)
    expect(ok({ verdict: 'void', reason: 'other', note: 'x'.repeat(1001) })).toBe(false)
    expect(ok({ verdict: 'maybe', reason: 'other' })).toBe(false)
  })

  test('every reason is allowed for at least one verdict; `other` for both', () => {
    for (const r of ResultDecisionReason.options) {
      expect(isDecisionReasonAllowed('result', r) || isDecisionReasonAllowed('void', r)).toBe(true)
    }
    expect(RESULT_DECISION_REASONS.result).toContain('other')
    expect(RESULT_DECISION_REASONS.void).toContain('other')
  })

  test('appeal and list query', () => {
    expect(AppealResultDisputeInput.safeParse({ reason: 'new_evidence' }).success).toBe(true)
    expect(AppealResultDisputeInput.safeParse({ reason: 'because' }).success).toBe(false)
    expect(ResultDisputeListQuery.parse({})).toEqual({ limit: 50 })
    expect(ResultDisputeListQuery.parse({ status: 'final', limit: '5' })).toEqual({
      status: 'final',
      limit: 5,
    })
    expect(ResultDisputeListQuery.safeParse({ limit: '101' }).success).toBe(false)
  })

  test('routes: clubs under /v1, operators under /internal', () => {
    expect(routes.getResultDispute.auth).toBe('user')
    expect(routes.appealResultDispute.auth).toBe('user')
    for (const name of [
      'listResultDisputes',
      'getResultDisputeForOperator',
      'decideResultDispute',
    ] as const) {
      expect(routes[name].auth).toBe('operator')
      expect(routes[name].path.startsWith('/internal/')).toBe(true)
    }
    expect(routes.getMe.path).toBe('/v1/me')
    expect(routes.startPhoneVerification.responses[202]).toBeDefined()
  })
})
