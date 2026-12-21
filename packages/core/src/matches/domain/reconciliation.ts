import type { DepositStatus } from '@scm/contract'
import { REFERENCE_PREFIX, extractReferenceCodes } from './reference'

/** A bank transaction as reported by a payment provider, normalised. */
export type IncomingTransaction = {
  provider: string
  providerTxId: string
  direction: 'in' | 'out'
  /** Integer VND, always positive. */
  amount: number
  /** Transfer content as the bank delivered it. */
  content: string
  /** Code the provider already extracted from the content, if any. */
  providerCode: string | null
  /** Receiving account (and virtual sub-account) as the provider reports them; may be empty. */
  accountNumbers: string[]
  occurredAt: Date
}

export type DepositCandidate = {
  id: string
  referenceCode: string
  amount: number
  status: DepositStatus
  payeeAccountNumber: string
}

export type UnmatchedReason =
  | 'no_reference'
  | 'unknown_reference'
  | 'deposit_not_pending'
  | 'amount_mismatch'
  | 'account_mismatch'

export type ReconciliationResult =
  | { status: 'matched'; depositId: string }
  | { status: 'unmatched'; reason: UnmatchedReason }
  | { status: 'ignored'; reason: 'outgoing' }

/** Reference codes in a transaction: the provider's code first, then the free text. */
export function referencesIn(
  tx: Pick<IncomingTransaction, 'content' | 'providerCode'>,
  prefix: string = REFERENCE_PREFIX,
): string[] {
  return [
    ...new Set([
      ...extractReferenceCodes(tx.providerCode ?? '', prefix),
      ...extractReferenceCodes(tx.content, prefix),
    ]),
  ]
}

/**
 * Matches an incoming transfer to exactly one pending deposit by reference
 * code and exact amount. Anything doubtful stays unmatched for a human to
 * review; money is never assigned on a guess.
 */
export function reconcile(
  tx: IncomingTransaction,
  candidates: ReadonlyArray<DepositCandidate>,
  /** Reference family: deposits (DP) by default; game payments use GP (ADR 0053). */
  prefix: string = REFERENCE_PREFIX,
): ReconciliationResult {
  if (tx.direction === 'out') return { status: 'ignored', reason: 'outgoing' }
  const refs = referencesIn(tx, prefix)
  if (refs.length === 0) return { status: 'unmatched', reason: 'no_reference' }
  const known = candidates.filter((c) => refs.includes(c.referenceCode))
  if (known.length === 0) return { status: 'unmatched', reason: 'unknown_reference' }
  const pending = known.filter((c) => c.status === 'pending')
  if (pending.length === 0) return { status: 'unmatched', reason: 'deposit_not_pending' }
  const exact = pending.filter((c) => c.amount === tx.amount)
  if (exact.length !== 1) return { status: 'unmatched', reason: 'amount_mismatch' }
  const d = exact[0]!
  const accounts = tx.accountNumbers.filter(Boolean).map(normaliseAccount)
  if (accounts.length > 0 && !accounts.includes(normaliseAccount(d.payeeAccountNumber))) {
    return { status: 'unmatched', reason: 'account_mismatch' }
  }
  return { status: 'matched', depositId: d.id }
}

const normaliseAccount = (a: string) => a.replace(/\s/g, '').toUpperCase()
