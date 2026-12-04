import { DomainEventParams } from '@scm/contract'
import { describe, expect, test } from 'vitest'
import { ruleFor } from '../../src/notifications/domain'
import { DEPOSIT, GUEST, HOST, MATCH, names, NOW } from './fixtures'

/* `settlement.obligation_overdue` (ADR 0031): club to club, both admins, one key per side. */

const rule = ruleFor('settlement.obligation_overdue')
const params = (debtor: string, creditor: string) =>
  DomainEventParams['settlement.obligation_overdue'].parse({
    obligationId: DEPOSIT,
    matchId: MATCH,
    hostClubId: HOST,
    guestClubId: GUEST,
    debtorClubId: debtor,
    creditorClubId: creditor,
    amount: 300_000,
    dueAt: NOW.toISOString(),
    overdueAt: NOW.toISOString(),
  })

describe('settlement.obligation_overdue rule', () => {
  test('both clubs of the audience, admins only, a payments warning that is never digested', () => {
    expect(rule).toMatchObject({
      category: 'payments',
      type: 'warning',
      recipients: [{ kind: 'audience', roles: 'admins' }],
      excludeActor: false,
      digestible: false,
    })
    expect(rule.timeCritical(params(HOST, GUEST), NOW)).toBe(false)
    expect(rule.expiresAt(params(HOST, GUEST))).toBeNull()
  })

  test.each([
    ['host owes', HOST, GUEST],
    ['guest owes', GUEST, HOST],
  ])(
    '%s: the debtor and the creditor each get their own key and the other club’s name',
    (_l, debtor, creditor) => {
      const p = params(debtor, creditor)
      expect(rule.messageKey(p, debtor)).toBe('settlementOverdueDebtor')
      expect(rule.messageKey(p, creditor)).toBe('settlementOverdueCreditor')
      expect(rule.params(p, debtor, names)).toEqual({
        obligationId: DEPOSIT,
        matchId: MATCH,
        club: names.get(creditor),
        amount: 300_000,
      })
      expect(rule.params(p, creditor, names)).toEqual({
        obligationId: DEPOSIT,
        matchId: MATCH,
        club: names.get(debtor),
        amount: 300_000,
      })
    },
  )

  test('an unknown club name renders as empty, never as an id', () => {
    expect(rule.params(params(HOST, GUEST), HOST, new Map()).club).toBe('')
  })

  test('params are validated: integer VND, ids, instants', () => {
    const base = params(HOST, GUEST)
    const bad = [
      { ...base, amount: 0 },
      { ...base, amount: 1.5 },
      { ...base, debtorClubId: 'nope' },
      { ...base, overdueAt: 'yesterday' },
    ]
    for (const b of bad) {
      expect(DomainEventParams['settlement.obligation_overdue'].safeParse(b).success).toBe(false)
    }
  })
})
