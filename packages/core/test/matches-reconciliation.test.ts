import { describe, expect, test } from 'vitest'
import {
  generateReferenceCode,
  reconcile,
  referencesIn,
  type DepositCandidate,
  type IncomingTransaction,
} from '../src/matches/domain'

const ref = generateReferenceCode()
const other = generateReferenceCode()
const deposit = (over: Partial<DepositCandidate> = {}): DepositCandidate => ({
  id: 'd1',
  referenceCode: ref,
  amount: 200_000,
  status: 'pending',
  payeeAccountNumber: '0011001234567',
  ...over,
})
const tx = (over: Partial<IncomingTransaction> = {}): IncomingTransaction => ({
  provider: 'sepay',
  providerTxId: '92704',
  direction: 'in',
  amount: 200_000,
  content: `NGUYEN VAN A transfer ${ref}`,
  providerCode: null,
  accountNumbers: ['0011001234567'],
  occurredAt: new Date('2026-12-19T10:00:00Z'),
  ...over,
})

describe('reconcile', () => {
  test('reference + exact amount + account -> matched', () => {
    expect(reconcile(tx(), [deposit()])).toEqual({ status: 'matched', depositId: 'd1' })
  })

  test('the provider code is used too', () => {
    expect(referencesIn({ content: 'deposit', providerCode: ref })).toEqual([ref])
    expect(reconcile(tx({ content: 'deposit', providerCode: ref }), [deposit()]).status).toBe(
      'matched',
    )
  })

  test('a virtual sub-account matches as well; no account info is accepted', () => {
    expect(
      reconcile(tx({ accountNumbers: ['VA999', '0011 0012 34567'] }), [deposit()]).status,
    ).toBe('matched')
    expect(reconcile(tx({ accountNumbers: [] }), [deposit()]).status).toBe('matched')
  })

  test.each([
    ['outgoing', tx({ direction: 'out' }), [deposit()], { status: 'ignored', reason: 'outgoing' }],
    [
      'no code',
      tx({ content: 'transfer' }),
      [deposit()],
      { status: 'unmatched', reason: 'no_reference' },
    ],
    [
      'unknown code',
      tx({ content: other }),
      [deposit()],
      { status: 'unmatched', reason: 'unknown_reference' },
    ],
    [
      'already paid',
      tx(),
      [deposit({ status: 'paid' })],
      { status: 'unmatched', reason: 'deposit_not_pending' },
    ],
    [
      'waived',
      tx(),
      [deposit({ status: 'waived' })],
      { status: 'unmatched', reason: 'deposit_not_pending' },
    ],
    [
      'underpaid',
      tx({ amount: 150_000 }),
      [deposit()],
      { status: 'unmatched', reason: 'amount_mismatch' },
    ],
    [
      'overpaid',
      tx({ amount: 250_000 }),
      [deposit()],
      { status: 'unmatched', reason: 'amount_mismatch' },
    ],
    [
      'other account',
      tx({ accountNumbers: ['999'] }),
      [deposit()],
      { status: 'unmatched', reason: 'account_mismatch' },
    ],
    [
      'ambiguous',
      tx({ content: `${ref} ${other}` }),
      [deposit(), deposit({ id: 'd2', referenceCode: other })],
      { status: 'unmatched', reason: 'amount_mismatch' },
    ],
  ] as const)('%s', (_name, t, candidates, expected) => {
    expect(reconcile(t, candidates)).toEqual(expected)
  })
})
