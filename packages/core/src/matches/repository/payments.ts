import { BankAccount } from '@scm/contract'
import { and, desc, eq } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { bankTransactions, paymentAccounts } from '../../db/schema-matches'
import { withClub } from '../../db/client'
import { DomainError, type ClubContext } from '../../domain/context'
import { requireAdmin } from '../../repositories/guards'
import { MatchError } from '../domain/errors'
import { reconcile, referencesIn } from '../domain/reconciliation'
import { hashApiKey, newApiKey, sepayProvider, sha256Hex, type PaymentProvider } from '../payments'
import { depositsByReference, lockMatchForPayee, markDepositPaid } from './matches'
import { withClubSystem } from './tx'

export type PaymentAccountDto = {
  bankBin: string
  accountNumber: string
  accountName: string
  sepayConnected: boolean
}

/** The club's receiving account, or null when none is set. Admins only. */
export async function getPaymentAccount(
  db: Database,
  ctx: ClubContext,
): Promise<PaymentAccountDto | null> {
  requireAdmin(ctx)
  return withClub(db, ctx, async (tx) => {
    const [a] = await tx
      .select()
      .from(paymentAccounts)
      .where(eq(paymentAccounts.clubId, ctx.clubId))
    return a
      ? {
          bankBin: a.bankBin,
          accountNumber: a.accountNumber,
          accountName: a.accountName,
          sepayConnected: !!a.sepayKeyHash,
        }
      : null
  })
}

/**
 * Sets the receiving account. Posts and deposits keep the snapshot taken when
 * they were created, so changing it never redirects money already requested.
 */
export async function setPaymentAccount(
  db: Database,
  ctx: ClubContext,
  raw: BankAccount,
): Promise<PaymentAccountDto> {
  requireAdmin(ctx)
  const input = BankAccount.parse(raw)
  return withClub(db, ctx, async (tx) => {
    const [a] = await tx
      .insert(paymentAccounts)
      .values({ clubId: ctx.clubId, ...input })
      .onConflictDoUpdate({ target: paymentAccounts.clubId, set: { ...input } })
      .returning()
    return { ...input, sepayConnected: !!a!.sepayKeyHash }
  })
}

/** Issues (or rotates) the SePay webhook key. The plain key is returned once and never stored. */
export async function issueSepayWebhookKey(
  db: Database,
  ctx: ClubContext,
): Promise<{ provider: 'sepay'; apiKey: string; webhookPath: string }> {
  requireAdmin(ctx)
  const apiKey = newApiKey()
  return withClub(db, ctx, async (tx) => {
    const [a] = await tx
      .update(paymentAccounts)
      .set({ sepayKeyHash: hashApiKey(apiKey) })
      .where(eq(paymentAccounts.clubId, ctx.clubId))
      .returning({ id: paymentAccounts.id })
    if (!a) throw new MatchError('payment_account_required')
    return { provider: 'sepay', apiKey, webhookPath: `/v1/webhooks/sepay/${ctx.clubId}` }
  })
}

export type BankTransactionDto = {
  id: string
  provider: string
  providerTxId: string
  direction: 'in' | 'out'
  amount: number
  content: string
  occurredAt: Date
  matchStatus: 'matched' | 'unmatched' | 'ignored'
  reason: string | null
}

/** Received transactions, newest first; `unmatched` is the manual review queue. */
export async function listBankTransactions(
  db: Database,
  ctx: ClubContext,
  status?: BankTransactionDto['matchStatus'],
): Promise<BankTransactionDto[]> {
  requireAdmin(ctx)
  return withClub(db, ctx, (tx) =>
    tx
      .select({
        id: bankTransactions.id,
        provider: bankTransactions.provider,
        providerTxId: bankTransactions.providerTxId,
        direction: bankTransactions.direction,
        amount: bankTransactions.amount,
        content: bankTransactions.content,
        occurredAt: bankTransactions.occurredAt,
        matchStatus: bankTransactions.matchStatus,
        reason: bankTransactions.reason,
      })
      .from(bankTransactions)
      .where(
        and(
          eq(bankTransactions.clubId, ctx.clubId),
          status ? eq(bankTransactions.matchStatus, status) : undefined,
        ),
      )
      .orderBy(desc(bankTransactions.receivedAt))
      .limit(200),
  )
}

export type WebhookOutcome = {
  duplicate: boolean
  matchStatus: 'matched' | 'unmatched' | 'ignored'
  reason: string | null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Handles one provider notification for a club's receiving account:
 * authenticate with the club's key, store the transaction once (idempotent on
 * the provider's id), and settle the matching deposit if there is exactly one.
 * Anything doubtful is kept as `unmatched` for the payee to review.
 */
export async function receivePaymentWebhook(
  db: Database,
  clubId: string,
  authorization: string | null | undefined,
  rawBody: string,
  provider: PaymentProvider = sepayProvider,
  now: Date = new Date(),
): Promise<WebhookOutcome> {
  if (!UUID.test(clubId)) throw new MatchError('webhook_unauthorized')
  return withClubSystem(db, clubId, async (tx) => {
    const [account] = await tx
      .select({ keyHash: paymentAccounts.sepayKeyHash })
      .from(paymentAccounts)
      .where(eq(paymentAccounts.clubId, clubId))
    if (!provider.authenticate(authorization, account?.keyHash ?? null)) {
      throw new MatchError('webhook_unauthorized')
    }
    let body: unknown
    try {
      body = JSON.parse(rawBody)
    } catch {
      throw new DomainError('validation_failed', 'Webhook body is not JSON')
    }
    const incoming = provider.parse(body)

    // Bring the candidate matches up to date first (an expired match no longer takes deposits).
    const refs = incoming.direction === 'in' ? referencesIn(incoming) : []
    for (const d of await depositsByReference(tx, clubId, refs)) {
      await lockMatchForPayee(tx, clubId, d.matchId, now)
    }
    const candidates = (await depositsByReference(tx, clubId, refs)).map((d) => ({
      id: d.id,
      matchId: d.matchId,
      referenceCode: d.referenceCode,
      amount: d.amount,
      status: d.status,
      payeeAccountNumber: d.payeeAccountNumber,
    }))
    const result = reconcile(incoming, candidates)
    const reason = result.status === 'matched' ? null : result.reason

    const [stored] = await tx
      .insert(bankTransactions)
      .values({
        clubId,
        provider: incoming.provider,
        providerTxId: incoming.providerTxId,
        direction: incoming.direction,
        amount: incoming.amount,
        content: incoming.content,
        providerCode: incoming.providerCode,
        accountNumber: incoming.accountNumbers[0] ?? null,
        occurredAt: incoming.occurredAt,
        payloadHash: sha256Hex(rawBody),
        matchStatus: result.status,
        reason,
      })
      .onConflictDoNothing()
      .returning({ id: bankTransactions.id })
    if (!stored) {
      const [prior] = await tx
        .select({ matchStatus: bankTransactions.matchStatus, reason: bankTransactions.reason })
        .from(bankTransactions)
        .where(
          and(
            eq(bankTransactions.clubId, clubId),
            eq(bankTransactions.provider, incoming.provider),
            eq(bankTransactions.providerTxId, incoming.providerTxId),
          ),
        )
      return { duplicate: true, matchStatus: prior!.matchStatus, reason: prior!.reason }
    }

    if (result.status === 'matched') {
      const deposit = candidates.find((c) => c.id === result.depositId)!
      const match = await lockMatchForPayee(tx, clubId, deposit.matchId, now)
      await markDepositPaid(tx, match!, deposit.id, { paidAt: now, reconciledTxId: stored.id })
    }
    return { duplicate: false, matchStatus: result.status, reason }
  })
}
